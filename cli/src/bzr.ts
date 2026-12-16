/** `bzr`: the commands for a real Bazaar (index.ts); `bzr mock` starts the mock */
import pkg from "../package.json" with { type: "json" };
import { runCli } from "./index.ts";
import { MOCK_CHILD } from "./mcp.ts";

const command = process.argv[2];
if (command === "--version") {
  console.log(pkg.version);
} else if (command === "mock") {
  // The mock reads its options from argv and starts on import
  process.argv.splice(2, 1);
  await import("@bzr/bazaar-mock/src/mock.ts");
} else if (command === MOCK_CHILD) {
  // `bzr mcp --dev`'s mock: loopback only, ends with its parent
  process.argv.splice(2, 1);
  const { runMockChild } = await import("@bzr/bazaar-mcp");
  await runMockChild(() => import("@bzr/bazaar-mock/src/mock.ts"));
} else {
  process.exitCode = await runCli(process.argv.slice(2));
}
