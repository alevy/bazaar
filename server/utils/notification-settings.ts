import type { BazaarStores } from "../bazaar/stores.ts";
import type { NotificationSettingsRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import { ok, type Result } from "../types/result.ts";

/** The channels a recipient can turn off for an app */
export type NotificationChannels = Pick<
  NotificationSettingsRecord,
  "email" | "push"
>;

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

const channelsOf = (row?: NotificationSettingsRecord): NotificationChannels =>
  row ? { email: row.email, push: row.push } : { email: true, push: true };

/** `userId`'s channels for `appId`: on until they turn one off */
export async function channelsFor(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<NotificationChannels, DbError>> {
  const row = await rowOf(stores, userId, appId);
  return row.success ? ok(channelsOf(row.value)) : row;
}

/** Of `userIds`, the ones with email on for `appId`. A failed lookup counts as off */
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

/** Turn some of `userId`'s channels for `appId` on or off; the others stay */
export async function setChannels(
  stores: BazaarStores,
  userId: string,
  appId: string,
  changes: Partial<NotificationChannels>,
): Promise<Result<NotificationChannels, DbError>> {
  const row = await rowOf(stores, userId, appId);
  if (!row.success) return row;
  const channels = { ...channelsOf(row.value), ...changes };
  const saved = row.value
    ? await stores.notificationSettings.update({
        id: row.value.id,
        userId,
        ...channels,
      })
    : await stores.notificationSettings.insert({ userId, appId, ...channels });
  return saved.success ? ok(channels) : saved;
}
