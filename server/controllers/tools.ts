/**
 * Tool grants over OAuth 2.1 (server/tools/index.ts): the dashboard's consent
 * page asks for a code, the tool exchanges it with its PKCE verifier,
 * refreshes, and revokes. The user lists and revokes grants in the dashboard.
 */
import type {
  Request,
  Response,
  ServerConfig,
  NextFunction,
} from "../types/index.ts";
import type { ToolGrantRecord } from "../types/db-records.ts";
import { createRestHandler, refuse, sendResult } from "./handler-factory.ts";
import { randomBytes } from "node:crypto";
import {
  ACCESS_TTL_MS,
  APP_TOKEN_TTL_MS,
  CODE_TTL_MS,
  GRANT_TTL_MS,
  REFRESH_TTL_MS,
  hashSecret,
  newSecret,
  parseAppSelection,
  parseScopes,
  toolDataMessage,
  pkcePattern,
  s256,
  clientKey,
  knownClient,
  registerClient,
  toolClient,
  toolScopes,
} from "../tools/index.ts";
import { inUse, managesAppId } from "../tools/grant-check.ts";
import { endAppTokens } from "../tools/app-tokens.ts";
import { rateLimitNames } from "../limits/constants.ts";
import { httpLogger } from "../logger.ts";

/** This server's URL: what tool tokens are for (RFC 8707 `resource`) */
export function serverUrl(config: ServerConfig, req: Request): string {
  return (
    config.publicUrl?.() ?? `${req.protocol}://${req.get("host")}`
  ).replace(/\/+$/, "");
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** The MCP endpoint (mcp.ts): tool tokens may be for it too (RFC 8707 `resource`) */
export const mcpPath = "/mcp";

/** The client's name, if it may receive codes at `redirect_uri` (consent page) */
export const getToolClient =
  (config: ServerConfig) =>
  (req: Request, res: Response): void => {
    const found = toolClient(
      req.params.clientId,
      req.query.redirect_uri,
      clientKey(config.jwtPrivateKey),
    );
    if ("error" in found) {
      res.status(400).json({ message: found.error });
      return;
    }
    res.json({
      id: found.client.id,
      name: found.client.name,
      // The client named itself: the consent page says so
      registered: found.client.registered === true,
    });
  };

/** RFC 7591 dynamic registration, for MCP clients: a client ID, nothing stored */
export const registerToolClient =
  (config: ServerConfig) =>
  (req: Request, res: Response): void => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const got = registerClient(body, clientKey(config.jwtPrivateKey));
    if ("error" in got) {
      res
        .status(400)
        .json({ error: got.error, error_description: got.description });
      return;
    }
    // Public clients with PKCE only: whatever was asked, no secret (RFC 7591 3.2.1)
    res.status(201).json({
      client_id: got.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: got.name,
      redirect_uris: got.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: toolScopes.join(" "),
    });
  };

/**
 * The consent page's answer. Allowed: a pending grant and a code for the
 * redirect URI. Denied: `access_denied`. Either way `{ redirectURL }`.
 */
