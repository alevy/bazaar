import type { BazaarStores } from "../bazaar/stores.ts";
import type { NotificationSettingsRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import { ok, type Result } from "../types/result.ts";

/** The channels a recipient takes an app's notifications on */
export type NotificationChannels = Pick<
  NotificationSettingsRecord,
  "dashboard" | "email" | "push"
>;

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

/** `userId`'s channels for `appId` */
export async function channelsFor(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationChannels, DbError>> {
  const rows = await stores.notificationSettings.of(userId, {
    filter: { appId },
  });
  return rows.success ? ok(channelsOf(rows.value[0])) : rows;
}

/** Of `userIds`, the ones who take email from `appId`. A failed lookup counts as no */
export async function takingEmail(
  stores: BazaarStores,
  appId: string,
  userIds: string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const id of userIds) {
    const channels = await channelsFor(stores, id, appId);
    if (channels.success && channels.value.email) out.push(id);
  }
  return out;
}

/** Set some of `userId`'s channels for `appId`; the others stay */
export async function setChannels(
  stores: BazaarStores,
  userId: string,
  appId: string,
  changes: Partial<NotificationChannels>,
): Promise<Result<NotificationChannels, DbError>> {
  const rows = await stores.notificationSettings.of(userId, {
    filter: { appId },
  });
  if (!rows.success) return rows;
  const row = rows.value[0];
  const channels = { ...channelsOf(row), ...changes };
  const saved = row
    ? await stores.notificationSettings.update({
        id: row.id,
        userId,
        ...channels,
      })
    : await stores.notificationSettings.insert({ userId, appId, ...channels });
  return saved.success ? ok(channels) : saved;
}
