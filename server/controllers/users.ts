import type { OtherUser } from "../types/index.ts";
import type {
  ApiUsageContext,
  ApiUsageSummary,
} from "../types/api-responses.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import Joi from "joi";
import { limits } from "../limits/hooks.ts";
import { apiCallLimit, monthTotals, usageMonth } from "../utils/api-usage.ts";
import { downloadLimit } from "../utils/bytes-served.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import { isProfileComplete } from "../utils/profile.ts";
import { ownUser, publicUser, userFor } from "../utils/shown.ts";
import { appStoragePool } from "../db/lifecycle/quota.ts";
import { closeRevoked } from "../utils/revoked.ts";

const updateMyselfSchema = Joi.object({
  name: Joi.string().required(),
});

const findUserSchema = Joi.object({
  query: Joi.string().min(1).required(),
});

const apiUsageQuerySchema = Joi.object({
  month: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/),
});

/**
 * Get your own user info
 */
export const getMyself = createRestHandler(
  {},
  async ({ userId, stores, config, res }) => {
    const user = sendResultOr404(
      res,
      await stores.users.account(userId),
      "User not found",
    );
    if (user === null) return;

    // Before the first hourly space check
    user.dbStorageUsedBytes ??= 0;
    user.blobStorageUsedBytes ??= 0;

    // What the limits allow: null for none. App storage pool: for the DBs of the user's apps
    const finite = (n: number) => (Number.isFinite(n) ? n : null);
    const pool = await appStoragePool(stores, user);
    res.send({
      ...ownUser(user, config.extensions?.shown),
      dbStorageLimitBytes: finite(limits().storageLimit(user, "db", false)),
      blobStorageLimitBytes: finite(limits().storageLimit(user, "blob", false)),
      appDbStorageUsedBytes: user.appDbStorageUsedBytes ?? 0,
      appDbStorageLimitBytes: finite(pool.db),
      appBlobStorageUsedBytes: user.appBlobStorageUsedBytes ?? 0,
      appBlobStorageLimitBytes: finite(pool.blob),
    });
  },
);

/**
 * Your API calls and downloaded bytes in a month (default this one), per app
 * and app DB, against your allowance and download limit, plus every month's
 * totals since your first call
 */
export const getApiUsage = createRestHandler<{ month?: string }>(
  { schema: apiUsageQuerySchema, validateFrom: "query" },
  async ({ value, userId, stores, config, res }) => {
    const user = sendResultOr404(
      res,
      await stores.users.account(userId),
      "User not found",
    );
    if (user === null) return;

    const month = value.month ?? usageMonth();
    const allRows = sendResult(res, await stores.apiUsage.of(userId));
    if (allRows === null) return;
    const rows = allRows.filter((row) => row.month === month);

    const limit = sendResult(res, await apiCallLimit(stores, user));
    if (limit === null) return;

    const allServed = sendResult(res, await stores.bytesServed.of(userId));
    if (allServed === null) return;
    const served = allServed.filter((row) => row.month === month);

    const appNames = new Map<string, string>();
    const contexts = new Map<string, ApiUsageContext>();
    // Every download is a call too, but its call may be counted elsewhere
    const keys = [
      ...rows.map((row) => ({ ...row, ownerId: row.ownerId ?? null })),
      ...served,
    ];
    for (const { appId, ownerId } of keys) {
      const key = `${appId}_${ownerId ?? ""}`;
      if (contexts.has(key)) continue;
      if (!appNames.has(appId)) {
        const app = await stores.apps.getById(appId);
        appNames.set(
          appId,
          (app.success ? app.value?.name : undefined) ?? appId,
        );
      }
      contexts.set(key, {
        appId,
        appName: appNames.get(appId)!,
        ownerId,
        count: 0,
        downloadBytes: 0,
        ...(await describeOwner(stores, userId, ownerId)),
      });
    }
    for (const row of rows) {
      contexts.get(`${row.appId}_${row.ownerId ?? ""}`)!.count += row.count;
    }
    for (const row of served) {
      contexts.get(`${row.appId}_${row.ownerId}`)!.downloadBytes += row.bytes;
    }
    const sorted = [...contexts.values()].sort(
      (a, b) => b.count - a.count || b.downloadBytes - a.downloadBytes,
    );

    const downloadsByMonth = new Map<string, number>();
    for (const row of allServed) {
      downloadsByMonth.set(
        row.month,
        (downloadsByMonth.get(row.month) ?? 0) + row.bytes,
      );
    }
    const pending = config.bytesServed?.pending(userId, month) ?? 0;
    const summary: ApiUsageSummary = {
      month,
      total: sorted.reduce((sum, c) => sum + c.count, 0),
      limit,
      contexts: sorted,
      months: monthTotals([
        ...allRows,
        ...allServed.map((row) => ({ month: row.month, count: 0 })),
      ]).map((m) => ({
        ...m,
        downloadBytes:
          (downloadsByMonth.get(m.month) ?? 0) +
          (m.month === month ? pending : 0),
      })),
      downloadBytes: served.reduce((sum, row) => sum + row.bytes, 0) + pending,
      downloadLimitBytes: downloadLimit(limit),
    };
    res.send(summary);
  },
);

