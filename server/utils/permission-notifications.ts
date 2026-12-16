import type { BazaarStores } from "../bazaar/stores.ts";
import type { ServerConfig } from "../types/config.ts";
import type { TeamRecord } from "../types/db-records.ts";
import { resolveOwnerDisplayName } from "./display-names.ts";
import { sendNotificationEmails } from "./notification-emails.ts";
import { pushNotification } from "../push/deliver.ts";
import { takesFrom } from "./notification-settings.ts";

export interface NotifyPermissionGrantedParams {
  stores: BazaarStores;
  config: ServerConfig;
  ownerId: string;
  appId: string;
  /** Who the emails count for */
  callerId: string;
  grantee: Pick<TeamRecord, "admins" | "members">;
  notification: {
    createNotification: boolean;
    sendMessage: string;
    message?: string;
  };
}

/**
 * Create in-app notifications and/or send emails when a permission is granted.
 *
 * Resolves display names, builds a default message if none provided,
 * creates notification records for all grantee team members, and
 * dispatches emails based on the sendMessage policy.
 */
export async function notifyPermissionGranted(
  params: NotifyPermissionGrantedParams,
): Promise<void> {
  const { stores, config, ownerId, appId, callerId, grantee, notification } =
    params;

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

  const allUsers = [...grantee.admins, ...grantee.members];

  if (notification.createNotification) {
    for (const uId of allUsers) {
      // Not to who doesn't take notifications from the granting user
      if (!(await takesFrom(stores, uId, appId, callerId))) continue;
      // Stored with the recipient
      const record = {
        recipientId: uId,
        senderId: ownerId,
        appId,
        message,
        ts: new Date(),
        hidden: false,
      };
      const inserted = await stores.notifications.insert(record);
      if (inserted.success) {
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
    userIds: allUsers,
    sendMessage: notification.sendMessage,
    subject: "Something was shared with you",
    message,
  });
}
