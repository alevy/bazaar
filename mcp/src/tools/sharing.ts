import { z } from "zod";
import { BazaarToolError } from "../errors.ts";
import {
  describeGrant,
  describeLink,
  json,
  safe,
  text,
  withData,
  type ToolModule,
} from "./format.ts";

const appId = z.string().describe("The app id from apps_list");
const types = z.array(z.enum(["read", "insert", "update", "delete"])).min(1);
const filter = z
  .record(z.string(), z.unknown())
  .optional()
  .describe('Restrict to matching documents, e.g. {"status":"open"}');

export const register: ToolModule = (server, ctx) => {
  server.registerTool(
    "permissions_list",
    {
      description:
        "Lists who has been granted access to the app's collections. Each entry starts with a plain-language sentence. Bazaar's built-in permissions on reserved collections (names starting with _) are hidden unless includeSystem is true or a specific collection is given.",
      inputSchema: {
        appId,
        collection: z
          .string()
          .min(1)
          .optional()
          .describe("Only this collection"),
        includeSystem: z
          .boolean()
          .default(false)
          .describe(
            "Also show permissions on reserved collections whose names start with _ (default false)",
          ),
      },
      annotations: { title: "List permissions", readOnlyHint: true },
    },
    safe(async (a) => {
      const all = await withData(ctx, a.appId, (d) =>
        d.permissionsList({ collectionName: a.collection }),
      );
      const perms =
        a.collection || a.includeSystem
          ? all
          : all.filter((p) => !p.collectionName?.startsWith("_"));
      const myId = perms.some((p) => p.granteeType === "team")
        ? (await (await ctx.auth.dashboard()).me()).id
        : undefined;
      return json(
        perms.map((p) => ({
          summary: describeGrant({
            ...p,
            isOwnTeam:
              p.granteeType === "team" && !!p.granteeId && p.granteeId === myId,
            collectionName: p.collectionName ?? "(all collections)",
          }),
          permissionId: p.id,
        })),
      );
    }),
  );

  server.registerTool(
    "permissions_grant",
    {
      description:
        "Grants a user, team, org, group, admins or anyone access to a collection. granteeId is required except for `any` and `admins`. If notifyMessage is set, Bazaar sends the grantee a notification (likely an email) containing that message; check the wording with the user first.",
      inputSchema: {
        appId,
        collection: z.string().min(1),
        granteeType: z.enum(["user", "team", "org", "group", "any", "admins"]),
        granteeId: z.string().optional(),
        granteeLabel: z
          .string()
          .optional()
          .describe("Name to show in the summary; defaults to the id"),
        types,
        filter,
        notifyMessage: z
          .string()
          .optional()
          .describe(
            "If set, Bazaar sends the grantee a notification (likely an email) with this message",
          ),
      },
      annotations: {
        title: "Grant permission",
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    safe(async (a) => {
      if (!["any", "admins"].includes(a.granteeType) && !a.granteeId) {
        throw new BazaarToolError(
          "bad_request",
          `granteeId is required for granteeType ${a.granteeType}`,
        );
      }
      const p = await withData(ctx, a.appId, (d) =>
        d.permissionsCreate(
          {
            collectionName: a.collection,
            granteeType: a.granteeType,
            granteeId: a.granteeId,
            types: a.types,
            filter: a.filter,
          },
          a.notifyMessage !== undefined
            ? { message: a.notifyMessage }
            : undefined,
        ),
      );
      const summary = describeGrant({
        collectionName: a.collection,
        granteeType: a.granteeType,
        granteeId: a.granteeId,
        granteeLabel: a.granteeLabel,
        types: a.types,
        filter: a.filter,
      });
      return text(`${summary}\nPermission id: ${p.id}`);
    }),
  );

  server.registerTool(
    "permissions_revoke",
    {
      description:
        "Revokes a permission by id. Without confirm: true it only describes what would be revoked and changes nothing; ask the user before passing confirm: true.",
      inputSchema: {
        appId,
        permissionId: z.string(),
        confirm: z.boolean().optional(),
      },
      annotations: {
        title: "Revoke permission",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      const out = await withData(ctx, a.appId, async (d) => {
        const p = (await d.permissionsList()).find(
          (x) => x.id === a.permissionId,
        );
        if (!p)
          throw new BazaarToolError(
            "not_found",
            `no permission with id ${a.permissionId}`,
          );
        const summary = describeGrant({
          ...p,
          collectionName: p.collectionName ?? "(all collections)",
        });
        if (!a.confirm)
          return `Would revoke: ${summary}\nNothing was changed. Call again with confirm: true to revoke.`;
        await d.permissionsDelete(a.permissionId);
        return `Revoked: ${summary}`;
      });
      return text(out);
    }),
  );

  server.registerTool(
    "links_list",
    {
      description: "Lists the app's share links with what each allows.",
      inputSchema: { appId },
      annotations: { title: "List links", readOnlyHint: true },
    },
    safe(async (a) => {
      const links = await withData(ctx, a.appId, (d) => d.linksList());
      return json(
        links.map((l) => ({
          summary: describeLink({
            ...l.permission,
            collectionName: l.permission.collectionName ?? "(all collections)",
            limit: l.limit,
          }),
          url: l.url,
          linkId: l.id,
          ...(l.description ? { description: l.description } : {}),
        })),
      );
    }),
  );

  server.registerTool(
    "links_create",
    {
      description:
        "Creates a share link that lets whoever opens it (up to `limit` people, default 1) access a collection. Returns the URL.",
      inputSchema: {
        appId,
        collection: z.string().min(1),
        types,
        filter,
        description: z
          .string()
          .max(30)
          .optional()
          .describe("A short label for the link (30 characters at most)"),
        limit: z
          .number()
          .int()
          .min(1)
          .default(1)
          .describe("How many people may use the link"),
      },
      annotations: {
        title: "Create link",
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    safe(async (a) => {
      const l = await withData(ctx, a.appId, (d) =>
        d.linksCreate(
          { collectionName: a.collection, types: a.types, filter: a.filter },
          a.description,
          a.limit,
        ),
      );
      const summary = describeLink({
        collectionName: a.collection,
        types: a.types,
        filter: a.filter,
        limit: a.limit,
      });
      return text(`${summary}\nURL: ${l.url}\nLink id: ${l.id}`);
    }),
  );

  server.registerTool(
    "links_delete",
    {
      description:
        "Deletes a share link by id. Without confirm: true it only describes what would be deleted and changes nothing; ask the user before passing confirm: true.",
      inputSchema: {
        appId,
        linkId: z.string(),
        confirm: z.boolean().optional(),
      },
      annotations: {
        title: "Delete link",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      const out = await withData(ctx, a.appId, async (d) => {
        const l = (await d.linksList()).find((x) => x.id === a.linkId);
        if (!l)
          throw new BazaarToolError("not_found", `no link with id ${a.linkId}`);
        const summary = describeLink({
          ...l.permission,
          collectionName: l.permission.collectionName ?? "(all collections)",
          limit: l.limit,
        });
        if (!a.confirm)
          return `Would delete the link ${l.url}. ${summary}\nNothing was changed. Call again with confirm: true to delete.`;
        await d.linksDelete(a.linkId);
        return `Deleted the link ${l.url}. ${summary}`;
      });
      return text(out);
    }),
  );

  server.registerTool(
    "granted_list",
    {
      description: "Lists what other people have shared with you in this app.",
      inputSchema: { appId },
      annotations: { title: "List shared with me", readOnlyHint: true },
    },
    safe(async (a) =>
      json(await withData(ctx, a.appId, (d) => d.grantedList())),
    ),
  );
};
