import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, expect, it } from "vitest";

const EXPECTED = [
  "apps_create",
  "apps_delete",
  "apps_get",
  "apps_list",
  "apps_update",
  "bazaar_connect",
  "bazaar_whoami",
  "collection_delete",
  "collection_export",
  "collection_get",
  "collection_insert_many",
  "collection_query",
  "collection_update",
  "collections_list",
  "granted_list",
  "groups_add_member",
  "groups_create",
  "groups_list",
  "groups_remove_member",
  "links_create",
  "links_delete",
  "links_list",
  "permissions_grant",
  "permissions_list",
  "permissions_revoke",
];

const DEV_EXPECTED = [
  "bazaar_whoami",
  "collection_delete",
  "collection_export",
  "collection_get",
  "collection_insert_many",
  "collection_query",
  "collection_update",
  "collections_list",
  "dev_as",
  "dev_people_add",
  "dev_start",
  "dev_stop",
  "granted_list",
  "groups_add_member",
  "groups_create",
  "groups_list",
  "groups_remove_member",
  "links_create",
  "links_delete",
  "links_list",
  "permissions_grant",
  "permissions_list",
  "permissions_revoke",
];

// Anchor on this file, not process.cwd(), so the test works from any directory.
const pkgDir = join(import.meta.dirname, "..");

let cfg: string;
beforeAll(() => {
  cfg = mkdtempSync(join(tmpdir(), "bazaar-stdio-"));
  execFileSync("node", ["build.mjs"], { cwd: pkgDir, stdio: "pipe" });
}, 60_000);
afterAll(() => rmSync(cfg, { recursive: true, force: true }));

it("bundled server lists all tools over stdio with clean stderr", async () => {
  const transport = new StdioClientTransport({
    command: "node",
    args: [join(pkgDir, "dist", "server.js")],
    env: {
      ...(process.env as Record<string, string>),
      XDG_CONFIG_HOME: cfg,
      BAZAAR_DEV: "",
    },
    stderr: "pipe",
  });
  let err = "";
  transport.stderr?.on("data", (d) => (err += String(d)));
  const client = new Client({ name: "stdio-test", version: "0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...EXPECTED].sort());
  } finally {
    await client.close();
  }
  expect(err).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|Bearer |token=/i);
});

it("BAZAAR_DEV=1 serves only the test copy tools, each labelled", async () => {
  const transport = new StdioClientTransport({
    command: "node",
    args: [join(pkgDir, "dist", "server.js")],
    env: {
      ...(process.env as Record<string, string>),
      XDG_CONFIG_HOME: cfg,
      BAZAAR_DEV: "1",
    },
    cwd: cfg,
    stderr: "pipe",
  });
  const client = new Client({ name: "stdio-test", version: "0" });
  try {
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe("bazaar-dev");
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names.sort()).toEqual([...DEV_EXPECTED].sort());
    expect(names.some((n) => n.startsWith("apps_"))).toBe(false);
    expect(names).not.toContain("bazaar_connect");
    for (const t of tools)
      expect(t.description).toMatch(/^Test copy \(local mock\): /);
    // There's no apps_list here: appId points at the local-… id from dev_start.
    const withAppId = tools.filter(
      (t) =>
        (t.inputSchema.properties as Record<string, unknown> | undefined)
          ?.appId,
    );
    expect(withAppId.length).toBeGreaterThan(5);
    for (const t of withAppId) {
      const d =
        (t.inputSchema.properties!.appId as { description?: string })
          .description ?? "";
      expect(d, t.name).toContain("the local-… id from dev_start");
      expect(d, t.name).not.toContain("apps_list");
    }
    // Not started: says so plainly, and never touches real credentials.
    const r = (await client.callTool({
      name: "bazaar_whoami",
      arguments: {},
    })) as { isError?: boolean; content: { text: string }[] };
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toBe(
      "The test copy isn't running yet. Run dev_start first.",
    );
  } finally {
    await client.close();
  }
});

type Reply = { isError?: boolean; content: { text: string }[] };

function devTransport(extra: Record<string, string>, cwd: string) {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    XDG_CONFIG_HOME: cfg,
    BAZAAR_DEV: "1",
    ...extra,
  };
  if (!("BAZAAR_URL" in extra)) delete env.BAZAAR_URL;
  return new StdioClientTransport({
    command: "node",
    args: [join(pkgDir, "dist", "server.js")],
    env,
    cwd,
    stderr: "pipe",
  });
}

const refuses = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createConnection({ port, host: "127.0.0.1" });
    s.once("connect", () => (s.destroy(), resolve(false)));
    s.once("error", () => resolve(true));
  });

it("closing stdin stops the test copy's mock process", async () => {
  const proj = mkdtempSync(join(tmpdir(), "bazaar-stdio-proj-"));
  writeFileSync(join(proj, "bazaar.json"), JSON.stringify({ devPort: 5199 }));
  const client = new Client({ name: "stdio-test", version: "0" });
  let port = 0;
  try {
    await client.connect(devTransport({}, proj));
    const r = (await client.callTool({
      name: "dev_start",
      arguments: {},
    })) as Reply;
    expect(r.isError).toBeFalsy();
    port = Number(
      /http:\/\/(?:127\.0\.0\.1|localhost):(\d+)/.exec(r.content[0]!.text)?.[1],
    );
    expect(port).toBeGreaterThan(0);
    expect(await refuses(port)).toBe(false); // the mock is up
  } finally {
    await client.close(); // closes the server's stdin
  }
  const deadline = Date.now() + 3000;
  while (!(await refuses(port)) && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 100));
  expect(await refuses(port)).toBe(true);
  rmSync(proj, { recursive: true, force: true });
}, 30_000);

it("dev_start refuses plainly when BAZAAR_URL is not on this computer", async () => {
  const proj = mkdtempSync(join(tmpdir(), "bazaar-stdio-proj-"));
  const client = new Client({ name: "stdio-test", version: "0" });
  try {
    await client.connect(
      devTransport({ BAZAAR_URL: "https://cloud.bzr.dev" }, proj),
    );
    const r = (await client.callTool({
      name: "dev_start",
      arguments: {},
    })) as Reply;
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toBe(
      "The test copy only runs on this computer, but BAZAAR_URL points somewhere else, so it won't start.",
    );
  } finally {
    await client.close();
    rmSync(proj, { recursive: true, force: true });
  }
}, 30_000);