/** Whose app DB the calls used. Only successful calls have an owner, so you could access it */
async function describeOwner(
  stores: BazaarStores,
  userId: string,
  ownerId: string | null,
): Promise<Pick<ApiUsageContext, "kind" | "ownerName" | "orgName">> {
  if (ownerId == null) return { kind: "none" };
  if (ownerId === userId) return { kind: "own" };
  const teamResult = await stores.teams.getById(ownerId);
  const team = teamResult.success ? teamResult.value : null;
  if (!team) return { kind: "team" };
  if (team.kind === "app") return { kind: "app" };
  if (team.ownerType === "user") {
    const owner = await stores.users.getById(team.ownerId);
    return {
      kind: "user",
      ownerName: owner.success ? owner.value?.name : undefined,
    };
  }
  const org = await stores.orgs.getById(team.ownerId);
  const orgName = org.success ? org.value?.name : undefined;
  return team.primary
    ? { kind: "org", ownerName: orgName }
    : { kind: "team", ownerName: team.name, orgName };
}

/**
 * Update your user info
 * Request body is {name}
 */
export const updateMyself = createRestHandler(
  { schema: updateMyselfSchema },
  async ({ value, userId, stores, res }) => {
    if (
      sendResult(
        res,
        await stores.users.update({ id: userId, name: value.name }),
      ) === null
    )
      return;

    res.send({ message: "Successfully updated your user info" });
  },
);

/**
 * Log out everywhere: every login JWT issued so far stops working, this
 * one included (middleware/auth.ts compares `tokenVersion`), every tool
 * grant and app login ends, their sockets close, and pushes stop.
 */
export const logoutEverywhere = createRestHandler(
  {},
  async ({ userId, stores, config, res }) => {
    const user = sendResultOr404(
      res,
      await stores.users.account(userId),
      "User not found",
    );
    if (user === null) return;
    const update = await stores.users.update({
      id: userId,
      tokenVersion: (user.tokenVersion ?? 0) + 1,
    });
    if (sendResult(res, update) === null) return;
    if (sendResult(res, await stores.toolGrants.deleteOf(userId)) === null) {
      return;
    }
    const sessions = sendResult(res, await stores.sessions.of(userId));
    if (sessions === null) return;
    // Pushes stop with the logins. First: a failure can be tried again
    if (
      sendResult(res, await stores.pushSubscriptions.deleteOf(userId)) === null
    ) {
      return;
    }
    if (sendResult(res, await stores.sessions.deleteOf(userId)) === null) {
      return;
    }
    const appIds = new Set(sessions.map((s) => s.appId));
    await Promise.all(
      [...appIds].map((appId) => closeRevoked(config, { userId, appId })),
    );
    res.status(204).end();
  },
);

/**
 * Get user info by ID
 * Request param is userId
 */
export const getUser = createRestHandler(
  {},
  async ({ userId: myId, stores, req, res }) => {
    const userId = req.params.userId!;

    const user = sendResultOr404(
      res,
      await stores.users.getById(userId),
      "User does not exist",
    );
    if (user === null) return;

    let contact = null;
    if (userId !== myId) {
      const contactResult = await stores.contacts.between(myId, userId);
      if (!contactResult.success) {
        res.status(500).json({ message: contactResult.error.message });
        return;
      }
      contact = contactResult.value;
    }
    const connected = contact?.connected === true;
    const { id, handle, name, email } = userFor(user, myId, connected);
    const u: OtherUser = {
      id,
      handle: handle ?? "",
      name: name ?? "",
      isContact: contact != null,
      isConnected: connected,
      sentConnectionRequest: false,
      receivedConnectionRequest: false,
      ...(email !== undefined ? { email } : {}),
    };
    if (userId === myId) {
      res.status(200).send(u);
      return;
    }

    // Check outgoing requests, stored with the other user
    const outgoing = sendResult(
      res,
      await stores.connectionRequests.of(userId, {
        filter: { contactUserId: myId },
      }),
    );
    if (outgoing === null) return;
    u.sentConnectionRequest = outgoing.length > 0;

    // Check incoming requests
    const incoming = sendResult(res, await stores.connectionRequests.of(myId));
    if (incoming === null) return;
    u.receivedConnectionRequest = incoming
      .map((r) => r.contactUserId)
      .includes(userId);

    res.status(200).send(u);
  },
);

/**
 * Find user by id, handle or email
 * Request body is {query}
 */
export const findUser = createRestHandler(
  { schema: findUserSchema },
  async ({ value, stores, res }) => {
    const q = value.query.trim();
    if (q == null || q === "") {
      // disregard empty queries
      res.status(200).send([]);
      return;
    }

    const found = sendResult(res, await stores.users.find(q));
    if (found === null) return;

    // Users who have not finished onboarding have no handle or name to show.
    res.status(200).send(found.filter(isProfileComplete).map(publicUser));
  },
);
