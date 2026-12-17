import type { BazaarStores } from "../bazaar/stores.ts";
import type { NotificationSettingsRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import { ok, type Result } from "../types/result.ts";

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

/** Whether `userId` takes `appId`'s pushes: yes until they turn them off */
export async function takesPush(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<boolean, DbError>> {
  const row = await rowOf(stores, userId, appId);
  return row.success ? ok(row.value?.push ?? true) : row;
}

/** Turn `appId`'s pushes to `userId` on or off */
export async function setPush(
  stores: BazaarStores,
  userId: string,
  appId: string,
  push: boolean,
): Promise<Result<unknown, DbError>> {
  const row = await rowOf(stores, userId, appId);
  if (!row.success) return row;
  if (row.value) {
    return stores.notificationSettings.update({
      id: row.value.id,
      userId,
      push,
    });
  }
  const inserted = await stores.notificationSettings.insert({
    userId,
    appId,
    push,
  });
  // Another request made the row meanwhile: this one updates it
  return !inserted.success && inserted.error.type === "DUPLICATE_VALUE"
    ? setPush(stores, userId, appId, push)
    : inserted;
}
