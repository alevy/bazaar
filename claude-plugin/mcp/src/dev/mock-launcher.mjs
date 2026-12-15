// Runs the Bazaar mock as a child of the bazaar-dev MCP server.
// Usage: node mock-launcher.mjs <path/to/mock.js> [mock args...]
//
// - Exits when stdin ends or closes. The parent holds the other end of that pipe, so if
//   the parent dies in any way (even SIGKILL) the kernel closes it and the mock goes too.
// - Makes the mock listen on 127.0.0.1 only (it would otherwise bind every interface).
import net from "node:net";
import { pathToFileURL } from "node:url";

const [mockPath, ...mockArgs] = process.argv.slice(2);
if (!mockPath) {
  console.error("usage: mock-launcher.mjs <mock.js> [args...]");
  process.exit(2);
}

process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
process.stdin.resume();

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...a) {
  if (typeof a[0] === "number" && typeof a[1] !== "string")
    a.splice(1, 0, "127.0.0.1");
  return listen.apply(this, a);
};

// The mock parses process.argv.slice(2) and finds its dashboard next to its own file.
process.argv = [process.argv[0], mockPath, ...mockArgs];
await import(pathToFileURL(mockPath).href);
