/**
 * The Bazaar tools for MCP clients (Claude and others): apps, data, sharing and groups, as the
 * user. The server serves them at /mcp (the client logs in with a tool grant), the CLI over stdio
 * (`bzr mcp`, which logs in like `bzr login`; `bzr mcp --dev` runs them on a local mock).
 */
export { buildDevServer, buildServer, type ServerOptions } from "./server.ts";
export type {
  AuthProvider,
  ConnectFlow,
  ConnectState,
} from "./auth/provider.ts";
export { TokenAuth } from "./auth/token-auth.ts";
export { DevMockProvider, stopOnStdinClose } from "./dev/dev-provider.ts";
export type { MockCommand } from "./dev/mock-process.ts";
export { runMockChild } from "./dev/mock-child.ts";
export type { LocalFiles } from "./tools/format.ts";
export { BrowserConnect, type Login } from "./auth/browser-connect.ts";
export { BazaarToolError } from "./errors.ts";
