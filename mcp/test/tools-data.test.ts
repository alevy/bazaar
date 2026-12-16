import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { TokenAuth } from "../src/auth/token-auth.ts";
import { buildServer } from "../src/server.ts";
import { toCsv } from "../src/tools/data.ts";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.ts";

let mock: MockBazaar;
let token: string;
let dir: string;
let appId: string;
let call: (
  name: string,
  args?: Record<string, unknown>,
) => Promise<{ isError: boolean; text: string }>;
let n = 0;
const col = () => `c${Date.now().toString(36)}${n++}`;
const mk = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `d${i}`,
    n: i,
    tag: i % 40 === 0 ? "special" : "plain",
    nested: { a: i },
  }));

beforeAll(async () => {
  mock = await startMockBazaar();
  token = await mock.toolToken("data@example.com");
});
afterAll(async () => {
  await mock?.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bazaar-data-"));
  const auth = new TokenAuth({ baseUrl: mock.url, token: async () => token });
  const server = buildServer(auth, {
    files: { protectedDir: join(dir, "bazaar-mcp") },
  });
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  call = async (name, args = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: !!r.isError, text: r.content[0]!.text };
  };
  if (!appId) {
    await call("apps_create", {
      name: "DataApp",
      url: "http://localhost:5200/",
    });
    appId = JSON.parse((await call("apps_list")).text).find(
      (a: any) => a.name === "DataApp",
    ).id;
  }
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const query = async (collection: string, extra: Record<string, unknown> = {}) =>
  JSON.parse(
    (await call("collection_query", { appId, collection, ...extra })).text,
  );

describe("data tools", () => {
  it("insert_many creates a missing collection and reports partial failure", async () => {
    const c = col();
    const first = await call("collection_insert_many", {
      appId,
      collection: c,
      docs: [{ id: "d4", n: 4 }],
    });
    expect(first.text).toContain(`Created collection \`${c}\`.`);
    const r = await call("collection_insert_many", {
      appId,
      collection: c,
      docs: mk(30),
    });
    expect(r.text).not.toContain("Created collection");
    const out = JSON.parse(r.text.slice(r.text.indexOf("{")));
    expect(out.inserted).toHaveLength(29);
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0]).toMatchObject({ index: 4, id: "d4" });
    expect(out.failed[0].kind).toBe("already_exists");
    expect(out.failed[0].error).toMatch(/already exists/i);
    expect(r.text).toContain("Inserted 29 of 30; 1 failed (already exist)");
    expect((await call("collections_list", { appId })).text).toContain(c);
  });

  it("query caps at 50 by default, honours limit and offset", async () => {
    const c = col();
    await call("collection_insert_many", {
      appId,
      collection: c,
      docs: mk(120),
    });
    const d = await query(c);
    expect(d.returned).toBe(50);
    expect(d.truncated).toBe(true);
    const all = await query(c, { limit: 500 });
    expect(all.returned).toBe(120);
    expect(all.truncated).toBe(false);
    const page = await query(c, { offset: 100, limit: 10 });
    expect(page.returned).toBe(10);
    expect(page.truncated).toBe(true);
    const last = await query(c, { offset: 110, limit: 10 });
    expect(last.returned).toBe(10);
    expect(last.truncated).toBe(false);
  });

  it("get and update (nested merge)", async () => {
    const c = col();
    await call("collection_insert_many", {
      appId,
      collection: c,
      docs: [{ id: "x", a: { b: 1, c: 2 } }],
    });
    await call("collection_update", {
      appId,
      collection: c,
      id: "x",
      patch: { a: { b: 9 } },
    });
    expect(
      JSON.parse(
        (await call("collection_get", { appId, collection: c, id: "x" })).text,
      ).a,
    ).toEqual({ b: 9, c: 2 });
  });

  it("delete by filter needs confirm, then deletes; delete by ids", async () => {
    const c = col();
    await call("collection_insert_many", {
      appId,
      collection: c,
      docs: mk(120),
    });
    const filter = { tag: { $eq: "special" } };
    const dry = await call("collection_delete", {
      appId,
      collection: c,
      filter,
    });
    expect(dry.text).toContain("Would delete 3 documents");
    expect((await query(c, { limit: 500 })).returned).toBe(120);
    const real = await call("collection_delete", {
      appId,
      collection: c,
      filter,
      confirm: true,
    });
    expect(real.text).toContain("Deleted 3 documents");
    expect((await query(c, { limit: 500 })).returned).toBe(117);
    const byIds = await call("collection_delete", {
      appId,
      collection: c,
      ids: ["d1", "d2"],
      confirm: true,
    });
    expect(byIds.text).toContain("Deleted 2 documents");
    expect((await query(c, { limit: 500 })).returned).toBe(115);
    const both = await call("collection_delete", {
      appId,
      collection: c,
      ids: ["d1"],
      filter,
    });
    expect(both.isError).toBe(true);
    expect(
      (await call("collection_delete", { appId, collection: c })).isError,
    ).toBe(true);
  });

  it("collection_drop reports what would be lost, then removes the collection only with confirm", async () => {
    const c = col();
    const other = col();
    await call("collection_insert_many", { appId, collection: c, docs: mk(3) });
    await call("collection_insert_many", {
      appId,
      collection: other,
      docs: mk(1),
    });
    await call("permissions_grant", {
      appId,
      collection: c,
      granteeType: "any",
      types: ["read"],
    });
    await call("permissions_grant", {
      appId,
      collection: other,
      granteeType: "any",
      types: ["read"],
    });
    await call("links_create", { appId, collection: c, types: ["read"] });
    const dry = await call("collection_drop", { appId, collection: c });
    expect(dry.isError).toBe(false);
    expect(dry.text).toContain("3 documents, 1 grant and 1 share link");
    expect(dry.text).toContain("Nothing was changed");
    expect(
      JSON.parse((await call("collections_list", { appId })).text),
    ).toContain(c);

    const real = await call("collection_drop", {
      appId,
      collection: c,
      confirm: true,
    });
    expect(real.text).toContain(`Removed collection \`${c}\``);
    const left = JSON.parse((await call("collections_list", { appId })).text);
    expect(left).not.toContain(c);
    expect(left).toContain(other);
    expect((await query(other)).returned).toBe(1);

    const missing = await call("collection_drop", {
      appId,
      collection: c,
      confirm: true,
    });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("no collection");
  });

  it("exports CSV and JSON without echoing data; refuses the login's dir", async () => {
    const c = col();
    await call("collection_insert_many", {
      appId,
      collection: c,
      docs: [...mk(119), { id: "q", note: 'he said "hi", ok' }],
    });
    const p = join(dir, "bazaar-mcp", "nested", "x.json");
    const outside = join(
      await mkdtemp(join(tmpdir(), "bazaar-exp-")),
      "sub",
      "x.csv",
    );
    const r = await call("collection_export", {
      appId,
      collection: c,
      format: "csv",
      path: outside,
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("120");
    expect(r.text).toContain(outside);
    expect(r.text).not.toContain("special");
    expect(r.text).not.toContain("he said");
    const lines = (await readFile(outside, "utf8")).trimEnd().split("\r\n");
    expect(lines[0]).toContain("id");
    expect(lines).toHaveLength(121);
    expect(await readFile(outside, "utf8")).toContain('"he said ""hi"", ok"');
    expect(await readFile(outside, "utf8")).toContain('"{""a"":3}"');

    const j = join(tmpdir(), `bazaar-exp-${c}.json`);
    expect(
      (
        await call("collection_export", {
          appId,
          collection: c,
          format: "json",
          path: j,
        })
      ).isError,
    ).toBe(false);
    expect(JSON.parse(await readFile(j, "utf8"))).toHaveLength(120);

    const bad = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: p,
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/keeps the Bazaar login/);
    const esc = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: join(dir, "bazaar-mcp", "..", "bazaar-mcp", "a.json"),
    });
    expect(esc.isError).toBe(true);
  });

  it("export refuses to overwrite unless asked, refuses relative paths, and reports local errors plainly", async () => {
    const c = col();
    await call("collection_insert_many", { appId, collection: c, docs: mk(3) });
    const out = join(await mkdtemp(join(tmpdir(), "bazaar-exp-")), "x.json");
    await writeFile(out, "keep me");
    const refused = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: out,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("already exists");
    expect(refused.text).toContain("overwrite: true");
    expect(refused.text).not.toMatch(/Bazaar/);
    expect(await readFile(out, "utf8")).toBe("keep me");
    const ok = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: out,
      overwrite: true,
    });
    expect(ok.isError).toBe(false);
    expect(JSON.parse(await readFile(out, "utf8"))).toHaveLength(3);

    const rel = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: "out/x.json",
    });
    expect(rel.isError).toBe(true);
    expect(rel.text).toContain("use an absolute path or one starting with ~");

    const dirTarget = await mkdtemp(join(tmpdir(), "bazaar-exp-"));
    const isDir = await call("collection_export", {
      appId,
      collection: c,
      format: "json",
      path: dirTarget,
      overwrite: true,
    });
    expect(isDir.isError).toBe(true);
    expect(isDir.text).toContain(`Couldn't write ${dirTarget}: EISDIR`);
    expect(isDir.text).not.toContain("talking to Bazaar");
  });

  it("rejects an app that is not the user's", async () => {
    const r = await call("collections_list", { appId: "nope" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("not one of your apps");
  });
});

describe("toCsv column order", () => {
  it("puts id first, then other keys in first-seen order", () => {
    expect(
      toCsv([
        { name: "a", id: "1", z: 1 },
        { a: 2, id: "2" },
      ]).split("\r\n")[0],
    ).toBe("id,name,z,a");
  });
});