export const authorizeTool = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const found = toolClient(
      body.client_id,
      body.redirect_uri,
      clientKey(config.jwtPrivateKey),
    );
    // Never redirect where the client may not receive codes
    if ("error" in found) {
      res.status(400).json({ message: found.error });
      return;
    }
    const redirect = new URL(body.redirect_uri as string);
    const state = str(body.state);
    if (state != null) redirect.searchParams.set("state", state);
    // Who answered (RFC 9207): the client swaps the code and calls there
    const url = serverUrl(config, req);
    redirect.searchParams.set("iss", url);
    const back = (params: Record<string, string>) => {
      for (const [k, v] of Object.entries(params)) {
        redirect.searchParams.set(k, v);
      }
      res.json({ redirectURL: redirect.href });
    };

    if (body.deny === true) {
      back({ error: "access_denied" });
      return;
    }
    if (body.response_type !== "code") {
      back({ error: "unsupported_response_type" });
      return;
    }
    const challenge = str(body.code_challenge);
    if (
      body.code_challenge_method !== "S256" ||
      challenge == null ||
      !pkcePattern.test(challenge)
    ) {
      back({
        error: "invalid_request",
        error_description: "PKCE with S256 is required",
      });
      return;
    }
    const scopes = parseScopes(body.scope);
    if (scopes == null) {
      back({
        error: "invalid_scope",
        error_description: `Scopes: ${toolScopes.join(" ")}`,
      });
      return;
    }
    // This server's API, or its MCP endpoint; a token works for both
    const resource = str(body.resource)?.replace(/\/+$/, "") ?? url;
    if (resource !== url && resource !== url + mcpPath) {
      // Most likely the tool was set up with another server of this
      // deployment than the one the account is on, and clients don't follow
      // `iss`: say so on the consent page, where the user can act on it
      // (RFC 8707's invalid_target back to the client would only fail there)
      res.status(400).json({
        message: `Your account is on ${url}, not ${resource}. Set the tool up with ${url}${mcpPath} (MCP clients) or ${url}.`,
      });
      return;
    }
    const apps = parseAppSelection(body.apps);
    if (apps === null) {
      back({
        error: "invalid_request",
        error_description: "apps: { only: [ids] } or { except: [ids] }",
      });
      return;
    }

    // Codes nobody exchanged, and grants run out, go now
    const mine = await stores.toolGrants.of(userId);
    if (!mine.success) {
      res.status(500).json({ message: mine.error.message });
      return;
    }
    const now = Date.now();
    for (const g of mine.value) {
      if (new Date(g.expiresAt).getTime() <= now) {
        await stores.toolGrants.delete(g);
      }
    }

    const code = newSecret("code");
    const inserted = await stores.toolGrants.insert({
      userId,
      clientId: found.client.id,
      scopes,
      ...(apps != null && { apps }),
      resource,
      codeHash: hashSecret(code),
      codeChallenge: challenge,
      redirectUri: body.redirect_uri as string,
      expiresAt: new Date(now + CODE_TTL_MS),
      createdAt: new Date(now),
    });
    if (sendResult(res, inserted) === null) return;
    back({ code });
  },
);

/** RFC 6749 error answer */
function oauthError(
  res: Response,
  error: string,
  description: string,
  status = 400,
): void {
  res.status(status).json({ error, error_description: description });
}

/** New tokens for `grant`, refresh rotated; saved before answering */
async function issueTokens(
  config: ServerConfig,
  req: Request,
  res: Response,
  grant: ToolGrantRecord,
  change: Partial<ToolGrantRecord>,
): Promise<void> {
  const now = Date.now();
  const access = newSecret("access");
  const refresh = newSecret("refresh");
  const expiresAt = (change.expiresAt ?? new Date(grant.expiresAt)).getTime();
  const updated = await config.stores.toolGrants.update({
    ...change,
    id: grant.id,
    userId: grant.userId,
    accessTokenHash: hashSecret(access),
    accessTokenExpiresAt: new Date(Math.min(now + ACCESS_TTL_MS, expiresAt)),
    refreshTokenHash: hashSecret(refresh),
    refreshTokenExpiresAt: new Date(Math.min(now + REFRESH_TTL_MS, expiresAt)),
    lastUsedAt: new Date(now),
    lastUsedIp: req.ip,
  });
  if (!updated.success) {
    oauthError(res, "server_error", updated.error.message, 500);
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.floor(Math.min(ACCESS_TTL_MS, expiresAt - now) / 1000),
    refresh_token: refresh,
    scope: grant.scopes.join(" "),
  });
}

/** End a deleted grant's app tokens, where the answer can't tell of a failure */
async function endQuietly(
  config: ServerConfig,
  grant: ToolGrantRecord,
): Promise<void> {
  const ended = await endAppTokens(config, grant.userId, { grantId: grant.id });
  if (!ended.success) {
    httpLogger.error(
      { err: ended.error, grantId: grant.id },
      "Couldn't end a tool grant's app tokens",
    );
  }
}

const expired = (d: Date | string | undefined) =>
  d == null || new Date(d).getTime() <= Date.now();

