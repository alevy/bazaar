import { access, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { DataClient } from "../bazaar-client/data.ts";
import type { Doc, Filter } from "../bazaar-client/types.ts";
import { BazaarToolError, userMessage } from "../errors.ts";
import { json, safe, text, withData, type ToolModule } from "./format.ts";

const PAGE = 500;
const appId = z.string().describe("The app id from apps_list");
const ownerId = z
  .string()
  .optional()
  .describe("Act in this owner's (organization's) data instead of your own");
const collection = z.string().min(1);
const filter = z
  .record(z.string(), z.unknown())
  .optional()
  .describe('Bazaar filter, e.g. {"status":{"$eq":"open"}}');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** True when `p` (resolved, normalized) is `dir` or inside it. */
export function insideDir(dir: string, p: string): boolean {
  const rel = relative(resolve(dir), resolve(p));
  return (
    rel === "" ||
    !(rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
  );
}

/**
 * Expands a leading `~` and normalizes. Relative paths are refused: they would resolve against the
 * server's working directory, which the user can't see.
 */
export function resolvePath(p: string): string {
  if (p === "~" || p.startsWith("~/") || p.startsWith("~" + sep))
    p = homedir() + p.slice(1);
  if (!isAbsolute(p))
    throw new BazaarToolError(
      "local",
      `"${p}" is a relative path; use an absolute path or one starting with ~`,
    );
  return resolve(p);
}

const fsCode = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? "error";

/** Turn a local file-system failure into a message about this computer, not Bazaar. */
function writeError(target: string, e: unknown): BazaarToolError {
  const code = fsCode(e);
  if (code === "EEXIST")
    return new BazaarToolError(
      "local",
      `A file already exists there; pass overwrite: true to replace it. Couldn't write ${target}`,
    );
  return new BazaarToolError("local", `Couldn't write ${target}: ${code}`);
}

/** RFC 4180 field quoting. */
export function csvField(v: unknown): string {
  if (v === undefined || v === null) return "";
  const s =
    typeof v === "string"
      ? v
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(docs: Doc[]): string {
  const cols: string[] = ["id"];
  const seen = new Set<string>(cols);
  for (const d of docs)
    for (const k of Object.keys(d))
      if (!seen.has(k)) (seen.add(k), cols.push(k));
  const rows = [
    cols.map(csvField).join(","),
    ...docs.map((d) => cols.map((c) => csvField(d[c])).join(",")),
  ];
  return rows.join("\r\n") + "\r\n";
}

/** Fetch docs in [offset, offset + count). endOffset is exclusive on the server. */
const page = (
  d: DataClient,
  c: string,
  f: Filter | undefined,
  offset: number,
  count: number,
  o?: string,
  orderBy?: Record<string, "asc" | "desc">,
) =>
  d.getAll(c, {
    filter: f,
    startOffset: offset,
    endOffset: offset + count,
    orderBy,
    ownerId: o,
  });

export const register: ToolModule = (server, ctx) => {
  server.registerTool(
    "collections_list",
    {
      description: "Lists the names of the collections in a Bazaar app's data.",
      inputSchema: { appId, ownerId },
      annotations: { title: "List collections", readOnlyHint: true },
    },
    safe(async (a) =>
      json(await withData(ctx, a.appId, (d) => d.collectionsList(a.ownerId))),
    ),
  );

  server.registerTool(
    "collection_query",
    {
      description:
        "Reads documents from a collection, optionally filtered and ordered. Results are capped (default 50, max 500 per call); `truncated` is true when more documents exist, so page with offset. Use collection_export for whole collections.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        filter,
        orderBy: z
          .record(z.string(), z.enum(["asc", "desc"]))
          .optional()
          .describe('e.g. {"createdAt":"desc"}'),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(PAGE).default(50),
      },
      annotations: { title: "Query collection", readOnlyHint: true },
    },
    safe(async (a) => {
      const docs = await withData(ctx, a.appId, (d) =>
        page(
          d,
          a.collection,
          a.filter,
          a.offset,
          a.limit + 1,
          a.ownerId,
          a.orderBy,
        ),
      );
      const shown = docs.slice(0, a.limit);
      return json({
        docs: shown,
        returned: shown.length,
        truncated: docs.length > a.limit,
      });
    }),
  );

  server.registerTool(
    "collection_get",
    {
      description: "Reads one document by id.",
      inputSchema: { appId, ownerId, collection, id: z.string() },
      annotations: { title: "Get document", readOnlyHint: true },
    },
    safe(async (a) => {
      const doc = await withData(ctx, a.appId, (d) =>
        d.getOne(a.collection, a.id, a.ownerId),
      );
      return doc
        ? json(doc)
        : text(`No document with id "${a.id}" in \`${a.collection}\`.`);
    }),
  );

  server.registerTool(
    "collection_insert_many",
    {
      description:
        "Inserts documents (1-1000) into a collection, in order, and keeps going when one fails. Creates the collection first if it does not exist. Returns which ids were inserted and which documents failed and why.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        docs: z
          .array(z.record(z.string(), z.unknown()))
          .min(1)
          .max(1000)
          .describe("Documents; an `id` field is optional"),
      },
      annotations: {
        title: "Insert documents",
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    safe(async (a) => {
      // State lives outside withData so a retry after an expired token resumes where it stopped.
      const res = {
        created: false,
        checked: false,
        inserted: [] as string[],
        failed: [] as {
          index: number;
          id?: string;
          error: string;
          kind?: string;
        }[],
      };
      let next = 0;
      await withData(ctx, a.appId, async (d) => {
        if (!res.checked) {
          if (!(await d.collectionsList(a.ownerId)).includes(a.collection)) {
            await d.collectionsCreate(a.collection, a.ownerId);
            res.created = true;
          }
          res.checked = true;
        }
        for (; next < a.docs.length; next++) {
          const doc = a.docs[next]!;
          try {
            res.inserted.push(
              await d.insertOne(a.collection, doc as Doc, a.ownerId),
            );
          } catch (e) {
            if (e instanceof BazaarToolError && e.kind === "expired") throw e;
            res.failed.push({
              index: next,
              ...(typeof doc.id === "string" ? { id: doc.id } : {}),
              error: userMessage(e),
              ...(e instanceof BazaarToolError ? { kind: e.kind } : {}),
            });
          }
        }
      });
      let summary = `Inserted ${res.inserted.length} of ${a.docs.length}`;
      if (res.failed.length) {
        const kinds = [...new Set(res.failed.map((f) => f.kind))];
        const why =
          kinds.length === 1 && kinds[0] === "already_exists"
            ? "already exist"
            : "see errors";
        summary += `; ${res.failed.length} failed (${why}): ${res.failed.map((f) => f.id ?? `#${f.index}`).join(", ")}`;
      }
      return text(
        `${res.created ? `Created collection \`${a.collection}\`. ` : ""}${summary}.\n` +
          JSON.stringify(
            { inserted: res.inserted, failed: res.failed },
            null,
            2,
          ),
      );
    }),
  );

  server.registerTool(
    "collection_update",
    {
      description:
        "Updates one document by id. The patch is merged into the document: nested objects merge key by key, and arrays are replaced wholesale.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        id: z.string(),
        patch: z.record(z.string(), z.unknown()),
      },
      annotations: {
        title: "Update document",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    safe(async (a) => {
      await withData(ctx, a.appId, (d) =>
        d.updateOne(a.collection, a.id, a.patch, a.ownerId),
      );
      return text(`Updated document "${a.id}" in \`${a.collection}\`.`);
    }),
  );

  server.registerTool(
    "collection_delete",
    {
      description:
        "Deletes documents from a collection, either the listed `ids` or all documents matching `filter` (exactly one of the two). Without confirm: true it only reports how many documents match and changes nothing; ask the user before passing confirm: true.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        ids: z.array(z.string()).min(1).optional(),
        filter,
        confirm: z.boolean().optional(),
      },
      annotations: {
        title: "Delete documents",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      if ((a.ids === undefined) === (a.filter === undefined)) {
        throw new BazaarToolError(
          "bad_request",
          "pass exactly one of `ids` or `filter`",
        );
      }
      let nextId = 0;
      let done = 0;
      const failed: string[] = [];
      const out = await withData(ctx, a.appId, async (d) => {
        if (a.ids) {
          if (!a.confirm)
            return `Would delete ${plural(a.ids.length, "document")} from \`${a.collection}\` by id. Nothing was changed. Call again with confirm: true to delete.`;
          for (; nextId < a.ids.length; nextId++) {
            const id = a.ids[nextId]!;
            try {
              await d.deleteOne(a.collection, id, a.ownerId);
              done++;
            } catch (e) {
              if (e instanceof BazaarToolError && e.kind === "expired") throw e;
              failed.push(`${id} (${userMessage(e)})`);
            }
          }
          return `Deleted ${plural(done, "document")} from \`${a.collection}\`.${failed.length ? ` ${failed.length} failed: ${failed.join("; ")}` : ""}`;
        }
        let count = 0;
        for (let off = 0; ; off += PAGE) {
          const got = (
            await page(d, a.collection, a.filter, off, PAGE, a.ownerId, {
              id: "asc",
            })
          ).length;
          count += got;
          if (got < PAGE) break;
        }
        if (!a.confirm)
          return `Would delete ${plural(count, "document")} from \`${a.collection}\` matching the filter. Nothing was changed. Call again with confirm: true to delete.`;
        await d.deleteAll(a.collection, a.filter, a.ownerId);
        return `Deleted ${plural(count, "document")} from \`${a.collection}\` matching the filter.`;
      });
      return text(out);
    }),
  );

  server.registerTool(
    "collection_drop",
    {
      description:
        "Removes a whole collection: every document in it and every grant and share link on it. Cannot be undone. Without confirm: true it only reports what would be lost (documents, grants, share links) and changes nothing; tell the user that, and ask, before passing confirm: true. To empty a collection but keep its sharing, use collection_delete instead.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        confirm: z.boolean().optional(),
      },
      annotations: {
        title: "Drop collection",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      const out = await withData(ctx, a.appId, async (d) => {
        if (!(await d.collectionsList(a.ownerId)).includes(a.collection)) {
          throw new BazaarToolError(
            "not_found",
            `There is no collection \`${a.collection}\` in this app's data.`,
          );
        }
        let docs = 0;
        for (let off = 0; ; off += PAGE) {
          const got = (
            await page(d, a.collection, undefined, off, PAGE, a.ownerId, {
              id: "asc",
            })
          ).length;
          docs += got;
          if (got < PAGE) break;
        }
        const grants = (
          await d.permissionsList({ collectionName: a.collection }, a.ownerId)
        ).filter((p) => p.collectionName === a.collection).length;
        const links = (await d.linksList(a.ownerId)).filter(
          (l) => l.permission.collectionName === a.collection,
        ).length;
        const what = `${plural(docs, "document")}, ${plural(grants, "grant")} and ${plural(links, "share link")}`;
        if (!a.confirm) {
          return `Would remove collection \`${a.collection}\` with ${what}. Anyone it was shared with loses access. Nothing was changed. Call again with confirm: true to drop it.`;
        }
        await d.collectionsDrop(a.collection, a.ownerId);
        return `Removed collection \`${a.collection}\` (${what}).`;
      });
      return text(out);
    }),
  );

  const files = ctx.files;
  if (!files) return;
  server.registerTool(
    "collection_export",
    {
      description:
        "Writes all documents of a collection (optionally filtered) to a local file as JSON or CSV, and returns only the count and path, never the data. CSV columns are the union of top-level keys, with nested values JSON-encoded. Refuses to replace an existing file unless overwrite: true (ask the user first), and refuses paths inside the directory that keeps the Bazaar login.",
      inputSchema: {
        appId,
        ownerId,
        collection,
        filter,
        format: z.enum(["json", "csv"]),
        path: z
          .string()
          .min(1)
          .describe(
            "Destination file, absolute or starting with ~; parent directories are created",
          ),
        overwrite: z
          .boolean()
          .optional()
          .describe("Replace the file if it already exists (default false)"),
      },
      annotations: {
        title: "Export collection",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      const target = resolvePath(a.path);
      if (insideDir(files.protectedDir, target))
        throw new BazaarToolError(
          "local",
          `Refusing to write ${target}: it is inside the directory that keeps the Bazaar login.`,
        );
      // Fail fast before fetching; the `wx` flag below is what actually guarantees no overwrite.
      if (
        !a.overwrite &&
        (await access(target).then(
          () => true,
          () => false,
        ))
      )
        throw writeError(target, { code: "EEXIST" });
      const docs = await withData(ctx, a.appId, async (d) => {
        const all: Doc[] = [];
        for (let off = 0; ; off += PAGE) {
          const got = await page(
            d,
            a.collection,
            a.filter,
            off,
            PAGE,
            a.ownerId,
            { id: "asc" },
          );
          all.push(...got);
          if (got.length < PAGE) return all;
        }
      });
      try {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(
          target,
          a.format === "json" ? JSON.stringify(docs, null, 2) : toCsv(docs),
          { encoding: "utf8", flag: a.overwrite ? "w" : "wx" },
        );
      } catch (e) {
        throw writeError(target, e);
      }
      return text(
        `Exported ${plural(docs.length, "document")} from \`${a.collection}\` to ${target} as ${a.format}.`,
      );
    }),
  );
};
