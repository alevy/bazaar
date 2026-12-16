import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthProvider, ConnectFlow } from "../auth/provider.ts";
import { DataClient } from "../bazaar-client/data.ts";
import type {
  App,
  Filter,
  GranteeType,
  PermissionType,
} from "../bazaar-client/types.ts";
import { BazaarToolError, userMessage } from "../errors.ts";

export type ToolContext = {
  auth: AuthProvider;
  /** Logging in from the tools (bazaar_connect); none when the MCP client logs in */
  connect?: ConnectFlow;
  /** Tools that use files on this computer (collection_export); none on a hosted server */
  files?: LocalFiles;
};

/** Files on the computer the server runs on, for a server that runs on the user's own */
export type LocalFiles = {
  /** A directory tools must never write into (where the login is kept) */
  protectedDir: string;
};
export type ToolModule = (server: McpServer, ctx: ToolContext) => void;
export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

export const text = (t: string): ToolResult => ({
  content: [{ type: "text", text: t }],
});
export const json = (v: unknown): ToolResult =>
  text(JSON.stringify(v, null, 2));

/** Wrap a handler so any error becomes an isError result with a user-facing message (never a stack trace). */
export function safe<A>(
  fn: (args: A) => Promise<ToolResult>,
): (args: A) => Promise<ToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      return {
        isError: true,
        content: [{ type: "text", text: userMessage(e) }],
      };
    }
  };
}

const isExpired = (e: unknown) =>
  e instanceof BazaarToolError && e.kind === "expired";

/**
 * One of the user's own apps (owned or administered), as apps_list returns it. For any other id this
 * throws not_found: the server's getApp would return a stranger's public profile, which tools must not act on.
 */
export async function ownedApp(ctx: ToolContext, appId: string): Promise<App> {
  const app = (await (await ctx.auth.dashboard()).listApps()).find(
    (a) => a.id === appId,
  );
  if (!app) throw new BazaarToolError("not_found", "not one of your apps");
  return app;
}

/**
 * Run `fn` against the data API of one of the user's apps. If the app token is rejected as expired,
 * drops it and retries the whole connect+fn once.
 */
export async function withData<T>(
  ctx: ToolContext,
  appId: string,
  fn: (d: DataClient) => Promise<T>,
): Promise<T> {
  await ownedApp(ctx, appId);

  const attempt = async (): Promise<T> => {
    const session = await ctx.auth.appSession(appId);
    const data = await DataClient.connect(session);
    try {
      return await fn(data);
    } finally {
      data.close();
    }
  };
  try {
    return await attempt();
  } catch (e) {
    if (!isExpired(e)) throw e;
    await ctx.auth.invalidateAppSession(appId);
    return await attempt();
  }
}

const OPS: Record<string, string> = {
  $ne: "≠",
  $gt: ">",
  $ge: "≥",
  $lt: "<",
  $le: "≤",
};
const val = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function clause(k: string, v: unknown): string {
  if (!isObj(v)) return `${k} = ${val(v)}`;
  const ops = Object.keys(v);
  if (ops.length === 1) {
    const op = ops[0]!;
    const x = v[op];
    if (op === "$user") return `${k} = the viewer's own id`;
    if (op === "$eq")
      return isObj(x) && "$user" in x
        ? `${k} = the viewer's own id`
        : `${k} = ${val(x)}`;
    if (op in OPS && !isObj(x)) return `${k} ${OPS[op]} ${val(x)}`;
    if (op === "$in" && Array.isArray(x))
      return `${k} is one of ${x.map(val).join(", ")}`;
  }
  return JSON.stringify({ [k]: v });
}

const describeFilter = (f?: Filter) => {
  const parts = Object.entries(f ?? {}).map(([k, v]) => clause(k, v));
  return parts.length ? ` where ${parts.join(" and ")}` : "";
};

function describeTypes(types: PermissionType[]): string {
  const verbs = types.map((t) => t);
  const list =
    verbs.length > 1
      ? `${verbs.slice(0, -1).join(", ")} and ${verbs[verbs.length - 1]}`
      : (verbs[0] ?? "do nothing with");
  return types.length && types[types.length - 1] === "insert"
    ? `${list} into`
    : list;
}

type Grant = {
  collectionName: string;
  granteeType: GranteeType;
  granteeId?: string;
  granteeLabel?: string;
  /** The grantee is the current user's own personal team. */
  isOwnTeam?: boolean;
  types: PermissionType[];
  filter?: Filter;
};

function grantee(
  g: Pick<Grant, "granteeType" | "granteeId" | "granteeLabel" | "isOwnTeam">,
): string {
  const who = g.granteeLabel ?? g.granteeId;
  const named = (n: string) => (who ? `${n} ${who}` : n);
  switch (g.granteeType) {
    case "any":
      return "Anyone";
    case "admins":
      return "Admins";
    case "user":
      return named("User");
    case "team":
      return g.isOwnTeam ? "Your team" : named("Team");
    case "org":
      return named("Org");
    case "group":
      return named("Group");
  }
}

/** One plain-language sentence saying who can do what to which collection. */
export function describeGrant(g: Grant): string {
  return `${grantee(g)} can ${describeTypes(g.types)} \`${g.collectionName}\`${describeFilter(g.filter)}.`;
}

/** Same, for a share link; `limit` is how many people may use it. */
export function describeLink(l: {
  collectionName: string;
  types: PermissionType[];
  filter?: Filter;
  limit?: number;
}): string {
  const up =
    l.limit === undefined
      ? ""
      : ` (up to ${l.limit} ${l.limit === 1 ? "person" : "people"})`;
  return `Anyone who opens this link${up} can ${describeTypes(l.types)} \`${l.collectionName}\`${describeFilter(l.filter)}.`;
}