/** Token endpoint: `authorization_code` and `refresh_token` grants */
export const toolToken =
  (config: ServerConfig) =>
  async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const stores = config.stores;
    const clientId = str(body.client_id);
    if (
      clientId == null ||
      knownClient(clientId, clientKey(config.jwtPrivateKey)) == null
    ) {
      oauthError(res, "invalid_client", "Unknown client_id");
      return;
    }

    if (body.grant_type === "authorization_code") {
      const code = str(body.code);
      const verifier = str(body.code_verifier);
      if (code == null || verifier == null) {
        oauthError(res, "invalid_request", "code and code_verifier required");
        return;
      }
      const found = await stores.toolGrants.byHash(
        "codeHash",
        hashSecret(code),
      );
      if (!found.success) {
        oauthError(res, "server_error", found.error.message, 500);
        return;
      }
      const grant = found.value;
      if (grant == null || grant.clientId !== clientId) {
        oauthError(res, "invalid_grant", "Unknown code");
        return;
      }
      if (expired(grant.expiresAt)) {
        await stores.toolGrants.delete(grant);
        oauthError(res, "invalid_grant", "Code expired");
        return;
      }
      if (body.redirect_uri !== grant.redirectUri) {
        oauthError(res, "invalid_grant", "redirect_uri does not match");
        return;
      }
      if (s256(verifier) !== grant.codeChallenge) {
        oauthError(res, "invalid_grant", "code_verifier does not match");
        return;
      }
      await issueTokens(config, req, res, grant, {
        codeHash: "",
        codeChallenge: "",
        expiresAt: new Date(Date.now() + GRANT_TTL_MS),
      });
      return;
    }

    if (body.grant_type === "refresh_token") {
      const refresh = str(body.refresh_token);
      if (refresh == null) {
        oauthError(res, "invalid_request", "refresh_token required");
        return;
      }
      const hash = hashSecret(refresh);
      const current = await stores.toolGrants.byHash("refreshTokenHash", hash);
      if (!current.success) {
        oauthError(res, "server_error", current.error.message, 500);
        return;
      }
      const grant = current.value;
      if (grant == null) {
        // An old refresh token again: a copy is out there, end the grant
        const old = await stores.toolGrants.byHash(
          "previousRefreshTokenHash",
          hash,
        );
        if (old.success && old.value != null) {
          await stores.toolGrants.delete(old.value);
          await endQuietly(config, old.value);
          oauthError(res, "invalid_grant", "Refresh token reused; revoked");
          return;
        }
        oauthError(res, "invalid_grant", "Unknown refresh token");
        return;
      }
      if (grant.clientId !== clientId) {
        oauthError(res, "invalid_grant", "Unknown refresh token");
        return;
      }
      if (expired(grant.expiresAt) || expired(grant.refreshTokenExpiresAt)) {
        await stores.toolGrants.delete(grant);
        oauthError(res, "invalid_grant", "Refresh token expired");
        return;
      }
      await issueTokens(config, req, res, grant, {
        previousRefreshTokenHash: hash,
      });
      return;
    }

    oauthError(
      res,
      "unsupported_grant_type",
      "authorization_code or refresh_token",
    );
  };

/** RFC 7009: ends the grant of an access or refresh token. Always 200 */
export const revokeToolToken =
  (config: ServerConfig) =>
  async (req: Request, res: Response): Promise<void> => {
    const token = str((req.body as Record<string, unknown> | undefined)?.token);
    if (token != null) {
      const hash = hashSecret(token);
      for (const field of ["accessTokenHash", "refreshTokenHash"] as const) {
        const found = await config.stores.toolGrants.byHash(field, hash);
        if (found.success && found.value != null) {
          await config.stores.toolGrants.delete(found.value);
          await endQuietly(config, found.value);
          break;
        }
      }
    }
    res.status(200).json({});
  };

/** The user's grants in use (pending, run-out and idle-too-long ones left out) */
export const listToolGrants = createRestHandler(
  {},
  async ({ userId, stores, config, res }) => {
    const mine = sendResult(res, await stores.toolGrants.of(userId));
    if (mine === null) return;
    res.json(
      mine.filter(inUse).map((g) => ({
        id: g.id,
        clientId: g.clientId,
        clientName:
          knownClient(g.clientId, clientKey(config.jwtPrivateKey))?.name ??
          g.clientId,
        scopes: g.scopes,
        apps: g.apps ?? { except: [] },
        createdAt: g.createdAt,
        expiresAt: g.expiresAt,
        lastUsedAt: g.lastUsedAt,
        lastUsedIp: g.lastUsedIp,
      })),
    );
  },
);

