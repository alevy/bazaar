import "dotenv/config";

import { collectionNames, getDbName } from "../db/names.ts";
import { migrateBazaar } from "../db/lifecycle/migrate.ts";
import { bazaarTableSchemas } from "../bazaar/schemas.ts";
import { openTestDbs, type TestDbs, createAppDB } from "./helpers/context.ts";
import { getMockDbFactory } from "../db/factory/mock.ts";
import { getSqliteDbFactory } from "../db/factory/sqlite.ts";
import { getPostgresDbFactory } from "../db/factory/postgres.ts";
import { unwrap } from "../types/result.ts";
import type { DBFactory } from "../db/factory/types.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import { hashSecret } from "../utils/secret-hash.ts";

const ownerId = "test-owner-id";
const appId = "test-app";
const testDb = process.env.TEST_DB ?? "mock";

type TestCase = {
  name: string;
  createFactory: () => DBFactory;
};

const baseCases: TestCase[] = [
  {
    name: "MockDB",
    createFactory: () => getMockDbFactory(),
  },
  {
    name: "SQLiteDB",
    createFactory: () => getSqliteDbFactory({ path: "", inMemory: true }),
  },
];

const dockerCases: TestCase[] = [
  {
    name: "PostgresDB (app-level)",
    createFactory: () =>
      getPostgresDbFactory({
        host: process.env.POSTGRES_HOST ?? "localhost",
        port: Number(process.env.POSTGRES_PORT) || 5433,
        database: process.env.POSTGRES_DB ?? "bazaar",
        user: process.env.POSTGRES_USER ?? "bazaar",
        password: process.env.POSTGRES_PASSWORD ?? "bazaar",
      }),
  },
];

function getTestCases(): TestCase[] {
  if (testDb === "full" || testDb === "postgres") {
    return [...baseCases, ...dockerCases];
  }
  return baseCases;
}

const testCases = getTestCases();

