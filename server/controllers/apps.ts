import Joi from "joi";
import {
  createRestHandler,
  sendNullable,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { App, Organization, UserRecord } from "../types/db-records.ts";
import type { AppTransferTarget } from "../types/api-responses.ts";
import type { Result } from "../types/result.ts";
import { ok } from "../types/result.ts";
import { appAdmins, ensureAppTeam } from "../utils/app-team.ts";
import { limits } from "../limits/hooks.ts";
import { reaches } from "../tools/index.ts";

/**
 * The dashboard navigates to these, so `javascript:` would run in its origin.
 * The pattern refuses `https:foo`, which a browser reads relative to the page.
 */
const httpUrl = Joi.string()
  .uri({ scheme: ["http", "https"] })
  .pattern(/^https?:\/\/[^/?#]/);

const appSchema = Joi.object({
  name: Joi.string().required(),
  url: httpUrl.required(),
  redirectUris: Joi.array().items(httpUrl),
  feePercent: Joi.number().integer().min(0),
});

const createAppSchema = appSchema.keys({
  /** Create the app for this org instead of the user (org admins only) */
  orgId: Joi.string(),
});

const transferAppSchema = Joi.object({
  /** Move the app to this org (its admins only). Omitted: to yourself */
  orgId: Joi.string(),
});

/** The app's user, or an admin of its org */
export async function managesApp(
  stores: BazaarStores,
  app: App,
  userId: string,
): Promise<boolean> {
  const adminsResult = await appAdmins(stores, app);
  return adminsResult.success && adminsResult.value.includes(userId);
}

/** The fee is money: set in the dashboard only */
export const toolFeeMessage = "Tool tokens can't set feePercent";

function feeTooHigh(
  feePercent: number | undefined,
  maxAppFeePercent: number,
): string | undefined {
  if (feePercent == null || feePercent <= maxAppFeePercent) return undefined;
  return `feePercent must be at most ${maxAppFeePercent}`;
}

/**
 * List all apps for user
 */
export const listApps = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const orgs = sendResult(res, await stores.orgs.adminOf(userId));
    if (orgs === null) return;
    const apps = sendResult(
      res,
      await stores.apps.getAll({
        filter: {
          $or: [
            { ownerId: userId },
            ...orgs.map((o) => ({ ownerId: o.id, ownerType: "org" })),
          ],
        },
      }),
    );
    if (apps === null) return;
    // A tool sees only the apps its grant reaches
    const grant = req.toolGrant;
    res.send(grant ? apps.filter((a) => reaches(grant.apps, a.id)) : apps);
  },
);

/**
 * Create new app for user
 * Request body is {name, url, redirectUris, feePercent?}
 */
export const createApp = createRestHandler(
  { schema: createAppSchema },
  async ({ value, userId, stores, req, res }) => {
    if (value.orgId != null) {
      const org = sendResultOr404(
        res,
        await stores.orgs.getById(value.orgId),
        "Org does not exist",
      );
      if (org === null) return;
      if (!org.admins.includes(userId)) {
        res.status(400).send({ message: "Only org admins can create apps" });
        return;
      }
    }
    if (req.tokenId != null && value.feePercent != null) {
      res.status(403).send({ message: toolFeeMessage });
      return;
    }
    const feeError = feeTooHigh(value.feePercent, limits().maxAppFeePercent);
    if (feeError != null) {
      res.status(400).send({ message: feeError });
      return;
    }
    const app = {
      ownerId: value.orgId ?? userId,
      ownerType: value.orgId != null ? ("org" as const) : ("user" as const),
      name: value.name,
      url: value.url,
      redirectUris: value.redirectUris,
      feePercent: value.feePercent ?? 0,
    };
    const appId = sendResult(res, await stores.apps.insert(app));
    if (appId === null) return;
    if (
      sendResult(res, await ensureAppTeam(stores, { id: appId, ...app })) ===
      null
    )
      return;
    // A tool reaches the app it made, even when its grant lists apps
    const grant = req.toolGrant;
    if (grant?.apps != null && !reaches(grant.apps, appId)) {
      const apps =
        "only" in grant.apps
          ? { only: [...grant.apps.only, appId] }
          : { except: grant.apps.except.filter((id) => id !== appId) };
      const joined = await stores.toolGrants.update({
        id: grant.id,
        userId: grant.userId,
        apps,
      });
      if (sendResult(res, joined) === null) return;
    }

    res.status(201).send({ id: appId, ...app });
  },
);

/**
 * Get an app with a specific ID (make sure it belongs to user)
 * Request param is appId
 */
export const getApp = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const app = sendResultOr404(
      res,
      await stores.apps.getById(req.params.appId!),
      "App does not exist",
    );
    if (app === null) return;
    if (app.deletedAt) {
      res.status(404).send({ message: "App does not exist" });
      return;
    }

    if (!(await managesApp(stores, app, userId))) {
      // Public app profile
      res.status(200).send({ id: app.id, name: app.name, url: app.url });
      return;
    }

    res.send(app);
  },
);

