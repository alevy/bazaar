/**
 * Tool grants: what a user lets a tool (the CLI; later MCP clients) do with
 * their account, through OAuth 2.1 (authorization code + PKCE, rotating
 * refresh tokens). A tool token reaches only the REST routes that name one
 * of its scopes (`authenticate(config, { tool })`), and only the apps the
 * grant includes; every other route refuses it. With a data scope it swaps
 * for a short app token (`POST /tools/apps/:appId/token`) that reaches only
 * the socket events in `toolEvents` and the SDK REST file routes (download
 * with `data:read`, upload and replace with `data:write`). Only token hashes
 * are stored.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/** What a tool may be allowed: REST routes (apps), socket events and files (data) */
export const toolScopes = [
  "apps:read",
  "apps:write",
  "data:read",
  "data:write",
] as const;
export type ToolScope = (typeof toolScopes)[number];
export const dataScopes: ToolScope[] = ["data:read", "data:write"];

/** The apps a grant reaches: absent, all of the user's, new ones too */
export type AppSelection = { only: string[] } | { except: string[] };

/** `apps` as the consent page sends it; `null` if malformed */
export function parseAppSelection(
  apps: unknown,
): AppSelection | undefined | null {
  if (apps == null) return undefined;
  if (typeof apps !== "object" || Array.isArray(apps)) return null;
  const keys = Object.keys(apps);
  const key = keys[0];
  if (keys.length !== 1 || (key !== "only" && key !== "except")) return null;
  const ids = (apps as Record<string, unknown>)[key];
  if (
    !Array.isArray(ids) ||
    ids.length > 1000 ||
    !ids.every((id) => typeof id === "string" && id !== "")
  ) {
    return null;
  }
  const unique = [...new Set(ids as string[])];
  return key === "only" ? { only: unique } : { except: unique };
}

/** Whether a grant with `apps` reaches app `appId` */
export function reaches(
  apps: AppSelection | undefined,
  appId: string,
): boolean {
  if (apps == null) return true;
  return "only" in apps
    ? apps.only.includes(appId)
    : !apps.except.includes(appId);
}

export const toolDataMessage =
  "Tools reach the data of apps you own or administer";

export const toolNewAppMessage =
  "This tool is connected to chosen apps only, so it can't create apps. Change that under Account → Connected tools.";

export const toolAppMessage = (appId: string) =>
  `This tool isn't connected to app ${appId}. Add it under Account → Connected tools.`;

/** A route any tool token may call: who the user is */
export const identity = "identity";

export interface ToolClient {
  id: string;
  name: string;
  /** Whether the client may receive codes at `uri` */
  redirects: (uri: URL) => boolean;
  /** Registered by the client itself (RFC 7591): its name is its own word */
  registered?: boolean;
}

/** RFC 8252 loopback redirect: any port, any path, plain http */
function loopback(uri: URL): boolean {
  return (
    uri.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(uri.hostname) &&
    uri.username === "" &&
    uri.password === "" &&
    uri.hash === ""
  );
}

/** The tools that may ask for a grant */
export const toolClients: Record<string, ToolClient> = {
  "bzr-cli": { id: "bzr-cli", name: "Bazaar CLI", redirects: loopback },
};

/**
 * Clients that register themselves (RFC 7591), e.g. MCP clients such as
 * Claude: nothing is stored, the client ID carries the name and redirect URIs
 * and a MAC by this server (`key`, clientKey) over them.
 */
const registeredPrefix = "reg_";
const MAX_NAME = 80;
const MAX_REDIRECTS = 5;
const MAX_REDIRECT_LENGTH = 512;

/** The key client IDs of registered clients are signed with */
export function clientKey(jwtPrivateKey: string): Buffer {
  return createHmac("sha256", jwtPrivateKey)
    .update("bazaar tool clients v1")
    .digest();
}

const mac = (key: Buffer, payload: string) =>
  createHmac("sha256", key).update(payload).digest("base64url");

/** Where a registered client may receive codes: https, or loopback http (RFC 8252) */
function registrableRedirect(uri: string): URL | undefined {
  if (uri.length > MAX_REDIRECT_LENGTH) return undefined;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.hash !== "" || url.username !== "" || url.password !== "") {
    return undefined;
  }
  return url.protocol === "https:" || loopback(url) ? url : undefined;
}

