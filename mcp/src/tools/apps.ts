import { z } from "zod";
import type { App } from "../bazaar-client/types.ts";
import { json, ownedApp, safe, text, type ToolModule } from "./format.ts";

const view = (a: App) => ({
  id: a.id,
  name: a.name,
  url: a.url,
  redirectUris: a.redirectUris,
  owner: { id: a.ownerId, type: a.ownerType },
});
const uris = (a: App) =>
  a.redirectUris.length ? a.redirectUris.join(", ") : "(none)";

export const register: ToolModule = (server, ctx) => {
  const { auth } = ctx;
  server.registerTool(
    "apps_list",
    {
      description:
        "Lists the Bazaar apps the user owns or administers, with their ids, URLs and redirect URIs. Use it to find an app id.",
      inputSchema: {},
      annotations: { title: "List apps", readOnlyHint: true },
    },
    safe(async () =>
      json((await (await auth.dashboard()).listApps()).map(view)),
    ),
  );

  server.registerTool(
    "apps_get",
    {
      description:
        "Shows one of the user's Bazaar apps: its name, URL and redirect URIs.",
      inputSchema: { appId: z.string().describe("The app id from apps_list") },
      annotations: { title: "Get app", readOnlyHint: true },
    },
    safe(async ({ appId }) => json(view(await ownedApp(ctx, appId)))),
  );

  server.registerTool(
    "apps_create",
    {
      description:
        "Creates a new Bazaar app. If redirectUris is omitted it is set to the app's URL; the result states the redirect URIs that were registered.",
      inputSchema: {
        name: z.string().min(1),
        url: z.string().url().describe("The app's home URL"),
        redirectUris: z
          .array(z.string())
          .optional()
          .describe("Defaults to [url]"),
        orgId: z
          .string()
          .optional()
          .describe(
            "Create the app under this organization instead of the user",
          ),
      },
      annotations: {
        title: "Create app",
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    safe(async ({ name, url, redirectUris, orgId }) => {
      const app = await (
        await auth.dashboard()
      ).createApp({ name, url, redirectUris: redirectUris ?? [url], orgId });
      return text(
        `Created app "${app.name}" (${app.id}). Redirect URIs: ${uris(app)}\n${JSON.stringify(view(app), null, 2)}`,
      );
    }),
  );

  server.registerTool(
    "apps_update",
    {
      description:
        "Changes a Bazaar app's name or URL, or adds or removes redirect URIs. Redirect URIs are only changed when you pass addRedirectUris or removeRedirectUris, and the result lists the final set. Removing a redirect URI can break sign-in for the app, so confirm removals with the user.",
      inputSchema: {
        appId: z.string(),
        name: z.string().min(1).optional(),
        url: z.string().url().optional(),
        addRedirectUris: z.array(z.string()).optional(),
        removeRedirectUris: z.array(z.string()).optional(),
      },
      annotations: {
        title: "Update app",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    safe(async ({ appId, name, url, addRedirectUris, removeRedirectUris }) => {
      const cur = await ownedApp(ctx, appId);
      const patch: { name?: string; url?: string; redirectUris?: string[] } =
        {};
      if (name !== undefined) patch.name = name;
      if (url !== undefined) patch.url = url;
      if (addRedirectUris?.length || removeRedirectUris?.length) {
        const remove = new Set(removeRedirectUris ?? []);
        patch.redirectUris = [
          ...new Set([...cur.redirectUris, ...(addRedirectUris ?? [])]),
        ].filter((u) => !remove.has(u));
      }
      if (!Object.keys(patch).length) {
        return text(
          `Nothing to change: pass name, url, addRedirectUris or removeRedirectUris. App "${cur.name}" (${cur.id}) redirect URIs: ${uris(cur)}`,
        );
      }
      const app = await (await auth.dashboard()).updateApp(appId, patch);
      return text(
        `Updated app "${app.name}" (${app.id}). Redirect URIs are now: ${uris(app)}\n${JSON.stringify(view(app), null, 2)}`,
      );
    }),
  );

  server.registerTool(
    "apps_delete",
    {
      description:
        "Permanently deletes a Bazaar app. Without confirm: true it only describes what would be deleted; ask the user before passing confirm: true.",
      inputSchema: { appId: z.string(), confirm: z.boolean().optional() },
      annotations: {
        title: "Delete app",
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    safe(async ({ appId, confirm }) => {
      const app = await ownedApp(ctx, appId);
      if (!confirm) {
        return text(
          `Would delete app "${app.name}" (${app.id}) and its data. Nothing was changed. Call again with confirm: true to delete it.`,
        );
      }
      await (await auth.dashboard()).deleteApp(appId);
      return text(`Deleted app "${app.name}" (${app.id}).`);
    }),
  );
};
