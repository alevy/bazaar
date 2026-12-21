import fs from "fs";
// @ts-expect-error no declaration file for better-sqlite3
import Database from "better-sqlite3";

import type { DBFactory } from "./types.ts";
import { createSqliteCollectionDb } from "../collection/sqlite.ts";
import { createSqliteTableDb } from "../table/sqlite.ts";

// ── Factory ─────────────────────────────────────────────────────

export function getSqliteDbFactory(opts: {
  path?: string;
  inMemory?: boolean;
}): DBFactory {
  const basePath = opts.path ?? "";
  if (basePath && opts.inMemory !== true) {
    fs.mkdirSync(basePath, { recursive: true });
  }

  const sqliteDbs: Record<string, InstanceType<typeof Database>> = {};
  /** Open CollectionDB/TableDB instances per handle; the last to close closes it. */
  const handleUsers: Record<string, number> = {};

  function getDbFilename(dbName: string): string {
    if (opts.inMemory === true) return ":memory:";
    return basePath + dbName + ".db";
  }

  function openSqliteDb(dbName: string): InstanceType<typeof Database> {
    handleUsers[dbName] = (handleUsers[dbName] ?? 0) + 1;
    if (sqliteDbs[dbName] != null) return sqliteDbs[dbName];

    const db = new Database(getDbFilename(dbName));
    if (opts.inMemory !== true) {
      db.pragma("journal_mode = WAL");
    }
    sqliteDbs[dbName] = db;
    return db;
  }

  function closeSqliteDb(dbName: string): void {
    handleUsers[dbName] = (handleUsers[dbName] ?? 1) - 1;
    if (handleUsers[dbName] > 0) return;
    delete handleUsers[dbName];
    // In memory, the open database is the file: closing it would lose the
    // data. It stays until `drop` or `closeAll`.
    if (opts.inMemory === true) return;
    if (sqliteDbs[dbName] != null) {
      sqliteDbs[dbName].close();
      delete sqliteDbs[dbName];
    }
  }

  function forceClose(name: string): void {
    delete handleUsers[name];
    if (sqliteDbs[name] != null) {
      sqliteDbs[name].close();
      delete sqliteDbs[name];
    }
  }

  return {
    openCollection: async (name) => {
      const rawDb = openSqliteDb(name);
      const db = createSqliteCollectionDb(name, rawDb, () =>
        closeSqliteDb(name),
      );
      db.getStats = async () => {
        if (opts.inMemory === true) return [];
        try {
          const stats = fs.statSync(getDbFilename(name));
          return { storageBytes: stats.size };
        } catch {
          return [];
        }
      };
      return db;
    },
    openTable: async (name) => {
      const rawDb = openSqliteDb(name);
      const tableDb = createSqliteTableDb(name, rawDb);
      const close = tableDb.close;
      tableDb.close = async () => {
        await close();
        closeSqliteDb(name);
      };
      return tableDb;
    },
    drop: async (name) => {
      forceClose(name);
      if (opts.inMemory !== true) {
        try {
          fs.unlinkSync(getDbFilename(name));
        } catch {
          // File may not exist
        }
      }
    },
    exists: async (name) => {
      if (sqliteDbs[name] != null) return true;
      if (opts.inMemory === true) return false;
      return fs.existsSync(getDbFilename(name));
    },
    list: async () => {
      const names = new Set(Object.keys(sqliteDbs));
      if (opts.inMemory !== true) {
        for (const file of fs.readdirSync(basePath || ".")) {
          if (file.endsWith(".db")) names.add(file.slice(0, -".db".length));
        }
      }
      return [...names];
    },
    closeAll: async () => {
      for (const name of Object.keys(sqliteDbs)) forceClose(name);
    },
    backup: async (name, dest) => {
      const db = openSqliteDb(name);
      try {
        await db.backup(dest);
      } finally {
        closeSqliteDb(name);
      }
      const copy = new Database(dest);
      try {
        // Triggers call `_bzr_notify`, which only exists in Bazaar: elsewhere
        // every write to the copy would fail
        const triggers = copy
          .prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
          .all() as { name: string }[];
        for (const { name: trigger } of triggers) {
          copy.exec(`DROP TRIGGER "${trigger.replace(/"/g, '""')}"`);
        }
        // One file, no -wal or -shm next to it
        copy.pragma("journal_mode = DELETE");
      } finally {
        copy.close();
      }
    },
  };
}
