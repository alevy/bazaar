import type { BazaarStores } from "../bazaar/stores.ts";
import type { NotificationSettingsRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import { ok, type Result } from "../types/result.ts";
import { relation } from "./related.ts";

/** The `appId` of a user's settings for all apps */
export const allApps = "*";

export type PushSettings = Pick<
  NotificationSettingsRecord,
  "push" | "fromContacts" | "fromTeams" | "fromOthers"
>;

/** No row: every push */
const takesAll: PushSettings = {
  push: true,
  fromContacts: true,
  fromTeams: true,
  fromOthers: true,
};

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

/** `userId`'s push settings for `appId`, or for all apps (`allApps`) */
export async function pushSettings(
  stores: BazaarStores,
  userId: string,
  appId: string,
): Promise<Result<PushSettings, DbError>> {
  const row = await rowOf(stores, userId, appId);
  if (!row.success) return row;
  const r = row.value;
  return ok(
    r
      ? {
          push: r.push,
          fromContacts: r.fromContacts,
          fromTeams: r.fromTeams,
          fromOthers: r.fromOthers,
        }
      : takesAll,
  );
}

/**
 * Whether `userId` takes a push from `senderId` through `appId`: both their
 * settings for all apps and for the app let it through. Their own pushes
 * always do. A failed lookup counts as no.
 */
export async function takesPush(
  stores: BazaarStores,
  userId: string,
  appId: string,
  senderId: string,
): Promise<boolean> {
  const both = [];
  for (const id of [allApps, appId]) {
    const s = await pushSettings(stores, userId, id);
    if (!s.success || !s.value.push) return false;
    both.push(s.value);
  }
  if (senderId === userId) return true;
  const rel = await relation(stores, senderId, userId);
  if (!rel.success) return false;
  const { contact, team } = rel.value;
  return both.every(
    (s) =>
      (contact && s.fromContacts) ||
      (team && s.fromTeams) ||
      (!contact && !team && s.fromOthers),
  );
}

/** Change `userId`'s push settings for `appId`, or for all apps (`allApps`) */
export async function setPushSettings(
  stores: BazaarStores,
  userId: string,
  appId: string,
  change: Partial<PushSettings>,
): Promise<Result<unknown, DbError>> {
  const row = await rowOf(stores, userId, appId);
  if (!row.success) return row;
  if (row.value) {
    return stores.notificationSettings.update({
      id: row.value.id,
      userId,
      ...change,
    });
  }
  const inserted = await stores.notificationSettings.insert({
    userId,
    appId,
    ...takesAll,
    ...change,
  });
  // Another request made the row meanwhile: this one updates it
  return !inserted.success && inserted.error.type === "DUPLICATE_VALUE"
    ? setPushSettings(stores, userId, appId, change)
    : inserted;
}
