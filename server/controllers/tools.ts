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
import { createRestHandler, sendResult } from "./handler-factory.ts";
import {
  ACCESS_TTL_MS,
  CODE_TTL_MS,
  GRANT_TTL_MS,
  REFRESH_TTL_MS,
  hashSecret,
  newSecret,
  parseScopes,
  pkcePattern,
  s256,
  toolClient,
  toolClients,
  toolScopes,
} from "../tools/index.ts";

/** This server's URL: what tool tokens are for (RFC 8707 `resource`) */
export function serverUrl(config: ServerConfig, req: Request): string {
  return (
    config.publicUrl?.() ?? `${req.protocol}://${req.get("host")}`
  ).replace(/\/+$/, "");
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** The client's name, if it may receive codes at `redirect_uri` (consent page) */
export const getToolClient =
  () =>
  (req: Request, res: Response): void => {
    const found = toolClient(req.params.clientId, req.query.redirect_uri);
    if ("error" in found) {
      res.status(400).json({ message: found.error });
      return;
    }
    res.json({ id: found.client.id, name: found.client.name });
  };

/**
 * The consent page's answer. Allowed: a pending grant and a code for the
 * redirect URI. Denied: `access_denied`. Either way `{ redirectURL }`.
 */
export const authorizeTool = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const found = toolClient(body.client_id, body.redirect_uri);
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
    const resource = str(body.resource);
    if (resource != null && resource.replace(/\/+$/, "") !== url) {
      back({ error: "invalid_target", error_description: `Not ${url}` });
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
      resource: url,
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

const expired = (d: Date | string | undefined) =>
  d == null || new Date(d).getTime() <= Date.now();

/** Token endpoint: `authorization_code` and `refresh_token` grants */
export const toolToken =
  (config: ServerConfig) =>
  async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const stores = config.stores;
    const clientId = str(body.client_id);
    if (clientId == null || !Object.hasOwn(toolClients, clientId)) {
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
          break;
        }
      }
    }
    res.status(200).json({});
  };

/** The user's grants in use (pending, run-out and idle-too-long ones left out) */
export const listToolGrants = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const mine = sendResult(res, await stores.toolGrants.of(userId));
    if (mine === null) return;
    res.json(
      mine
        .filter(
          (g) =>
            (g.refreshTokenHash ?? "") !== "" &&
            !expired(g.expiresAt) &&
            !expired(g.refreshTokenExpiresAt),
        )
        .map((g) => ({
          id: g.id,
          clientId: g.clientId,
          clientName: toolClients[g.clientId]?.name ?? g.clientId,
          scopes: g.scopes,
          createdAt: g.createdAt,
          expiresAt: g.expiresAt,
          lastUsedAt: g.lastUsedAt,
          lastUsedIp: g.lastUsedIp,
        })),
    );
  },
);

export const deleteToolGrant = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const found = await stores.toolGrants.getById(req.params.grantId!);
    if (!found.success) {
      res.status(500).json({ message: found.error.message });
      return;
    }
    if (found.value == null || found.value.userId !== userId) {
      res.status(404).json({ message: "Grant does not exist" });
      return;
    }
    if (sendResult(res, await stores.toolGrants.delete(found.value)) === null) {
      return;
    }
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
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: toolScopes,
    });
  };
