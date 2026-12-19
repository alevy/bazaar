/**
 * Tool grants: what a user lets a tool (the CLI, MCP clients) do with
 * their account, through OAuth 2.1 (authorization code + PKCE, rotating
 * refresh tokens). A tool token reaches only the REST routes that name one
 * of its scopes (`authenticate(config, { tool })`), and only the apps the
 * grant includes; every other route refuses it. With a data scope it swaps
 * for a short app token (`POST /tools/apps/:appId/token`) that reaches only
 * the socket events in `toolEvents` and the SDK REST file routes (download
 * with `data:read`, upload and replace with `data:write`). Only token hashes
 * are stored.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  clientFromMetadata,
  loopback,
  metadataUrl,
  redirectsTo,
} from "./cimd.ts";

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
  /**
   * A client that describes itself (CIMD, cimd.ts): the host its client ID,
   * and so its metadata document, is on. Its name is that host's word.
   */
  host?: string;
}

/** The tools built in */
export const toolClients: Record<string, ToolClient> = {
  "bzr-cli": { id: "bzr-cli", name: "Bazaar CLI", redirects: loopback },
};

/** A client of this server: a built-in one, or one its metadata document describes */
export async function knownClient(
  clientId: unknown,
): Promise<{ client: ToolClient } | { error: string }> {
  if (typeof clientId !== "string") return { error: "Unknown client_id" };
  if (Object.hasOwn(toolClients, clientId)) {
    return { client: toolClients[clientId]! };
  }
  if (metadataUrl(clientId) == null) return { error: "Unknown client_id" };
  const found = await clientFromMetadata(clientId);
  if ("error" in found) return found;
  const c = found.client;
  return {
    client: {
      id: c.id,
      name: c.name,
      host: c.host,
      redirects: (uri) => redirectsTo(c, uri),
    },
  };
}

/** Whether `clientId` may be a client's, without fetching anything (token endpoint: the grant holds the one checked) */
export function clientIdForm(clientId: string): boolean {
  return Object.hasOwn(toolClients, clientId) || metadataUrl(clientId) != null;
}

/** What Connected tools calls a grant's client: its name, or its client ID's host */
export function clientLabel(clientId: string): string {
  if (Object.hasOwn(toolClients, clientId)) return toolClients[clientId]!.name;
  return metadataUrl(clientId)?.host ?? clientId;
}

/** The client `clientId` with `redirectUri` allowed, or why not */
export async function toolClient(
  clientId: unknown,
  redirectUri: unknown,
): Promise<{ client: ToolClient } | { error: string }> {
  const found = await knownClient(clientId);
  if ("error" in found) return found;
  const { client } = found;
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