for (const t of testCases) {
  describe(`Shared migration vs interface migration - ${t.name}`, () => {
    let dbsA: TestDbs;
    let dbsB: TestDbs;

    const cleanupAB = async () => {
      await dbsA.reset();
      await dbsB.reset();
    };

    describe("migrateBazaar", () => {
      beforeEach(async () => {
        const factoryA = t.createFactory();
        dbsA = await openTestDbs(factoryA, factoryA);
        const factoryB = t.createFactory();
        dbsB = await openTestDbs(factoryB, factoryB);

        unwrap(await migrateBazaar(dbsA.bazaar));
        unwrap(await migrateBazaar(dbsB.bazaar));
      });

      afterEach(cleanupAB);

      it("creates every bazaar table", async () => {
        const tables = unwrap(await dbsB.bazaar.schema.listTables());
        for (const name of Object.keys(bazaarTableSchemas)) {
          expect(tables).toContain(name);
        }
      });

      it.skipIf(t.name === "MockDB")("makes user emails unique", async () => {
        const db = bazaarDb(dbsA);
        unwrap(
          await db.insertOne(collectionNames.users, {
            id: "u1",
            email: "same@bazaar.test",
          }),
        );
        const second = await db.insertOne(collectionNames.users, {
          id: "u2",
          email: "same@bazaar.test",
        });
        expect(second.success).toBe(false);
        if (!second.success) {
          expect(second.error.type).toBe("DUPLICATE_VALUE");
          expect(second.error.message).toMatch(/unique|duplicate/i);
        }
      });
    });

    describe("migrateBazaar: columns", () => {
      let dbs: TestDbs;

      beforeEach(async () => {
        const factory = t.createFactory();
        dbs = await openTestDbs(factory, factory);
      });

      afterEach(async () => {
        await dbs.reset();
      });

      it("adds columns a table lacks", async () => {
        const users = bazaarTableSchemas[collectionNames.users]!;
        unwrap(
          await dbs.bazaar.schema.createTable(
            collectionNames.users,
            users.filter((c) => c.name !== "lastLogin"),
          ),
        );

        unwrap(await migrateBazaar(dbs.bazaar));

        const columns = unwrap(
          await dbs.bazaar.schema.describeTable(collectionNames.users),
        );
        expect(columns?.map((c) => c.name)).toContain("lastLogin");
      });

      it("hashes sessions' plain tokens and drops their columns", async () => {
        const table = collectionNames.sessions;
        unwrap(
          await dbs.bazaar.schema.createTable(table, [
            ...bazaarTableSchemas[table]!,
            { name: "accessToken", type: "string", required: true },
            { name: "refreshToken", type: "string" },
          ]),
        );
        unwrap(
          await dbs.bazaar.schema.createIndex(
            table,
            "accessToken",
            ["accessToken"],
            { unique: true },
          ),
        );
        const row = (id: string, extra: Record<string, unknown>) =>
          dbs.bazaar.insert(table, { id, appId: "a", userId: "u", ...extra });
        const inAYear = new Date(Date.now() + 365 * 86_400_000);
        const inADay = new Date(Date.now() + 86_400_000);
        unwrap(
          await row("s1", {
            accessToken: "t1",
            refreshToken: "r1",
            accessTokenExpiresAt: inAYear,
          }),
        );
        unwrap(
          await row("s2", { accessToken: "t2", accessTokenExpiresAt: inADay }),
        );
        // Hashed by a run that stopped before dropping the columns
        unwrap(
          await row("s3", {
            accessToken: "t3",
            accessTokenHash: hashSecret("t3"),
          }),
        );

        unwrap(await migrateBazaar(dbs.bazaar));
        unwrap(await migrateBazaar(dbs.bazaar));

        const columns = unwrap(await dbs.bazaar.schema.describeTable(table));
        const names = columns?.map((c) => c.name);
        expect(names).not.toContain("accessToken");
        expect(names).not.toContain("refreshToken");
        const rows = unwrap(
          await dbs.bazaar.query<Record<string, unknown>>(table, {
            orderBy: { id: "asc" },
          }),
        );
        expect(
          rows.map((r) => [r.accessTokenHash, r.refreshTokenHash]),
        ).toEqual([
          [hashSecret("t1"), hashSecret("r1")],
          [hashSecret("t2"), null],
          [hashSecret("t3"), null],
        ]);
        // A year's login ends within the idle time; a shorter one stays
        const ends = rows.map((r) =>
          new Date(r.accessTokenExpiresAt as string).getTime(),
        );
        expect(ends[0]).toBeLessThanOrEqual(Date.now() + 30 * 86_400_000);
        expect(ends[0]).toBeGreaterThan(Date.now() + 29 * 86_400_000);
        expect(ends[1]).toBe(inADay.getTime());
      });
    });

    describe("migrateAppDB", () => {
      beforeEach(async () => {
        const factoryA = t.createFactory();
        dbsA = await openTestDbs(factoryA, factoryA);
        const factoryB = t.createFactory();
        dbsB = await openTestDbs(factoryB, factoryB);

        await migrateBazaar(dbsA.bazaar);
        await migrateBazaar(dbsB.bazaar);

        await createAppDB(dbsA, getDbName(ownerId, appId), ownerId);
        await createAppDB(dbsB, getDbName(ownerId, appId), ownerId);
      });

      afterEach(cleanupAB);

      it("creates the same app collections", async () => {
        const dbName = getDbName(ownerId, appId);
        const appDbA = unwrap(await dbsA.appData.open(dbName)).db;
        const appDbB = unwrap(await dbsB.appData.open(dbName)).db;
        const colsA = unwrap(await appDbA.schema.listCollections()).sort();
        const colsB = unwrap(await appDbB.schema.listCollections()).sort();
        expect(colsB).toEqual(colsA);
      });

      it("creates _groups and _permissions", async () => {
        const dbName = getDbName(ownerId, appId);
        const appDb = unwrap(await dbsB.appData.open(dbName)).db;
        const cols = unwrap(await appDb.schema.listCollections());
        expect(cols).toContain(collectionNames.groups);
        expect(cols).toContain(collectionNames.permissions);
      });

      it("seeds the same number of default permissions", async () => {
        const dbName = getDbName(ownerId, appId);
        const appDbA = unwrap(await dbsA.appData.open(dbName)).db;
        const appDbB = unwrap(await dbsB.appData.open(dbName)).db;
        const permsA = unwrap(await appDbA.getAll(collectionNames.permissions));
        const permsB = unwrap(await appDbB.getAll(collectionNames.permissions));
        expect(permsB).toHaveLength(permsA.length);
        expect(permsB).toHaveLength(7);
      });

      it("seeds permissions with matching structure", async () => {
        const dbName = getDbName(ownerId, appId);
        const appDbA = unwrap(await dbsA.appData.open(dbName)).db;
        const appDbB = unwrap(await dbsB.appData.open(dbName)).db;
        const permsA = unwrap(await appDbA.getAll(collectionNames.permissions));
        const permsB = unwrap(await appDbB.getAll(collectionNames.permissions));

        const normalize = (perms: Record<string, unknown>[]) =>
          perms
            .map(({ id: _, ...rest }) => rest)
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

        expect(normalize(permsB)).toEqual(normalize(permsA));
      });

      it("is idempotent — re-running does not duplicate permissions", async () => {
        const dbName = getDbName(ownerId, appId);

        await createAppDB(dbsA, dbName, ownerId);
        await createAppDB(dbsB, dbName, ownerId);

        const appDbA = unwrap(await dbsA.appData.open(dbName)).db;
        const appDbB = unwrap(await dbsB.appData.open(dbName)).db;
        const permsA = unwrap(await appDbA.getAll(collectionNames.permissions));
        const permsB = unwrap(await appDbB.getAll(collectionNames.permissions));
        expect(permsB).toHaveLength(permsA.length);
        expect(permsB).toHaveLength(7);
      });
    });

    describe("filter queries on indexed fields", () => {
      let dbs: TestDbs;

      beforeEach(async () => {
        const factory = t.createFactory();
        dbs = await openTestDbs(factory, factory);
        unwrap(await migrateBazaar(dbs.bazaar));
      });

      afterEach(async () => {
        await dbs.reset();
      });

      it("supports single-field filter on _users.handle", async () => {
        const db = bazaarDb(dbs);
        unwrap(
          await db.insertOne(collectionNames.users, {
            id: "u1",
            email: "alice@bazaar.test",
            handle: "alice",
            name: "Alice",
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.users, {
            id: "u2",
            email: "bob@bazaar.test",
            handle: "bob",
            name: "Bob",
          }),
        );

        const results = unwrap(
          await db.getAll(collectionNames.users, {
            filter: { handle: "alice" },
          }),
        );
        expect(results).toHaveLength(1);
        expect(results[0].handle).toBe("alice");
      });

      it("supports single-field filter on _apps.ownerId", async () => {
        const db = bazaarDb(dbs);
        unwrap(
          await db.insertOne(collectionNames.apps, {
            id: "app1",
            ownerId: "owner-a",
            name: "App 1",
            url: "https://app1.test",
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.apps, {
            id: "app2",
            ownerId: "owner-b",
            name: "App 2",
            url: "https://app2.test",
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.apps, {
            id: "app3",
            ownerId: "owner-a",
            name: "App 3",
            url: "https://app3.test",
          }),
        );

        const results = unwrap(
          await db.getAll(collectionNames.apps, {
            filter: { ownerId: "owner-a" },
          }),
        );
        expect(results).toHaveLength(2);
        expect(results.every((r) => r.ownerId === "owner-a")).toBe(true);
      });

      it("supports compound filter on _contacts[userId, contactUserId]", async () => {
        const db = bazaarDb(dbs);
        unwrap(
          await db.insertOne(collectionNames.contacts, {
            id: "c1",
            userId: "u1",
            contactUserId: "u2",
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.contacts, {
            id: "c2",
            userId: "u1",
            contactUserId: "u3",
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.contacts, {
            id: "c3",
            userId: "u2",
            contactUserId: "u1",
          }),
        );

        const results = unwrap(
          await db.getAll(collectionNames.contacts, {
            filter: { userId: "u1", contactUserId: "u2" },
          }),
        );
        expect(results).toHaveLength(1);
        expect(results[0].id).toBe("c1");
      });

      it("supports compound filter on _sessions[appId, userId]", async () => {
        const db = bazaarDb(dbs);
        unwrap(
          await db.insertOne(collectionNames.sessions, {
            id: "s1",
            appId: "app1",
            userId: "u1",
            accessTokenHash: hashSecret("t1"),
            refreshTokenHash: hashSecret("r1"),
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.sessions, {
            id: "s2",
            appId: "app1",
            userId: "u2",
            accessTokenHash: hashSecret("t2"),
            refreshTokenHash: hashSecret("r2"),
          }),
        );
        unwrap(
          await db.insertOne(collectionNames.sessions, {
            id: "s3",
            appId: "app2",
            userId: "u1",
            accessTokenHash: hashSecret("t3"),
            refreshTokenHash: hashSecret("r3"),
          }),
        );

        const results = unwrap(
          await db.getAll(collectionNames.sessions, {
            filter: { appId: "app1", userId: "u1" },
          }),
        );
        expect(results).toHaveLength(1);
        expect(results[0].id).toBe("s1");
      });

      it("returns empty array for filter with no matches", async () => {
        const db = bazaarDb(dbs);
        unwrap(
          await db.insertOne(collectionNames.users, {
            id: "u1",
            email: "alice@bazaar.test",
            handle: "alice",
          }),
        );

        const results = unwrap(
          await db.getAll(collectionNames.users, {
            filter: { handle: "nonexistent" },
          }),
        );
        expect(results).toHaveLength(0);
      });
    });
  });
}
