import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startTokenCapture } from "./auth/connect-page.js";
import { PastedTokenProvider } from "./auth/pasted-token.js";
import { DevMockProvider, stopOnStdinClose } from "./dev/dev-provider.js";
import { buildDevServer, buildServer } from "./server.js";

// stdout carries MCP protocol frames only; anything we log goes to stderr.
// Tool arguments are never logged.
if (process.env.BAZAAR_DEV === "1") {
  // The test copy never reads the real credentials (config() uses bazaar-mcp-dev in this mode).
  const provider = new DevMockProvider({ projectDir: process.cwd() });
  stopOnStdinClose(provider);
  await buildDevServer(provider).connect(new StdioServerTransport());
  console.error("bazaar-dev MCP server ready");
} else {
  const server = buildServer(
    new PastedTokenProvider({ startCapture: () => startTokenCapture() }),
  );
  await server.connect(new StdioServerTransport());
  console.error("bazaar MCP server ready");
}