/**
 * Update an app
 * Request param is appId
 * Request body is {redirectUris, url, name, feePercent?}
 */
export const updateApp = createRestHandler(
  { schema: appSchema },
  async ({ value, userId, stores, req, res }) => {
    const app = sendResultOr404(
      res,
      await stores.apps.getById(req.params.appId!),
      "App does not exist",
    );
    if (app === null) return;
    if (app.deletedAt) {
      res.status(404).send({ message: "App does not exist" });
      return;
    }

    if (!(await managesApp(stores, app, userId))) {
      res.status(400).send({ message: "You do not own this app" });
      return;
    }
    if (req.tokenId != null && value.feePercent != null) {
      res.status(403).send({ message: toolFeeMessage });
      return;
    }
    const feeError = feeTooHigh(value.feePercent, limits().maxAppFeePercent);
    if (feeError != null) {
      res.status(400).send({ message: feeError });
      return;
    }

    const updatedApp = {
      ...app,
      name: value.name,
      url: value.url,
      redirectUris: value.redirectUris,
      feePercent: value.feePercent ?? app.feePercent ?? 0,
    };
    if (sendResult(res, await stores.apps.update(updatedApp)) === null) return;
    if (sendResult(res, await ensureAppTeam(stores, updatedApp)) === null)
      return;

    res.send(updatedApp);
  },
);

/**
 * Delete app (soft delete)
 * Request param is appId
 */
export const deleteApp = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const app = sendResultOr404(
      res,
      await stores.apps.getById(req.params.appId!),
      "App does not exist",
    );
    if (app === null) return;
    if (app.deletedAt) {
      res.status(404).send({ message: "App does not exist" });
      return;
    }

    if (!(await managesApp(stores, app, userId))) {
      res.status(400).send({ message: "You do not own this app" });
      return;
    }

    const updatedApp = {
      ...app,
      deletedAt: new Date(),
      originalOwner: app.ownerId,
      ownerId: "bazaar",
    };
    if (sendResult(res, await stores.apps.update(updatedApp)) === null) return;
    // The app DB stays readable for buyers; nobody manages it anymore
    if (sendResult(res, await ensureAppTeam(stores, updatedApp)) === null)
      return;

    res.status(200).send({ id: req.params.appId });
  },
);

type Owner = UserRecord | Organization;

/** The app's owner record: its user, or its org */
export async function getOwner(
  stores: BazaarStores,
  ownerId: string,
  ownerType: "user" | "org",
): Promise<Result<Owner | null, { message: string }>> {
  return ownerType === "org"
    ? stores.orgs.getById(ownerId)
    : stores.users.account(ownerId);
}

/** Storage the app's own DB uses, as of the last space check */
async function appDbUsage(
  stores: BazaarStores,
  appId: string,
): Promise<Result<{ db: number; blob: number }, { message: string }>> {
  const teamResult = await stores.teams.getById(appId);
  if (!teamResult.success) return teamResult;
  const team = teamResult.value;
  return ok({
    db: (team?.dbStorageUsedBytes as number | undefined) ?? 0,
    blob: (team?.blobStorageUsedBytes as number | undefined) ?? 0,
  });
}

