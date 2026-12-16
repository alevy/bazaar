import net from "node:net";

/**
 * Runs the Bazaar mock as a child of the test copy's MCP server (MockProcess spawns a process that
 * calls this). The mock reads its options from process.argv.slice(2) when `load` imports it.
 *
 * - Exits when stdin ends or closes. The parent holds the other end of that pipe, so if the parent
 *   dies in any way (even SIGKILL) the kernel closes it and the mock goes too.
 * - Makes the mock listen on 127.0.0.1 only (it would otherwise bind every interface).
 */
export async function runMockChild(
  load: () => Promise<unknown>,
): Promise<void> {
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("close", () => process.exit(0));
  process.stdin.resume();

  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (
    this: net.Server,
    ...a: unknown[]
  ): net.Server {
    if (typeof a[0] === "number" && typeof a[1] !== "string")
      a.splice(1, 0, "127.0.0.1");
    return (listen as (...args: unknown[]) => net.Server).apply(this, a);
  } as typeof listen;

  await load();
}
