/**
 * `bzr` against a running Bazaar (the mock): login through the consent page
 * (the test answers it, as the dashboard would), then apps, then logout.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Tokens } from "../src/session.ts";

const server = "http://localhost:3405";
/** Another server, where the account lives and that answers the login */
const home = "http://localhost:3406";
const cwd = fileURLToPath(new URL("..", import.meta.url));
const configHome = mkdtempSync(join(tmpdir(), "bzr-cli-"));
const mocks: ChildProcess[] = [];
const jwts: Record<string, string> = {};

/** Starts a mock at `url` and logs the test user in there */
async function start(url: string) {
  const port = new URL(url).port;
  mocks.push(
    spawn(process.execPath, ["src/bzr.ts", "mock", "-p", port], {
      cwd,
      stdio: "ignore",
    }),
  );
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`${url}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const dev = await fetch(`${url}/api/v1/auth/dev-login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "cli@example.com",
      handle: "clitester",
      name: "Cli Tester",
    }),
  });
  jwts[url] = ((await dev.json()) as { token: string }).token;
}

beforeAll(() => Promise.all([start(server), start(home)]), 15_000);

afterAll(() => {
  for (const m of mocks) m.kill();
  rmSync(configHome, { recursive: true, force: true });
});

/** Runs `bzr args`; `onStderr` sees each chunk while it runs */
function bzr(
  args: string[],
  onStderr?: (text: string) => void,
  env: Record<string, string> = {},
): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["src/bzr.ts", ...args], {
      cwd,
      env: {
        ...process.env,
        XDG_CONFIG_HOME: configHome,
        BAZAAR_URL: "",
        BZR_DEFAULT_SERVER: "",
        ...env,
      },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => {
      err += d.toString();
      onStderr?.(err);
    });
    child.on("close", (code) => resolve({ code: code ?? -1, out, err }));
  });
}

/**
 * `bzr login`, answering its consent page as the dashboard would; at
 * another server (`at`) as the dashboard of an account living there would
 */