/** Why the app can't move to `target`, or undefined when it can */
async function transferRefusal(
  stores: BazaarStores,
  app: App,
  current: Owner | null,
  usage: { db: number; blob: number },
  userId: string,
  target: Owner,
  targetType: "user" | "org",
): Promise<string | undefined> {
  if (app.ownerId === target.id && (app.ownerType ?? "user") === targetType) {
    return "The app already belongs there";
  }
  if (
    targetType === "org" &&
    !((target as Organization).admins ?? []).includes(userId)
  ) {
    return "Only org admins can move apps there";
  }
  return limits().transferRefusal(
    stores,
    app,
    current,
    target,
    targetType,
    usage,
  );
}

/** Load the app for a transfer, sending 404/400 unless the caller manages it */
async function appToTransfer(
  stores: BazaarStores,
  appId: string,
  userId: string,
  res: Parameters<typeof sendResult>[0],
) {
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
  const current = await getOwner(stores, app.ownerId, app.ownerType ?? "user");
  if (!current.success) {
    sendResult(res, current);
    return null;
  }
  const usage = sendResult(res, await appDbUsage(stores, app.id));
  if (usage === null) return null;
  return { app, current: current.value, usage };
}

/**
 * Where the caller can move an app: themselves and orgs they administer,
 * each with the reason it can't move there, if any
 * Request param is appId
 */
export const listAppTransferTargets = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const loaded = await appToTransfer(stores, req.params.appId!, userId, res);
    if (loaded === null) return;
    const { app, current, usage } = loaded;

    const me = sendNullable(res, await stores.users.account(userId));
    if (me === undefined) return;
    const orgs = sendResult(res, await stores.orgs.adminOf(userId));
    if (orgs === null) return;

    const candidates: [Owner, "user" | "org"][] = [
      ...(me != null ? [[me, "user"] as [Owner, "user"]] : []),
      ...orgs.map((o) => [o, "org"] as [Owner, "org"]),
    ];
    const targets: AppTransferTarget[] = [];
    for (const [owner, ownerType] of candidates) {
      if (app.ownerId === owner.id) continue;
      targets.push({
        ownerId: owner.id,
        ownerType,
        name: ownerType === "user" ? "You" : (owner.name ?? owner.id),
        refusal: await transferRefusal(
          stores,
          app,
          current,
          usage,
          userId,
          owner,
          ownerType,
        ),
      });
    }
    res.send(targets);
  },
);

/**
 * Move an app between the caller and orgs they administer
 * Request param is appId
 * Request body is {orgId?}
 */
export const transferApp = createRestHandler(
  { schema: transferAppSchema },
  async ({ value, userId, stores, req, res }) => {
    const loaded = await appToTransfer(stores, req.params.appId!, userId, res);
    if (loaded === null) return;
    const { app, current, usage } = loaded;

    const ownerId = value.orgId ?? userId;
    const ownerType: "user" | "org" = value.orgId != null ? "org" : "user";
    const target = sendResultOr404(
      res,
      await getOwner(stores, ownerId, ownerType),
      "Org does not exist",
    );
    if (target === null) return;
    const refusal = await transferRefusal(
      stores,
      app,
      current,
      usage,
      userId,
      target,
      ownerType,
    );
    if (refusal != null) {
      res.status(400).send({ message: refusal });
      return;
    }

    const updatedApp = { ...app, ownerId, ownerType };
    if (sendResult(res, await stores.apps.update(updatedApp)) === null) return;
    if (sendResult(res, await ensureAppTeam(stores, updatedApp)) === null)
      return;

    // Move the app DB's usage between pools now, not at the next space check
    const moveUsage = (
      owner: Owner | null,
      type: "user" | "org",
      sign: 1 | -1,
    ) =>
      owner == null
        ? Promise.resolve(ok(undefined))
        : (type === "org" ? stores.orgs : stores.users).update({
            id: owner.id,
            appDbStorageUsedBytes: Math.max(
              0,
              (owner.appDbStorageUsedBytes ?? 0) + sign * usage.db,
            ),
            appBlobStorageUsedBytes: Math.max(
              0,
              (owner.appBlobStorageUsedBytes ?? 0) + sign * usage.blob,
            ),
          });
    if (
      sendResult(res, await moveUsage(current, app.ownerType ?? "user", -1)) ===
        null ||
      sendResult(res, await moveUsage(target, ownerType, 1)) === null
    )
      return;

    res.send(updatedApp);
  },
);
