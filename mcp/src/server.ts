import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZodType } from "zod";
import type { AuthProvider, ConnectFlow } from "./auth/provider.ts";
import type { DevMockProvider } from "./dev/dev-provider.ts";
import { register as registerAccount } from "./tools/account.ts";
import { register as registerApps } from "./tools/apps.ts";
import { register as registerData } from "./tools/data.ts";
import { register as registerDev } from "./tools/dev.ts";
import { safe, text, type LocalFiles } from "./tools/format.ts";
import { register as registerGroups } from "./tools/groups.ts";
import { register as registerSharing } from "./tools/sharing.ts";

export type ServerOptions = {
  /** Logging in from the tools (bazaar_connect); leave out when the MCP client logs in (hosted) */
  connect?: ConnectFlow;
  /** For a server on the user's computer: tools that write files there (collection_export) */
  files?: LocalFiles;
};

/** The Bazaar tools, acting as the user `auth` stands for. */
export function buildServer(
  auth: AuthProvider,
  opts: ServerOptions = {},
): McpServer {
  const server = new McpServer({ name: "bazaar", version: "0.1.0" });
  const ctx = { auth, ...opts };
  registerAccount(server, ctx);
  registerApps(server, ctx);
  registerData(server, ctx);
  registerSharing(server, ctx);
  registerGroups(server, ctx);
  return server;
}

export const DEV_PREFIX = "Test copy (local mock): ";

const DEV_APP_ID = "The test app's id: the local-… id from dev_start";

/** On the test copy there's no apps_list: point appId at the id dev_start reports. */
function devInputSchema(schema: unknown): unknown {
  const s = schema as Record<string, ZodType> | undefined;
  const appId = s?.appId;
  if (!appId) return schema;
  const d = appId.description ?? "";
  const rewritten = /The app id from apps_list/.test(d)
    ? d.replace(/The app id from apps_list/, DEV_APP_ID)
    : `${DEV_APP_ID}. ${d}`;
  return { ...s, appId: appId.describe(rewritten) };
}

/**
 * The server's view that prefixes every tool description, so Claude can't mistake it for the real
 * Bazaar, and says where the test app's id comes from.
 */
function prefixed(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      if (prop !== "registerTool") return Reflect.get(target, prop, target);
      return (
        name: string,
        config: { description?: string; inputSchema?: unknown },
        cb: unknown,
      ) =>
        (target.registerTool as (...a: unknown[]) => unknown)(
          name,
          {
            ...config,
            description: DEV_PREFIX + (config.description ?? ""),
            ...(config.inputSchema
              ? { inputSchema: devInputSchema(config.inputSchema) }
              : {}),
          },
          cb,
        );
    },
  });
}

/** The local test copy: data, sharing, groups and dev tools only. No app management, no bazaar_connect. */
export function buildDevServer(
  dev: DevMockProvider,
  opts: { files?: LocalFiles } = {},
): McpServer {
  const real = new McpServer({ name: "bazaar-dev", version: "0.1.0" });
  const server = prefixed(real);
  const ctx = { auth: dev, dev, ...opts };
  registerData(server, ctx);
  registerSharing(server, ctx);
  registerGroups(server, ctx);
  registerDev(server, ctx);
  server.registerTool(
    "bazaar_whoami",
    {
      description:
        "Shows which test person the test copy is acting as right now (see dev_as), and who the test people are.",
      inputSchema: {},
      annotations: { title: "Who am I (test copy)", readOnlyHint: true },
    },
    safe(async () => {
      const me = await (await dev.dashboard()).me();
      const people = dev
        .state()
        .people.map((p) => p.name)
        .join(", ");
      return text(
        `Test copy: acting as ${dev.current()} (user id ${me.id}). Test people: ${people}.`,
      );
    }),
  );
  return real;
}
