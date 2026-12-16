import type { BazaarStores } from "../bazaar/stores.ts";
import type { NotificationSettingsRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import { ok, type Result } from "../types/result.ts";
import { knows } from "./related.ts";

/** The channels a recipient takes an app's notifications on */
export type NotificationChannels = Pick<
  NotificationSettingsRecord,
  "dashboard" | "email" | "push"
>;

/** Whose notifications a user takes through an app */
export type NotificationsFrom = "anyone" | "known";

/** The `appId` of a user's settings for all apps */
export const allApps = "*";

/** What a user gets from an app they never set: everything */
export const allChannels: NotificationChannels = {
  dashboard: true,
  email: true,
  push: true,
};

const channelsOf = (row?: NotificationSettingsRecord): NotificationChannels =>
  row
    ? { dashboard: row.dashboard, email: row.email, push: row.push }
    : allChannels;

async function rowOf(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationSettingsRecord | undefined, DbError>> {
  const rows = await stores.notificationSettings.of(userId, {
    filter: { appId },
  });
  return rows.success ? ok(rows.value[0]) : rows;
}

/** `userId`'s own channels for `appId` (or for all apps), before the other applies */
export async function ownChannels(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationChannels, DbError>> {
  const row = await rowOf(stores, userId, appId);
  return row.success ? ok(channelsOf(row.value)) : row;
}

/** `userId`'s channels for `appId`: on only where on for all apps and for this one */
export async function channelsFor(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationChannels, DbError>> {
  const [all, app] = await Promise.all([
    ownChannels(stores, userId, allApps),
    ownChannels(stores, userId, appId),
  ]);
  if (!all.success) return all;
  if (!app.success) return app;
  return ok({
    dashboard: all.value.dashboard && app.value.dashboard,
    email: all.value.email && app.value.email,
    push: all.value.push && app.value.push,
  });
}

/**
 * Whose notifications `userId` takes through `appId`: what they set for the
 * app, else "known" if they set that for all apps, else anyone in apps they
 * use and only people they know in others
 */
export async function fromFor(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationsFrom, DbError>> {
  const [all, app, auths] = await Promise.all([
    rowOf(stores, userId, allApps),
    rowOf(stores, userId, appId),
    stores.appAuths.of(userId, { filter: { appId } }),
  ]);
  if (!all.success) return all;
  if (!app.success) return app;
  if (!auths.success) return auths;
  const set = app.value?.from ?? all.value?.from;
  if (set) return ok(set);
  return ok(auths.value.length > 0 ? "anyone" : "known");
}

/**
 * Whether `recipientId` takes notifications from `senderId` through `appId`.
 * Known: themselves, teammates, contacts who trust the sender. A failed
 * lookup counts as no
 */
export async function takesFrom(
  stores: BazaarStores,
  recipientId: string,
  appId: string,
  senderId: string,
): Promise<boolean> {
  const from = await fromFor(stores, recipientId, appId);
  if (!from.success) return false;
  if (from.value === "anyone") return true;
  const known = await knows(stores, senderId, recipientId);
  return known.success && known.value;
}

/**
 * Of `userIds`, the ones who take email from `senderId` through `appId`. A
 * failed lookup counts as no
 */
export async function takingEmail(
  stores: BazaarStores,
  appId: string,
  senderId: string,
  userIds: string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const id of userIds) {
    const channels = await channelsFor(stores, id, appId);
    if (!channels.success || !channels.value.email) continue;
    if (await takesFrom(stores, id, appId, senderId)) out.push(id);
  }
  return out;
}

export type SettingChanges = Partial<NotificationChannels> & {
  /** null: back to the default */
  from?: NotificationsFrom | null;
};

/** Set some of `userId`'s settings for `appId` (or all apps); the others stay */
export async function setSettings(
  stores: BazaarStores,
  userId: string,
  appId: string,
  changes: SettingChanges,
): Promise<Result<NotificationSettingsRecord, DbError>> {
  const row = await rowOf(stores, userId, appId);
  if (!row.success) return row;
  const next = {
    userId,
    appId,
    ...channelsOf(row.value),
    from: row.value?.from ?? null,
    ...changes,
  };
  if (row.value) {
    const saved = await stores.notificationSettings.update({
      id: row.value.id,
      ...next,
    });
    return saved.success ? ok({ id: row.value.id, ...next }) : saved;
  }
  const saved = await stores.notificationSettings.insert(next);
  return saved.success ? ok({ id: saved.value, ...next }) : saved;
}
