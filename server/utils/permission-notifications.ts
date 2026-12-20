import type { SharingNotification } from "@bzr/bazaar-types";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { ServerConfig } from "../types/config.ts";
import type { NotificationRecord, TeamRecord } from "../types/db-records.ts";
import { resolveOwnerDisplayName } from "./display-names.ts";
import { pushNotifications } from "../push/deliver.ts";
import { unrelated } from "./related.ts";
import { blocked } from "./blocked.ts";

export interface NotifyPermissionGrantedParams {
  stores: BazaarStores;
  config: ServerConfig;
  ownerId: string;
  appId: string;
  /** Who grants: the sender, also when they share from another owner's DB */
  callerId: string;
  grantee: Pick<TeamRecord, "admins" | "members">;
  notification: SharingNotification;
}

/**
 * Whether sharing with `notification` notifies. Deprecated fields:
 * `sendMessage` alone never created a notification, only an email, which it no
 * longer sends.
 */
export const notifies = (notification?: SharingNotification): boolean =>
  notification != null &&
  (notification.createNotification ?? notification.sendMessage == null);

/**
 * Notify the grantee's members of a granted permission.
 *
 * Resolves display names, builds a default message if none provided, and
 * creates and pushes a notification for each. Skips members who aren't
 * related to the caller or blocked them: they get the permission without a
 * word.
 */
export async function notifyPermissionGranted(
  params: NotifyPermissionGrantedParams,
): Promise<void> {
  const { stores, config, ownerId, appId, callerId, grantee, notification } =
    params;
  const { path, push } = notification;
  if (!notifies(notification)) return;

  let message = notification.message;
  if (message == null || message === "") {
    const name = await resolveOwnerDisplayName(stores, ownerId);
    let appName = appId;
    const appResult = await stores.apps.getById(appId);
    const app = appResult.success ? appResult.value : null;
    if (app) {
      appName = app.name + " (" + app.url + ")";
    }
    message = `${name} shared something with you in app ${appName}.`;
  }

  const members = [...grantee.admins, ...grantee.members];
  const strangers = await unrelated(stores, callerId, appId, members);
  if (!strangers.success) return;
  const users: string[] = [];
  for (const id of members) {
    if (strangers.value.includes(id)) continue;
    if (await blocked(stores, id, callerId)) continue;
    users.push(id);
  }

  const created: NotificationRecord[] = [];
  for (const uId of users) {
    // Stored with the recipient
    const record = {
      recipientId: uId,
      senderId: callerId,
      appId,
      message,
      ts: new Date(),
      hidden: false,
      ...(path != null ? { path } : {}),
    };
    const inserted = await stores.notifications.insert(record);
    if (inserted.success) created.push({ ...record, id: inserted.value });
  }
  if (push !== false) pushNotifications(config, created, callerId);
}
