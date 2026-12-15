import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  LOCK_FILE,
  MockProcess,
  mockEntry,
  type MockStartOptions,
} from "../src/dev/mock-process.js";

const MCP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

// The mock validates emails with Joi's TLD list, so use example.com here.
const OWNER = "owner@example.com";

const started: MockProcess[] = [];
const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "mock-process-"));
  dirs.push(d);
  return d;
}

async function start(
  extra: Pick<MockStartOptions, "preferredPort" | "onPortPicked"> = {},
): Promise<MockProcess> {
  const m = await MockProcess.start({
    appId: "local-demo",
    appUrl: "http://localhost:5173/",
    redirectUris: ["http://localhost:5173/", "http://127.0.0.1:5173/"],
    ownerEmail: OWNER,
    cwd: await tempDir(),
    ...extra,
  });
  started.push(m);
  return m;
}

async function startIn(cwd: string): Promise<MockProcess> {
  const m = await MockProcess.start({
    appId: "local-demo",
    appUrl: "http://localhost:5173/",
    redirectUris: ["http://localhost:5173/"],
    ownerEmail: OWNER,
    cwd,
  });
  started.push(m);
  return m;
}

async function devLogin(url: string, email: string): Promise<string> {
  const handle =
    email
      .split("@")[0]
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase() + "user";
  const res = await fetch(`${url}/api/v1/auth/dev-login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, handle, name: handle }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterAll(async () => {
  await Promise.all(started.map((m) => m.stop()));
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

describe("mockEntry", () => {
  it("resolves a runnable command", () => {
    const e = mockEntry();
    expect(e.command).toBe(process.execPath);
    expect(e.args[0]).toMatch(/mock-launcher\.mjs$/);
    expect(e.args[1]).toMatch(/mock\.js$/);
  });

  it("the bundled dist/mock.js matches the workspace mock's version", () => {
    const dist = join(MCP_DIR, "dist");
    const pkg = createRequire(import.meta.url)(
      "@bzr/bazaar-mock/package.json",
    ) as { version: string };
    expect(readFileSync(join(dist, "mock.version"), "utf8").trim()).toBe(
      pkg.version,
    );
  });
});

describe("MockProcess", () => {
  it("starts on a loopback url, answers dev-login, and logs to mock.log", async () => {
    const m = await start();
    expect(m.url).toBe(`http://127.0.0.1:${m.port}`);
    const token = await devLogin(m.url, OWNER);
    expect(token.length).toBeGreaterThan(20);
    const log = await readFile(join(m.cwd, "mock.log"), "utf8");
    expect(log).toContain("Running mock Bazaar server at");
    expect(log).toContain("App ID is local-demo");
  });

  it("a fresh start clears the last run's blob store and truncates mock.log", async () => {
    const cwd = await tempDir();
    await mkdir(join(cwd, ".db", "blobs"), { recursive: true });
    await writeFile(join(cwd, ".db", "blobs", "stale"), "old data");
    await writeFile(join(cwd, "mock.log"), "OLD RUN LINE\n");
    const m = await MockProcess.start({
      appId: "local-demo",
      appUrl: "http://localhost:5173/",
      redirectUris: ["http://localhost:5173/"],
      ownerEmail: OWNER,
      cwd,
    });
    started.push(m);
    expect(existsSync(join(cwd, ".db", "blobs", "stale"))).toBe(false);
    const log = await readFile(join(cwd, "mock.log"), "utf8");
    expect(log).not.toContain("OLD RUN LINE");
    expect(log).toContain("Running mock Bazaar server at");
  });

  it("a mock.log that is a link is replaced, and the file it points to is left alone", async () => {
    const cwd = await tempDir();
    const outside = join(await tempDir(), "precious.txt");
    await writeFile(outside, "KEEP ME\n");
    await symlink(outside, join(cwd, "mock.log"));
    const m = await startIn(cwd);
    expect(await readFile(outside, "utf8")).toBe("KEEP ME\n");
    expect((await lstat(join(cwd, "mock.log"))).isSymbolicLink()).toBe(false);
    expect(await readFile(join(cwd, "mock.log"), "utf8")).toContain(
      "Running mock Bazaar server at",
    );
    await m.stop();
  });

  it("refuses to start over another live session's test copy, and leaves its data alone", async () => {
    const cwd = await tempDir();
    await mkdir(join(cwd, ".db", "blobs"), { recursive: true });
    await writeFile(join(cwd, ".db", "blobs", "theirs"), "their data");
    // The parent process stands in for another live session.
    await writeFile(
      join(cwd, LOCK_FILE),
      JSON.stringify({ pid: process.ppid }),
    );
    await expect(startIn(cwd)).rejects.toMatchObject({
      kind: "local",
      message: expect.stringContaining("Another Claude session"),
    });
    expect(existsSync(join(cwd, ".db", "blobs", "theirs"))).toBe(true);
  });

  it("takes over a lock left by a process that has gone, and releases it on stop", async () => {
    const cwd = await tempDir();
    const gone = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => gone.once("exit", r));
    await writeFile(join(cwd, LOCK_FILE), JSON.stringify({ pid: gone.pid }));
    const m = await startIn(cwd);
    expect(JSON.parse(await readFile(join(cwd, LOCK_FILE), "utf8")).pid).toBe(
      process.pid,
    );
    // The same session may restart its own test copy.
    await m.stop();
    expect(existsSync(join(cwd, LOCK_FILE))).toBe(false);
    const again = await startIn(cwd);
    await again.stop();
  });

  it("uses the preferred port when free, and another port when it is taken", async () => {
    const a = await start();
    const b = await start({ preferredPort: a.port });
    expect(b.port).not.toBe(a.port);
    await devLogin(b.url, "second@example.com");

    await b.stop();
    const c = await start({ preferredPort: b.port });
    expect(c.port).toBe(b.port);
  });

  it("updateRedirectUris changes the app's redirect URIs", async () => {
    const m = await start();
    const token = await devLogin(m.url, OWNER);
    const uris = ["http://localhost:5174/", "http://alice.localhost:5174/"];
    await m.updateRedirectUris(uris, token);
    const res = await fetch(`${m.url}/api/v1/apps/local-demo`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const app = (await res.json()) as { redirectUris: string[]; url: string };
    expect(app.redirectUris).toEqual(uris);
    expect(app.url).toBe("http://localhost:5173/");
  });

  it("stop frees the port, ends the child, and fires onExit", async () => {
    const m = await start();
    const pid = m.pid;
    const exits: (number | null)[] = [];
    m.onExit((code) => exits.push(code));
    await m.stop();
    expect(alive(pid)).toBe(false);
    expect(await canListen(m.port)).toBe(true);
    expect(exits).toHaveLength(1);
    await m.stop(); // idempotent
  });
});