function login(allow: boolean, at = server) {
  let answered = false;
  return bzr(["login", "--server", server, "--no-browser"], (err) => {
    const page = /http:\/\/\S+\/connect\?\S+/.exec(err)?.[0];
    if (page == null || answered) return;
    answered = true;
    const query = Object.fromEntries(new URL(page).searchParams);
    // The token is for the server that grants it
    query.resource = at;
    void (async () => {
      const res = await fetch(`${at}/api/v1/tools/authorize`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${jwts[at]}`,
        },
        body: JSON.stringify({ ...query, ...(allow ? {} : { deny: true }) }),
      });
      const { redirectURL } = (await res.json()) as { redirectURL: string };
      // The browser following the redirect to the CLI
      await fetch(redirectURL);
    })();
  });
}

const grantsAt = (url: string) =>
  fetch(`${url}/api/v1/tools/grants`, {
    headers: { authorization: `Bearer ${jwts[url]}` },
  }).then((r) => r.json() as Promise<unknown[]>);

test("login needs a server; --server only on login", async () => {
  const none = await bzr(["login", "--no-browser"]);
  expect(none.code).toBe(2);
  expect(none.err).toContain(
    "bzr: Which Bazaar? Pass --server <url> or set BAZAAR_URL.",
  );
  // The default the package was built with (here: the env, as in source)
  const byDefault = await bzr(["login", "--no-browser"], undefined, {
    BZR_DEFAULT_SERVER: "localhost:1",
  });
  expect(byDefault.err).toContain("bzr: Can't reach https://localhost:1");
  // A web page where the server's metadata should be
  const page = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>Not Bazaar</title>");
  });
  await new Promise<void>((r) => page.listen(0, "127.0.0.1", r));
  const pageUrl = `http://127.0.0.1:${(page.address() as { port: number }).port}`;
  const notBazaar = await bzr(["login", "--server", pageUrl, "--no-browser"]);
  page.close();
  expect(notBazaar.code).toBe(1);
  expect(notBazaar.err).toContain(
    `bzr: ${pageUrl} doesn't look like a Bazaar the CLI can log in to (200)`,
  );
  // A host alone is https
  const bare = await bzr(["login", "--server", "localhost:1", "--no-browser"]);
  expect(bare.code).toBe(1);
  expect(bare.err).toContain("bzr: Can't reach https://localhost:1");
  const other = await bzr(["whoami", "--server", server]);
  expect(other.code).toBe(2);
  expect(other.err).toContain("bzr: --server is for bzr login and bzr mcp");
});

test("refused consent logs nothing in", async () => {
  const res = await login(false);
  expect(res.code).toBe(4);
  expect(res.err).toContain("bzr: Login refused (access_denied)");
});

test("login, apps, logout", async () => {
  const logged = await login(true);
  expect(logged.err).not.toContain("bzr:");
  expect(logged.code).toBe(0);
  expect(logged.out).toContain(`Logged in to ${server} as Cli Tester`);
  const file = join(configHome, "bazaar", "credentials.json");
  expect(statSync(file).mode & 0o777).toBe(0o600);

  // Logging in again replaces the login and ends its grant
  expect((await login(true)).code).toBe(0);
  expect(await grantsAt(server)).toHaveLength(1);

  const me = await bzr(["whoami", "--json"]);
  expect(JSON.parse(me.out)).toMatchObject({ server, handle: "clitester" });

  // Access token run out: whoami's two calls refresh once, the grant lives
  const saved = () => JSON.parse(readFileSync(file, "utf8")) as Tokens;
  const edit = (change: Partial<Tokens>) =>
    writeFileSync(file, JSON.stringify({ ...saved(), ...change }));
  edit({ expiresAt: 0 });
  const refreshed = await bzr(["whoami"]);
  expect(refreshed.err).toBe("");
  expect(refreshed.code).toBe(0);
  expect(await grantsAt(server)).toHaveLength(1);

  // A server failing the refresh doesn't log out
  const failing = createServer((req, res) => {
    const at = `http://127.0.0.1:${(failing.address() as { port: number }).port}`;
    if (req.url === "/.well-known/oauth-authorization-server") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ issuer: at, token_endpoint: `${at}/token` }));
    } else res.writeHead(502).end();
  });
  await new Promise<void>((r) => failing.listen(0, "127.0.0.1", r));
  const issuer = saved().issuer;
  edit({
    expiresAt: 0,
    issuer: `http://127.0.0.1:${(failing.address() as { port: number }).port}`,
  });
  const down = await bzr(["whoami"]);
  failing.close();
  expect(down.code).toBe(1);
  expect(down.err).toContain("bzr: Login failed: 502");
  edit({ issuer });
  expect((await bzr(["whoami"])).code).toBe(0);

  const created = await bzr([
    "apps",
    "create",
    "--name",
    "Cli App",
    "--url",
    "http://localhost:5173",
  ]);
  expect(created.code).toBe(0);
  const app = JSON.parse(created.out) as { id: string; redirectUris: string[] };
  expect(app.redirectUris).toEqual(["http://localhost:5173"]);

  const updated = await bzr([
    "apps",
    "update",
    app.id,
    "--add-redirect-uri",
    "https://cli-app.example/",
  ]);
  expect(JSON.parse(updated.out).redirectUris).toEqual([
    "http://localhost:5173",
    "https://cli-app.example/",
  ]);

  const list = await bzr(["apps", "list"]);
  expect((JSON.parse(list.out) as { id: string }[]).map((a) => a.id)).toContain(
    app.id,
  );

  const unsure = await bzr(["apps", "delete", app.id]);
  expect(unsure.code).toBe(2);
  expect(unsure.err).toContain(
    "bzr: Deleting Cli App can't be undone. Add --yes to delete it.",
  );
  expect((await bzr(["apps", "delete", app.id, "--yes"])).code).toBe(0);

  const out = await bzr(["logout"]);
  expect(out.out).toContain(`Logged out of ${server}`);
  // The grant ended on the server, not only here
  expect(await grantsAt(server)).toEqual([]);
  const after = await bzr(["whoami"]);
  expect(after.code).toBe(4);
  expect(after.err).toContain(
    "bzr: Not logged in. Run: bzr login --server <url>",
  );
  const again = await bzr(["logout"]);
  expect(again.code).toBe(0);
  expect(again.out).toContain("Not logged in");
}, 30_000);

test("consent answered by another server: the CLI swaps and calls there", async () => {
  const logged = await login(true, home);
  expect(logged.err).not.toContain("bzr:");
  expect(logged.code).toBe(0);
  // It says where it went
  expect(logged.out).toContain(`Logged in to ${home} as Cli Tester`);

  // Calls go to the account's server, not the one asked
  const created = await bzr([
    "apps",
    "create",
    "--name",
    "Home App",
    "--url",
    "http://localhost:5173",
  ]);
  expect(created.code).toBe(0);
  const { id } = JSON.parse(created.out) as { id: string };
  const at = (url: string) =>
    fetch(`${url}/api/v1/apps`, {
      headers: { authorization: `Bearer ${jwts[url]}` },
    }).then((r) => r.json() as Promise<{ id: string }[]>);
  expect((await at(home)).map((a) => a.id)).toContain(id);
  expect((await at(server)).map((a) => a.id)).not.toContain(id);

  const me = await bzr(["whoami", "--json"]);
  expect(JSON.parse(me.out)).toMatchObject({ server: home });
  expect((await bzr(["logout"])).out).toContain(`Logged out of ${home}`);
  expect(await grantsAt(home)).toEqual([]);
}, 30_000);
