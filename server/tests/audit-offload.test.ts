import { getTableDbCases } from "./helpers/db-cases.ts";
import { migrateAuditDb } from "../db/lifecycle/migrate.ts";
import { auditTableNames } from "../db/names.ts";
import { unwrap } from "../types/result.ts";
import { offloadAuditLogs } from "../audit/offload.ts";
import type { BlobStore } from "../blob/types.ts";
import type { TableDB } from "../db/table/types.ts";

const memoryBlobStore = (
  blobs = new Map<string, { data: Buffer; contentType: string }>(),
): BlobStore => {
  return {
    put: async (key, data, contentType) => {
      blobs.set(key, { data, contentType });
    },
    putIfAbsent: async () => true,
    get: async (key) => blobs.get(key) ?? null,
    delete: async (key) => {
      blobs.delete(key);
    },
    exists: async (key) => blobs.has(key),
  };
};

for (const t of getTableDbCases()) {
  describe(`Audit offload – ${t.name}`, () => {
    let db: TableDB;

    beforeEach(async () => {
      db = await t.factory.openTable("audit_offload");
      unwrap(await migrateAuditDb(db));
    });

    afterEach(async () => {
      await db.close();
      await t.factory.drop("audit_offload");
    });

    it("offloads only rows older than an hour", async () => {
      const row = (id: string, msAgo: number) => ({
        id,
        ts: new Date(Date.now() - msAgo).toISOString(),
        sink: "internal",
        actorId: "u1",
        source: "socket",
        event: "v1:collection:getAll",
        category: "data_read",
        success: true,
        retentionDays: 30,
        offloaded: false,
      });
      unwrap(
        await db.insert(auditTableNames.audit_logs, row("old", 2 * 3600_000)),
      );
      unwrap(await db.insert(auditTableNames.audit_logs, row("new", 60_000)));

      await offloadAuditLogs(db, memoryBlobStore())();

      const rows = unwrap(
        await db.query<{ id: string; offloaded: boolean }>(
          auditTableNames.audit_logs,
          { where: { offloaded: true } },
        ),
      );
      expect(rows.map((r) => r.id)).toEqual(["old"]);
    });

    it("writes each run to its own file, never rewriting one", async () => {
      const blobs = new Map<string, { data: Buffer; contentType: string }>();
      const store = memoryBlobStore(blobs);
      const ts = "2026-12-01T10:00:00.000Z";
      const row = (id: string) => ({
        id,
        ts,
        sink: "internal",
        actorId: "u1",
        source: "socket",
        event: "v1:collection:getAll",
        category: "data_read",
        success: true,
        retentionDays: 30,
        offloaded: false,
      });
      unwrap(await db.insert(auditTableNames.audit_logs, row("a")));
      await offloadAuditLogs(db, store)();
      await new Promise((r) => setTimeout(r, 5));
      unwrap(await db.insert(auditTableNames.audit_logs, row("b")));
      await offloadAuditLogs(db, store)();

      const keys = [...blobs.keys()].sort();
      expect(keys).toHaveLength(2);
      for (const key of keys) {
        expect(key).toMatch(
          /^audit-logs\/u1\/2026-12-01\/\d{8}T\d{6}\.\d{3}Z\.jsonl$/,
        );
      }
      const ids = keys.map(
        (k) => JSON.parse(blobs.get(k)!.data.toString()).id as string,
      );
      expect(ids).toEqual(["a", "b"]);
    });
  });
}
