import type { ServerConfig } from "../types/config.ts";
import type { NotificationRecord } from "../types/db-records.ts";
import { rateLimitNames } from "../limits/constants.ts";
import { channelsFor } from "../utils/notification-settings.ts";
import { publicUser } from "../utils/shown.ts";
import { apiLogger } from "../logger.ts";

/** What a device gets: enough to show the notification without asking */
export interface PushPayload {
  id: string;
  appId: string;
  appName?: string;
  senderId: string;
  senderName?: string;
  message: string;
  path?: string;
  ts: string;
}

/**
 * Push a stored notification to the recipient's devices for its app,
 * unless they turned push off for it. Counts one recipient for `callerId`
 * on the push rate limit; past it, nothing is pushed. A device whose
 * subscription is gone is forgotten. Never fails: the notification stands
 * without its push.
 */
export async function pushNotification(
  config: ServerConfig,
  notification: NotificationRecord,
  callerId: string,
): Promise<void> {
  const { push, stores } = config;
  if (!push) return;
  const { recipientId, appId } = notification;

  const devices = await stores.pushSubscriptions.of(recipientId, {
    filter: { appId },
  });
  if (!devices.success || devices.value.length === 0) return;
  const channels = await channelsFor(stores, recipientId, appId);
  if (!channels.success || !channels.value.push) return;
  if (config.watchdog.inc(rateLimitNames.push, callerId, appId) !== null) {
    return;
  }

  const [app, sender] = await Promise.all([
    stores.apps.getById(appId),
    stores.users.getById(notification.senderId),
  ]);
  const payload: PushPayload = {
    id: notification.id,
    appId,
    appName: app.success ? app.value?.name : undefined,
    senderId: notification.senderId,
    senderName:
      sender.success && sender.value
        ? publicUser(sender.value).name
        : undefined,
    message: notification.message,
    path: notification.path,
    ts: notification.ts.toISOString(),
  };
  const body = JSON.stringify(payload);

  await Promise.all(
    devices.value.map(async (device) => {
      const result = await push.send(device, body);
      if (result.status === "gone") {
        await stores.pushSubscriptions.delete(device);
      } else if (result.status === "failed") {
        apiLogger.warn(
          { appId, host: new URL(device.endpoint).host, detail: result.detail },
          "Push failed",
        );
      }
    }),
  );
}
