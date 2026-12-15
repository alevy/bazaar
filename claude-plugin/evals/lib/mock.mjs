// Starts a local Bazaar mock (the one bundled in claude-plugin/mcp/dist/mock.js) for one eval run.
// It runs through the MCP package's mock launcher (mcp/dist/mock-launcher.mjs, the one bazaar-dev
// uses): the launcher exits when its stdin pipe closes, and this process holds the other end, so a
// runner killed in any way (even SIGKILL) can't leave a mock running. The launcher also makes the
// mock listen on 127.0.0.1 only.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSync, closeSync, existsSync } from "node:fs";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function mockBin(mcpDir) {
  const p = join(mcpDir, "dist", "mock.js");
  if (!existsSync(p)) throw new Error(`the bundled mock is missing in ${mcpDir} (run pnpm build there)`);
  return p;
}

function launcher(mcpDir) {
  for (const p of [join(mcpDir, "dist", "mock-launcher.mjs"), join(mcpDir, "src", "dev", "mock-launcher.mjs")]) {
    if (existsSync(p)) return p;
  }
  throw new Error(`the mock launcher is missing in ${mcpDir} (run pnpm build there)`);
}

/** Returns { url, devLogin({email, handle, name}), close() }. logFile receives the mock's output. */
export async function startMock({ mcpDir, logFile }) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const cwd = await mkdtemp(join(tmpdir(), "bazaar-eval-mock-"));
  const fd = openSync(logFile, "a");
  // stdin: a pipe never written to; the launcher (and the mock with it) exits when it closes.
  const child = spawn(process.execPath, [launcher(mcpDir), mockBin(mcpDir), "-p", String(port)], { cwd, stdio: ["pipe", fd, fd] });
  closeSync(fd);
  let exited = false;
  child.once("exit", () => (exited = true));

  const close = async () => {
    if (!exited) {
      const done = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      await Promise.race([done, new Promise((r) => setTimeout(r, 3000))]);
      if (!exited) child.kill("SIGKILL");
    }
    await rm(cwd, { recursive: true, force: true });
  };

  const deadline = Date.now() + 60_000;
  for (;;) {
    if (exited) {
      await close();
      throw new Error(`mock bazaar exited during startup (see ${logFile})`);
    }
    try {
      await fetch(`${url}/api/v1/apps`);
      break;
    } catch {
      if (Date.now() > deadline) {
        await close();
        throw new Error("mock bazaar did not start in time");
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  return {
    url,
    close,
    /** POST /api/v1/auth/dev-login; handle must be at least 4 characters. */
    async devLogin({ email, handle, name }) {
      const res = await fetch(`${url}/api/v1/auth/dev-login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, handle, name }),
      });
      if (!res.ok) throw new Error(`dev-login failed: ${res.status} ${await res.text()}`);
      return res.json(); // { token, user: { id, name, ... } }
    },
  };
}
