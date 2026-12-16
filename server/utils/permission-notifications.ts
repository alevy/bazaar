import type { SharingNotification } from "@bzr/bazaar-types";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { ServerConfig } from "../types/config.ts";
import type { TeamRecord } from "../types/db-records.ts";
import { resolveOwnerDisplayName } from "./display-names.ts";
import { pushNotification } from "../push/deliver.ts";
import { unrelated } from "./related.ts";

export interface NotifyPermissionGrantedParams {
  stores: BazaarStores;
  config: ServerConfig;
  ownerId: string;
  appId: string;
  /** Who grants; the pushes count for them */
  callerId: string;
  grantee: Pick<TeamRecord, "admins" | "members">;
  notification: SharingNotification;
}

/**
 * Notify the grantee's members of a granted permission.
 *
 * Resolves display names, builds a default message if none provided, and
 * creates and pushes a notification for each. Skips members who aren't
 * related to the caller: they get the permission without a word.
 */
export async function notifyPermissionGranted(
  params: NotifyPermissionGrantedParams,
): Promise<void> {
  const { stores, config, ownerId, appId, callerId, grantee, notification } =
    params;
  const { path, push, sendMessage } = notification;
  // Deprecated fields: `sendMessage` alone never created a notification, only
  // an email, which it no longer sends
  if (!(notification.createNotification ?? sendMessage == null)) return;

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
  const users = members.filter((id) => !strangers.value.includes(id));

  for (const uId of users) {
    // Stored with the recipient
    const record = {
      recipientId: uId,
      senderId: ownerId,
      appId,
      message,
      ts: new Date(),
      hidden: false,
      ...(path != null ? { path } : {}),
    };
    const inserted = await stores.notifications.insert(record);
    if (inserted.success && push !== false) {
      await pushNotification(
        config,
        { ...record, id: inserted.value },
        callerId,
      );
    }
  }
}