/** The user's grant, or 404 */
async function myGrant(
  config: ServerConfig,
  userId: string,
  res: Response,
  grantId: string,
): Promise<ToolGrantRecord | null> {
  const found = await config.stores.toolGrants.getById(grantId);
  if (!found.success) {
    res.status(500).json({ message: found.error.message });
    return null;
  }
  if (found.value == null || found.value.userId !== userId) {
    res.status(404).json({ message: "Grant does not exist" });
    return null;
  }
  return found.value;
}

/** Which apps the grant reaches: `{ apps: { only } | { except } }` */
export const updateToolGrant = createRestHandler(
  {},
  async ({ userId, config, req, res }) => {
    const grant = await myGrant(config, userId, res, req.params.grantId!);
    if (grant === null) return;
    const apps = parseAppSelection((req.body as { apps?: unknown })?.apps);
    if (apps == null) {
      res
        .status(400)
        .json({ message: "apps: { only: [ids] } or { except: [ids] }" });
      return;
    }
    const updated = await config.stores.toolGrants.update({
      id: grant.id,
      userId,
      apps,
    });
    if (sendResult(res, updated) === null) return;
    const ended = await endAppTokens(config, userId, {
      grantId: grant.id,
      apps,
    });
    if (sendResult(res, ended) === null) return;
    res.json({ id: grant.id, apps });
  },
);

/**
 * A tool's token (a data scope) for an app token: as the user, in an app
 * they manage, for minutes, never refreshed. Each use checks the grant
 * (tools/grant-check.ts); `data:read` alone reads only (tools/events.ts).
 */
export const toolAppToken = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const grant = req.toolGrant!;
    const appId = req.params.appId!;
    const refusal = config.watchdog.inc(rateLimitNames.toolSwap, userId, appId);
    if (refusal) {
      refuse(res, refusal);
      return;
    }
    const manages = sendResult(res, await managesAppId(stores, appId, userId));
    if (manages === null) return;
    if (!manages) {
      res.status(403).json({ message: toolDataMessage });
      return;
    }
    const now = Date.now();
    // Nothing else deletes them: they're never refreshed
    const swept = await stores.sessions.deleteOf(userId, {
      toolGrantId: grant.id,
      accessTokenExpiresAt: { $lt: new Date(now).toISOString() },
    });
    if (sendResult(res, swept) === null) return;
    const write = grant.scopes.includes("data:write");
    const accessToken = randomBytes(20).toString("hex");
    const expiresAt = Math.min(
      now + APP_TOKEN_TTL_MS,
      new Date(grant.expiresAt).getTime(),
    );
    const inserted = await stores.sessions.insert({
      userId,
      appId,
      accessToken,
      accessTokenExpiresAt: new Date(expiresAt),
      scope: [write ? "data:write" : "data:read"],
      userIp: req.ip,
      created: new Date(now),
      toolGrantId: grant.id,
      readOnly: !write,
    });
    if (sendResult(res, inserted) === null) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: Math.floor((expiresAt - now) / 1000),
      scope: write ? "data:write" : "data:read",
      // The API the app token is for, as in /oauth2/token
      ...(config.publicUrl?.() != null && { api_uri: config.publicUrl() }),
    });
  },
);

export const deleteToolGrant = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const grant = await myGrant(config, userId, res, req.params.grantId!);
    if (grant === null) return;
    if (sendResult(res, await stores.toolGrants.delete(grant)) === null) {
      return;
    }
    const ended = await endAppTokens(config, userId, { grantId: grant.id });
    if (sendResult(res, ended) === null) return;
    res.status(204).end();
  },
);

/** RFC 8414 metadata, for tools that discover the endpoints */
export const toolAuthServerMetadata =
  (config: ServerConfig) =>
  (req: Request, res: Response, _next: NextFunction): void => {
    const url = serverUrl(config, req);
    res.json({
      issuer: url,
      authorization_endpoint: `${url}/connect`,
      token_endpoint: `${url}/api/v1/tools/token`,
      revocation_endpoint: `${url}/api/v1/tools/revoke`,
      registration_endpoint: `${url}/api/v1/tools/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: toolScopes,
    });
  };

/** RFC 9728: where MCP clients find how to get a token for /mcp */
export const mcpResourceMetadata =
  (config: ServerConfig) =>
  (req: Request, res: Response): void => {
    const url = serverUrl(config, req);
    res.json({
      resource: url + mcpPath,
      authorization_servers: [url],
      scopes_supported: toolScopes,
      bearer_methods_supported: ["header"],
      resource_name: "Bazaar",
    });
  };
