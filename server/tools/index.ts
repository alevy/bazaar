/**
 * Tool grants: what a user lets a tool (the CLI; later MCP clients) do with
 * their account, through OAuth 2.1 (authorization code + PKCE, rotating
 * refresh tokens). A tool token reaches only the REST routes that name one
 * of its scopes (`authenticate(config, { tool })`); every other route
 * refuses it. Only token hashes are stored.
 */
import { createHash, randomBytes } from "node:crypto";

/** What a tool may be allowed, each a set of REST routes */
export const toolScopes = ["apps:read", "apps:write"] as const;
export type ToolScope = (typeof toolScopes)[number];

/** A route any tool token may call: who the user is */
export const identity = "identity";

export interface ToolClient {
  id: string;
  name: string;
  /** Whether the client may receive codes at `uri` */
  redirects: (uri: URL) => boolean;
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

/** The client `clientId` with `redirectUri` allowed, or why not */
export function toolClient(
  clientId: unknown,
  redirectUri: unknown,
): { client: ToolClient } | { error: string } {
  const client =
    typeof clientId === "string" && Object.hasOwn(toolClients, clientId)
      ? toolClients[clientId]
      : undefined;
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
