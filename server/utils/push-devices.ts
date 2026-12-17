import { createHash } from "node:crypto";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { PushSubscriptionRecord } from "../types/db-records.ts";
import type { DbError } from "../types/db-error.ts";
import type { PushSender } from "../push/types.ts";
import { ok, type Result } from "../types/result.ts";

/** Devices one user may have subscribed per app; a new one replaces the oldest */
export const maxPushDevices = 10;

const newestFirst = (a: PushSubscriptionRecord, b: PushSubscriptionRecord) =>
  +new Date(b.createdAt) - +new Date(a.createdAt) || (a.id < b.id ? 1 : -1);

/**
 * The devices that get `appId`'s pushes to `userId`. Those subscribed with
 * another server key don't: the push service would refuse.
 */
export async function pushDevices(
  stores: BazaarStores,
  push: PushSender,
  userId: string,
  appId: string,
): Promise<Result<PushSubscriptionRecord[], DbError>> {
  const devices = await stores.pushSubscriptions.of(userId, {
    filter: { appId, serverKey: push.publicKey },
  });
  if (!devices.success) return devices;
  return ok(devices.value.sort(newestFirst).slice(0, maxPushDevices));
}

/**
 * Save a device, in place of what its endpoint had, and drop the user's
 * oldest past the limit. The endpoint makes the ID, so requests at once
 * leave one row.
 */
export async function savePushDevice(
  stores: BazaarStores,
  device: Omit<PushSubscriptionRecord, "id" | "createdAt">,
): Promise<Result<unknown, DbError>> {
  const { userId, appId, endpoint } = device;
  // One user per device: whoever subscribed it before gets no more pushes there
  const cleared = await stores.pushSubscriptions.deleteEndpoint(endpoint);
  if (!cleared.success) return cleared;
  const row = {
    ...device,
    id: createHash("sha256").update(endpoint).digest("hex"),
    createdAt: new Date(),
  };
  let saved: Result<unknown, DbError> =
    await stores.pushSubscriptions.insert(row);
  // Subscribed by another request meanwhile: the last one counts
  if (!saved.success && saved.error.type === "DUPLICATE_ID") {
    saved = await stores.pushSubscriptions.update(row);
  }
  if (!saved.success) return saved;

  // After the insert, so of requests at once the last sees every device
  const all = await stores.pushSubscriptions.of(userId, { filter: { appId } });
  if (!all.success) return all;
  const tooMany = all.value.sort(newestFirst).slice(maxPushDevices);
  if (tooMany.length === 0) return ok(undefined);
  return stores.pushSubscriptions.deleteOf(userId, {
    id: { $in: tooMany.map((d) => d.id) },
  });
}
