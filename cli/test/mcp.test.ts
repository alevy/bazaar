/**
 * `bzr mcp` as an MCP client runs it (stdio): bazaar_connect logs in through
 * the consent page (the test answers it, as the dashboard would), then the
 * tools act as the user. `bzr mcp --dev` runs the tools on its own mock.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const server = "http://localhost:3407";
const cwd = fileURLToPath(new URL("..", import.meta.url));
const configHome = mkdtempSync(join(tmpdir(), "bzr-mcp-"));
mkdirSync(join(configHome, "bazaar"));
const project = mkdtempSync(join(tmpdir(), "bzr-mcp-project-"));
let mock: ChildProcess;
let jwt: string;
const clients: Client[] = [];

beforeAll(async () => {
  mock = spawn(process.execPath, ["src/bzr.ts", "mock", "-p", "3407"], {
    cwd,
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`${server}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const dev = await fetch(`${server}/api/v1/auth/dev-login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "mcp@example.com",
      handle: "mcptester",
      name: "Mcp Tester",
    }),
  });
  jwt = ((await dev.json()) as { token: string }).token;
}, 15_000);

afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  mock.kill();
  rmSync(configHome, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

async function bzrMcp(args: string[]) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(cwd, "src", "bzr.ts"), "mcp", ...args],
      cwd: project,
      env: {
        ...(process.env as Record<string, string>),
        XDG_CONFIG_HOME: configHome,
        BAZAAR_URL: "",
        BZR_DEFAULT_SERVER: "",
        // No browser to open the consent page with: the test answers it
        PATH: "",
      },
      stderr: "ignore",
    }),
  );
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: r.isError === true, text: r.content[0]!.text };
  };
  return { client, call };
}

/** Answers the consent page at `page` as the dashboard would */
async function approve(page: string) {
  const query = Object.fromEntries(new URL(page).searchParams);
  const res = await fetch(`${server}/api/v1/tools/authorize`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify(query),
  });
  const { redirectURL } = (await res.json()) as { redirectURL: string };
  await fetch(redirectURL);
}

test("bazaar_connect logs in with the CLI's login, then the tools act", async () => {
  // A `bzr login` alone may not reach app data
  writeFileSync(
    join(configHome, "bazaar", "credentials.json"),
    JSON.stringify({
      issuer: server,
      accessToken: "bzr_at_x",
      refreshToken: "bzr_rt_x",
      expiresAt: Date.now() + 3600_000,
      scope: "apps:read apps:write",
    }),
  );
  const { call } = await bzrMcp(["--server", server]);
  const before = await call("apps_list");
  expect(before.isError).toBe(true);
  expect(before.text).toContain("bazaar_connect");

  const opened = await call("bazaar_connect");
  const page = /http:\/\/\S+\/connect\?\S+?(?=\)|\s|$)/.exec(opened.text)?.[0];
  expect(page, opened.text).toBeDefined();
  expect(new URL(page!).searchParams.get("scope")).toBe(
    "apps:read apps:write data:write",
  );
  await approve(page!);
  const done = await call("bazaar_connect", { waitSeconds: 10 });
  expect(done.text).toBe("Connected as Mcp Tester.");

  expect(
    (
      await call("apps_create", {
        name: "Mcp app",
        url: "http://localhost:5175/",
      })
    ).isError,
  ).toBe(false);
  const appId = (
    JSON.parse((await call("apps_list")).text) as { id: string; name: string }[]
  ).find((a) => a.name === "Mcp app")!.id;
  const put = await call("collection_insert_many", {
    appId,
    collection: "notes",
    docs: [{ id: "n1", text: "hi" }],
  });
  expect(put.isError, put.text).toBe(false);
  expect(
    (await call("collection_get", { appId, collection: "notes", id: "n1" }))
      .text,
  ).toContain("hi");

  // Another run uses the same login, as `bzr whoami` would
  const again = await bzrMcp([]);
  expect((await again.call("bazaar_whoami")).text).toContain(
    "Name: Mcp Tester",
  );
});

test("bzr mcp --dev runs the tools on a mock of its own", async () => {
  writeFileSync(
    join(project, "bazaar.json"),
    JSON.stringify({ devPort: 5176 }),
  );
  const { client, call } = await bzrMcp(["--dev"]);
  const names = (await client.listTools()).tools.map((t) => t.name);
  expect(names).toContain("dev_start");
  expect(names).not.toContain("apps_create");
  const started = await call("dev_start", { people: ["Dana"] });
  expect(started.isError, started.text).toBe(false);
  expect(started.text).toMatch(/http:\/\/127\.0\.0\.1:\d+/);
  expect((await call("dev_stop")).isError).toBe(false);
}, 60_000);
