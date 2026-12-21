import fs from "fs";
import os from "os";
import path from "path";

import { getSqliteDbFactory } from "../db/factory/sqlite.ts";
import { storageBytes } from "../utils/space.ts";
import { unwrap } from "../types/result.ts";

describe("SQLite factory (file-based)", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-sqlite-factory-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("list includes databases that are no longer open", async () => {
    const factory = getSqliteDbFactory({ path: dir + "/" });
    const db = await factory.openCollection("user1_app1");
    unwrap(await db.schema.createCollection("notes"));
    await factory.closeAll();

    const fresh = getSqliteDbFactory({ path: dir + "/" });
    expect(await fresh.list()).toEqual(["user1_app1"]);
  });

  test("getStats reports the file size", async () => {
    const factory = getSqliteDbFactory({ path: dir + "/" });
    const db = await factory.openCollection("user1_app1");
    unwrap(await db.schema.createCollection("notes"));
    unwrap(await db.insertOne("notes", { id: "1", text: "hello" }));

    expect(storageBytes(await db.getStats?.())).toBeGreaterThan(0);
    await factory.closeAll();
  });
});

describe("SQLite factory (in memory)", () => {
  // Each MCP data call opens the app DB on a socket of its own, and closes it
  // when that socket goes: the next one must find what the last one wrote
  test("keeps a database's data once its last handle closes, as a file does", async () => {
    const factory = getSqliteDbFactory({ path: "", inMemory: true });
    const first = await factory.openCollection("user1_app1");
    unwrap(await first.schema.createCollection("notes"));
    unwrap(await first.insertOne("notes", { id: "1", text: "hello" }));
    await first.close();

    expect(await factory.exists("user1_app1")).toBe(true);
    const again = await factory.openCollection("user1_app1");
    expect(unwrap(await again.getOne("notes", "1"))).toMatchObject({
      text: "hello",
    });
    await again.close();

    await factory.drop("user1_app1");
    expect(await factory.exists("user1_app1")).toBe(false);
    await factory.closeAll();
  });
});

describe("storageBytes", () => {
  test("reads SQL backend stats", () => {
    expect(storageBytes({ storageBytes: 42 })).toBe(42);
  });

  test("treats missing stats as zero", () => {
    expect(storageBytes(undefined)).toBe(0);
    expect(storageBytes([])).toBe(0);
  });
});
