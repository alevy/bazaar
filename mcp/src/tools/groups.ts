import { z } from "zod";
import { BazaarToolError } from "../errors.ts";
import { json, safe, text, withData, type ToolModule } from "./format.ts";

const appId = z
  .string()
  .describe("The app id from apps_list (groups are per app)");
const groupId = z.string();
const userId = z.string();

export const register: ToolModule = (server, ctx) => {
  server.registerTool(
    "groups_list",
    {
      description: "Lists the app's groups and their members.",
      inputSchema: { appId },
      annotations: { title: "List groups", readOnlyHint: true },
    },
    safe(async (a) =>
      json(await withData(ctx, a.appId, (d) => d.groupsList())),
    ),
  );

  server.registerTool(
    "groups_create",
    {
      description:
        "Creates a group with at least one initial member (Bazaar rejects empty groups; name 30 characters at most). Use the group in permissions_grant with granteeType `group`.",
      inputSchema: {
        appId,
        name: z.string().min(1).max(30),
        members: z
          .array(userId)
          .min(1)
          .describe("Initial member user ids (at least one)"),
      },
      annotations: {
        title: "Create group",
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    safe(async (a) => {
      const g = await withData(ctx, a.appId, (d) =>
        d.groupsCreate(a.name, a.members),
      );
      return text(
        `Created group "${a.name}" with ${g.members?.length ?? 0} member(s).\nGroup id: ${g.id}`,
      );
    }),
  );

  server.registerTool(
    "groups_add_member",
    {
      description: "Adds a user to a group.",
      inputSchema: { appId, groupId, userId },
      annotations: {
        title: "Add group member",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    safe(async (a) => {
      await withData(ctx, a.appId, (d) =>
        d.groupsAddMember(a.groupId, a.userId),
      );
      return text(`Added user ${a.userId} to group ${a.groupId}.`);
    }),
  );

  server.registerTool(
    "groups_remove_member",
    {
      description:
        "Removes a user from a group. Without confirm: true it only describes what would happen and changes nothing; ask the user before passing confirm: true.",
      inputSchema: { appId, groupId, userId, confirm: z.boolean().optional() },
      annotations: {
        title: "Remove group member",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async (a) => {
      if (!a.confirm) {
        const g = (await withData(ctx, a.appId, (d) => d.groupsList())).find(
          (x) => x.id === a.groupId,
        );
        if (!g)
          throw new BazaarToolError(
            "not_found",
            `no group with id ${a.groupId}`,
          );
        return text(
          `Would remove user ${a.userId} from group "${g.label ?? g.id}". Nothing was changed. Call again with confirm: true to remove.`,
        );
      }
      await withData(ctx, a.appId, (d) =>
        d.groupsRemoveMember(a.groupId, a.userId),
      );
      return text(`Removed user ${a.userId} from group ${a.groupId}.`);
    }),
  );
};