/** RFC 7591 metadata to a client ID, or why not (`invalid_redirect_uri`, `invalid_client_metadata`) */
export function registerClient(
  metadata: Record<string, unknown>,
  key: Buffer,
):
  | { clientId: string; name: string; redirectUris: string[] }
  | { error: string; description: string } {
  const name =
    typeof metadata.client_name === "string" ? metadata.client_name.trim() : "";
  if (name === "" || name.length > MAX_NAME) {
    return {
      error: "invalid_client_metadata",
      description: `client_name: 1 to ${MAX_NAME} characters`,
    };
  }
  const uris = metadata.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECTS ||
    !uris.every((u) => typeof u === "string" && registrableRedirect(u) != null)
  ) {
    return {
      error: "invalid_redirect_uri",
      description: `redirect_uris: 1 to ${MAX_REDIRECTS} https or loopback http URIs`,
    };
  }
  const redirectUris = [...new Set(uris as string[])];
  const payload = Buffer.from(
    JSON.stringify({ n: name, r: redirectUris }),
  ).toString("base64url");
  return {
    clientId: `${registeredPrefix}${payload}.${mac(key, payload)}`,
    name,
    redirectUris,
  };
}

/** A registered client from its ID, if this server signed it */
function registeredClient(
  clientId: string,
  key: Buffer,
): ToolClient | undefined {
  if (!clientId.startsWith(registeredPrefix)) return undefined;
  const [payload, sig, ...rest] = clientId
    .slice(registeredPrefix.length)
    .split(".");
  if (payload == null || sig == null || rest.length > 0) return undefined;
  const want = Buffer.from(mac(key, payload));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return undefined;
  }
  let meta: { n?: unknown; r?: unknown };
  try {
    meta = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof meta.n !== "string" || !Array.isArray(meta.r)) return undefined;
  const allowed = meta.r.filter((u): u is string => typeof u === "string");
  return {
    id: clientId,
    name: meta.n,
    registered: true,
    redirects: (uri) =>
      allowed.some((a) => {
        if (a === uri.href) return true;
        // RFC 8252 7.3: a loopback redirect may come back on any port
        const reg = new URL(a);
        return (
          loopback(reg) &&
          loopback(uri) &&
          reg.hostname === uri.hostname &&
          reg.pathname === uri.pathname &&
          reg.search === uri.search
        );
      }),
  };
}

/** A client of this server: a built-in one, or one registered here */
export function knownClient(
  clientId: unknown,
  key: Buffer,
): ToolClient | undefined {
  if (typeof clientId !== "string") return undefined;
  if (Object.hasOwn(toolClients, clientId)) return toolClients[clientId];
  return registeredClient(clientId, key);
}

/** The client `clientId` with `redirectUri` allowed, or why not */
export function toolClient(
  clientId: unknown,
  redirectUri: unknown,
  key: Buffer,
): { client: ToolClient } | { error: string } {
  const client = knownClient(clientId, key);
  if (client == null) return { error: "Unknown client_id" };
  let uri: URL | undefined;
  try {
    uri = typeof redirectUri === "string" ? new URL(redirectUri) : undefined;
  } catch {
    uri = undefined;
  }
  if (uri == null || !client.redirects(uri)) {
    return { error: `redirect_uri is not allowed for ${client.name}` };
  }
  return { client };
}

/** Space-separated scopes, all known and at least one; else undefined */
export function parseScopes(scope: unknown): ToolScope[] | undefined {
  if (typeof scope !== "string") return undefined;
  const scopes = [...new Set(scope.split(" ").filter((s) => s !== ""))];
  if (scopes.length === 0) return undefined;
  return scopes.every((s) => (toolScopes as readonly string[]).includes(s))
    ? (scopes as ToolScope[])
    : undefined;
}

export const CODE_TTL_MS = 60_000;
/** An app token a tool swapped its token for: short, never refreshed */
export const APP_TOKEN_TTL_MS = 10 * 60_000;
export const ACCESS_TTL_MS = 60 * 60_000;
/** Unused this long, a refresh token dies; each refresh starts it again */
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
/** A grant ends this long after the first token, however often refreshed */
export const GRANT_TTL_MS = 90 * 24 * 60 * 60_000;

const prefixes = { code: "bzr_ac_", access: "bzr_at_", refresh: "bzr_rt_" };

/** A new random secret of `kind`, prefixed so it can be recognized */
export function newSecret(kind: keyof typeof prefixes): string {
  return prefixes[kind] + randomBytes(32).toString("base64url");
}

export function isToolToken(token: string): boolean {
  return token.startsWith(prefixes.access);
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** PKCE S256: the challenge `verifier` answers */
export function s256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** RFC 7636: 43–128 unreserved characters */
export const pkcePattern = /^[A-Za-z0-9\-._~]{43,128}$/;
