import { createHash } from "node:crypto";
import Joi from "joi";
import type { Request, Response, ServerConfig } from "../types/index.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { BlobStore } from "../blob/types.ts";
import type { App, AppListing } from "../types/db-records.ts";
import type { Result } from "../types/result.ts";
import { ok } from "../types/result.ts";
import { limits } from "../limits/hooks.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import { getOwner, managesApp } from "./apps.ts";

export const MAX_ICON_BYTES = 256 * 1024;

const listingSchema = Joi.object<{ listed: boolean; tagline?: string }>({
  listed: Joi.boolean().required(),
  tagline: Joi.string().trim().max(80).allow(""),
});

/** Image types an icon may have, by their first bytes. No SVG: it can run scripts */
const iconTypes: [string, (data: Buffer) => boolean][] = [
  [
    "image/png",
    (d) =>
      d
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ],
  ["image/jpeg", (d) => d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff],
  [
    "image/webp",
    (d) =>
      d.subarray(0, 4).toString("latin1") === "RIFF" &&
      d.subarray(8, 12).toString("latin1") === "WEBP",
  ],
];

function iconType(data: Buffer): string | undefined {
  return iconTypes.find(([, matches]) => matches(data))?.[0];
}

export const iconPath = (appId: string) => `/api/v1/listings/${appId}/`;

/** Where icons are stored */
export const iconStore = (config: ServerConfig): BlobStore =>
  config.publicBlobStore ?? config.blobStore;

/** Blob key of an icon stored on this server (`publicUrl`), from its URL */
export function iconKey(
  publicUrl: string | undefined,
  appId: string,
  url: string | undefined,
): string | undefined {
  const prefix = `${publicUrl ?? ""}${iconPath(appId)}`;
  if (url == null || !url.startsWith(prefix)) return undefined;
  return `icons/${appId}/${url.slice(prefix.length)}`;
}

/** Whether the app's owner may list apps */
async function ownerPays(
  stores: BazaarStores,
  app: App,
): Promise<Result<boolean, { message: string }>> {
  const owner = await getOwner(stores, app.ownerId, app.ownerType ?? "user");
  if (!owner.success) return owner;
  return ok(owner.value != null && limits().mayList(owner.value));
}

/** The app, when it exists and the caller manages it. Otherwise sends 404/400 */
async function managedApp(
  stores: BazaarStores,
  appId: string,
  userId: string,
  res: Response,
): Promise<App | null> {
  const app = sendResultOr404(
    res,
    await stores.apps.getById(appId),
    "App does not exist",
  );
  if (app === null) return null;
  if (app.deletedAt) {
    res.status(404).send({ message: "App does not exist" });
    return null;
  }
  if (!(await managesApp(stores, app, userId))) {
    res.status(400).send({ message: "You do not own this app" });
    return null;
  }
  return app;
}

/** Save the app with this listing and send it */
async function saveListing(
  stores: BazaarStores,
  app: App,
  listing: AppListing,
  res: Response,
): Promise<boolean> {
  const updatedApp = { ...app, listing };
  if (sendResult(res, await stores.apps.update(updatedApp)) === null) {
    return false;
  }
  res.send(updatedApp);
  return true;
}

/**
 * Show the app on its owner's profile, or not, and set its tagline
 * Request param is appId
 * Request body is {listed, tagline?}
 */
export const updateListing = createRestHandler(
  { schema: listingSchema },
  async ({ value, userId, stores, req, res }) => {
    const app = await managedApp(stores, req.params.appId!, userId, res);
    if (app === null) return;
    if (value.listed) {
      const pays = sendResult(res, await ownerPays(stores, app));
      if (pays === null) return;
      if (!pays) {
        res.status(400).send({ message: limits().refusals.listing });
        return;
      }
    }
    await saveListing(
      stores,
      app,
      {
        ...app.listing,
        listed: value.listed,
        tagline: value.tagline === "" ? undefined : value.tagline,
      },
      res,
    );
  },
);

/**
 * Set the app's icon: PNG, JPEG or WebP, at most 256 KB, as `icon` of a
 * multipart body. Stored on this server, and served from it
 * Request param is appId
 */
export const putListingIcon = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const app = await managedApp(stores, req.params.appId!, userId, res);
    if (app === null) return;
    const pays = sendResult(res, await ownerPays(stores, app));
    if (pays === null) return;
    if (!pays) {
      res.status(400).send({ message: limits().refusals.listing });
      return;
    }
    const file = (req as unknown as { file?: Express.Multer.File }).file;
    if (file == null) {
      res.status(400).send({ message: "No icon provided" });
      return;
    }
    const type = iconType(file.buffer);
    if (type == null) {
      res.status(400).send({ message: "The icon must be a PNG, JPEG or WebP" });
      return;
    }

    const sha = createHash("sha256").update(file.buffer).digest("hex");
    await iconStore(config).put(`icons/${app.id}/${sha}`, file.buffer, type);
    const iconUrl = `${config.publicUrl?.() ?? ""}${iconPath(app.id)}${sha}`;
    const old = app.listing?.iconUrl;
    const saved = await saveListing(
      stores,
      app,
      { listed: false, ...app.listing, iconUrl },
      res,
    );
    // An icon another server stored stays there
    const oldKey = iconKey(config.publicUrl?.(), app.id, old);
    if (saved && old !== iconUrl && oldKey != null) {
      await iconStore(config).delete(oldKey);
    }
  },
);

/**
 * Remove the app's icon
 * Request param is appId
 */
export const deleteListingIcon = createRestHandler(
  {},
  async ({ userId, stores, config, req, res }) => {
    const app = await managedApp(stores, req.params.appId!, userId, res);
    if (app === null) return;
    const old = app.listing?.iconUrl;
    const listing: AppListing = { listed: false, ...app.listing };
    delete listing.iconUrl;
    const saved = await saveListing(stores, app, listing, res);
    const oldKey = iconKey(config.publicUrl?.(), app.id, old);
    if (saved && oldKey != null) await iconStore(config).delete(oldKey);
  },
);

const appIdPattern = /^[A-Za-z0-9_-]+$/;
const shaPattern = /^[0-9a-f]{64}$/;

/**
 * Serve an app's icon, to anyone
 * Request params are appId and sha
 */
export const getListingIcon = function (config: ServerConfig) {
  return async (req: Request, res: Response) => {
    const { appId, sha } = req.params;
    if (!appIdPattern.test(appId ?? "") || !shaPattern.test(sha ?? "")) {
      res.status(404).json({ message: "Icon not found" });
      return;
    }
    const blob = await iconStore(config).get(`icons/${appId}/${sha}`);
    if (blob == null) {
      res.status(404).json({ message: "Icon not found" });
      return;
    }
    res.set({
      "Content-Type": blob.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    });
    res.send(blob.data);
  };
};
