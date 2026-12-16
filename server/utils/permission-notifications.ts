import { SendNotification, type SharingNotification } from "@bzr/bazaar-types";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { ServerConfig } from "../types/config.ts";
import type { TeamRecord } from "../types/db-records.ts";
import { resolveOwnerDisplayName } from "./display-names.ts";
import { sendNotificationEmails } from "./notification-emails.ts";
import { pushNotification } from "../push/deliver.ts";
import { unrelated } from "./related.ts";

export interface NotifyPermissionGrantedParams {
  stores: BazaarStores;
  config: ServerConfig;
  ownerId: string;
  appId: string;
  /** Who the emails count for */
  callerId: string;
  grantee: Pick<TeamRecord, "admins" | "members">;
  notification: SharingNotification;
}

/**
 * Create in-app notifications and/or send emails when a permission is granted.
 *
 * Resolves display names, builds a default message if none provided,
 * creates notification records for all grantee team members, and
 * dispatches emails based on the deprecated sendMessage. Skips members who aren't
 * related to the caller: they get the permission without a word.
 */
export async function notifyPermissionGranted(
  params: NotifyPermissionGrantedParams,
): Promise<void> {
  const { stores, config, ownerId, appId, callerId, grantee, notification } =
    params;
  const { path, push, sendMessage = SendNotification.NEVER } = notification;
  // Set by SDKs before `path` and `push`, whose `sendMessage` alone only emailed
  const create =
    notification.createNotification ?? notification.sendMessage == null;
  if (!create && sendMessage === SendNotification.NEVER) return;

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

  if (create) {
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

  await sendNotificationEmails({
    stores,
    config,
    appId,
    callerId,
    userIds: users,
    sendMessage,
    subject: "Something was shared with you",
    message,
  });
}
