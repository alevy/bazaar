/**
 * `bzr mcp`: the Bazaar tools (@bzr/bazaar-mcp) for an MCP client on this
 * computer, over stdio. They act with the CLI's login; bazaar_connect logs
 * in like `bzr login`, also for app data (`data:write`), and that login is then
 * the CLI's. `--dev`: the tools on a mock of their own, with test people,
 * for trying an app before it goes live.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  BazaarToolError,
  BrowserConnect,
  DevMockProvider,
  TokenAuth,
  buildDevServer,
  buildServer,
  stopOnStdinClose,
  type Login,
} from "@bzr/bazaar-mcp";
import {
  CliError,
  MCP_SCOPE,
  accessToken,
  configDir,
  login,
  logout,
  serverUrl,
} from "./session.ts";

/** The hidden command that runs the mock for `bzr mcp --dev` (bzr.ts) */
export const MOCK_CHILD = "_mcp-mock";

/** A login failure as the tools report it */
function toolError(e: unknown): unknown {
  if (!(e instanceof CliError)) return e;
  return /timed out/.test(e.message)
    ? new BazaarToolError("connect_timeout")
    : new BazaarToolError("local", e.message);
}

/** A browser login like `bzr login`'s, reported as soon as its page is known */
async function beginLogin(server: string): Promise<Login> {
  let page!: (url: string) => void;
  const url = new Promise<string>((r) => (page = r));
  const done = login(server, {
    browser: true,
    // stdout is the MCP client's; the tools show the page
    print: () => {},
    onUrl: page,
    scope: MCP_SCOPE,
  }).then(
    () => undefined,
    (e: unknown) => Promise.reject(toolError(e)),
  );
  return {
    url: await Promise.race([url, done.then(() => url)]),
    done,
    // The page's listener ends with the login's timeout
    cancel() {},
  };
}

export async function runMcp(o: {
  dev: boolean;
  server: string | undefined;
}): Promise<void> {
  // stdout carries MCP frames only; anything logged goes to stderr
  const files = { protectedDir: configDir() };
  if (o.dev) {
    const dev = new DevMockProvider({
      projectDir: process.cwd(),
      mock: {
        command: process.execPath,
        args: [process.argv[1]!, MOCK_CHILD],
      },
    });
    stopOnStdinClose(dev);
    await buildDevServer(dev, { files }).connect(new StdioServerTransport());
    console.error("bzr mcp --dev: ready");
    return;
  }
  // The CLI's login, if it may reach app data (a `bzr login` alone doesn't)
  const login = async () => {
    const t = await accessToken();
    return t?.scopes.some((s) => s.startsWith("data:")) === true
      ? t
      : undefined;
  };
  const auth = new TokenAuth({
    baseUrl: async () => (await login())?.issuer ?? "",
    token: async () => (await login())?.accessToken,
  });
  const connect = new BrowserConnect({
    // Not logged in yet: where bazaar_connect logs in
    begin: async () => {
      auth.forgetSessions();
      return beginLogin(serverUrl(o.server));
    },
    me: async () => (await auth.dashboard()).me(),
    forget: async () => {
      auth.forgetSessions();
      await logout();
    },
  });
  await buildServer(auth, { connect, files }).connect(
    new StdioServerTransport(),
  );
  console.error("bzr mcp: ready");
}