describe("MockProcess port safety", () => {
  it("never hands out a foreign server that took the port after it was picked", async () => {
    const foreign = createHttpServer((_req, res) =>
      res.writeHead(401).end("{}"),
    );
    let stolen = -1;
    const m = await start({
      onPortPicked: async (port: number) => {
        if (stolen !== -1) return;
        stolen = port;
        await new Promise<void>((r) =>
          foreign.listen(port, "127.0.0.1", () => r()),
        );
      },
    });
    try {
      expect(stolen).toBeGreaterThan(0);
      expect(m.port).not.toBe(stolen);
      await devLogin(m.url, "third@example.com");
    } finally {
      await new Promise((r) => foreign.close(r));
    }
  });

  it("listens on loopback only", async (ctx) => {
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((a) => a && a.family === "IPv4" && !a.internal)?.address;
    if (!ip) ctx.skip();
    const m = await start();
    await expect(
      fetch(`http://${ip}:${m.port}/api/v1/apps`, {
        signal: AbortSignal.timeout(2000),
      }),
    ).rejects.toThrow();
  });
});

describe("MockProcess when its parent dies", () => {
  const parentFile = join(
    MCP_DIR,
    "src",
    "dev",
    `.tmp-parent-${process.pid}.mjs`,
  );

  afterAll(async () => {
    await rm(parentFile, { force: true });
  });

  async function runParent(): Promise<{
    parent: ReturnType<typeof spawn>;
    mockPid: number;
  }> {
    if (!existsSync(parentFile)) {
      // Bundle next to mock-process.ts so mockEntry finds the launcher and the mock as from source.
      await build({
        stdin: {
          contents: `
            import { MockProcess } from "./mock-process.ts";
            const m = await MockProcess.start({ appId: "p", appUrl: "http://localhost:5173/",
              redirectUris: [], ownerEmail: "o@example.com", cwd: process.argv[2] });
            console.log(JSON.stringify({ pid: m.pid }));
            setInterval(() => {}, 1000);`,
          resolveDir: join(MCP_DIR, "src", "dev"),
          loader: "ts",
        },
        outfile: parentFile,
        bundle: true,
        platform: "node",
        format: "esm",
        logLevel: "silent",
      });
    }
    const parent = spawn(process.execPath, [parentFile, await tempDir()], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const mockPid = await new Promise<number>((resolve, reject) => {
      let buf = "";
      parent.stdout!.on("data", (c: Buffer) => {
        buf += c.toString();
        const line = buf.split("\n")[0];
        if (buf.includes("\n"))
          resolve((JSON.parse(line) as { pid: number }).pid);
      });
      parent.once("exit", () =>
        reject(new Error("parent exited before starting the mock")),
      );
    });
    return { parent, mockPid };
  }

  async function goneWithin(pid: number, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (!alive(pid)) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return !alive(pid);
  }

  for (const sig of ["SIGTERM", "SIGKILL"] as const) {
    it(`the mock is gone after the parent gets ${sig}`, async () => {
      const { parent, mockPid } = await runParent();
      expect(alive(mockPid)).toBe(true);
      parent.kill(sig);
      const gone = await goneWithin(mockPid, 5000);
      if (!gone) process.kill(mockPid, "SIGKILL");
      expect(gone).toBe(true);
    });
  }
});
