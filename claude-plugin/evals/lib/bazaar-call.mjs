#!/usr/bin/env node
// Calls one tool on the plugin's real MCP server over stdio and prints its text result.
// For scenario setup scripts: run.sh exports BAZAAR_URL and XDG_CONFIG_HOME for the run's mock,
// so this acts as the seeded mock user.
//   node bazaar-call.mjs <tool> ['<json args>']
// Exits 1 if the tool reports an error.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mcpDir = join(here, "..", "..", "mcp");
const [tool, rawArgs = "{}"] = process.argv.slice(2);
if (!tool) {
  console.error("usage: bazaar-call.mjs <tool> ['<json args>']");
  process.exit(2);
}
if (!process.env.BAZAAR_URL) {
  console.error("bazaar-call: BAZAAR_URL is not set (refusing to talk to the default cloud server)");
  process.exit(2);
}

const require = createRequire(join(mcpDir, "package.json"));
const load = (p) => import(pathToFileURL(require.resolve(p)).href);
const { Client } = await load("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await load("@modelcontextprotocol/sdk/client/stdio.js");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(mcpDir, "dist", "server.js")],
  env: { ...process.env },
  stderr: "inherit",
});
const client = new Client({ name: "bazaar-eval-setup", version: "0.0.0" });
await client.connect(transport);
try {
  const res = await client.callTool({ name: tool, arguments: JSON.parse(rawArgs) });
  const out = (res.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  (res.isError ? process.stderr : process.stdout).write(out + "\n");
  process.exitCode = res.isError ? 1 : 0;
} finally {
  await client.close();
}
