import type { ServerConfig } from "../types/config.ts";
import type {
  NotificationRecord,
  PushSubscriptionRecord,
} from "../types/db-records.ts";
import type { PushSender } from "./types.ts";
import { rateLimitNames } from "../limits/constants.ts";
import { pushDevices } from "../utils/push-devices.ts";
import { safeTry } from "../utils/safe-try.ts";
import { takesPush } from "../utils/notification-settings.ts";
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

/** Pushes under way, for tests to wait for */
const underWay = new Set<Promise<void>>();

export async function pushesDone(): Promise<void> {
  while (underWay.size > 0) await Promise.all(underWay);
}

/**
 * Push stored notifications to their recipients' devices in the background:
 * the caller neither waits for push services nor learns from the time it
 * takes whether someone has devices. Never fails: a notification stands
 * without its push. Counts each recipient for `callerId` on the push rate
 * limit.
 */
export function pushNotifications(
  config: ServerConfig,
  notifications: NotificationRecord[],
  callerId: string,
): void {
  const { push } = config;
  if (!push) return;
  const job = (async () => {
    const sends: Promise<void>[] = [];
    for (const notification of notifications) {
      const [e, started] = await safeTry(
        startPushes(config, push, notification, callerId),
      );
      if (e) apiLogger.error({ err: e }, "Pushing a notification failed");
      else sends.push(...started);
    }
    await Promise.all(sends);
  })().finally(() => underWay.delete(job));
  underWay.add(job);
}

/**
 * Start the pushes of `notification`: to the recipient's devices for its
 * app, unless they turned push off for it or `callerId` is past the limit.
 */
async function startPushes(
  config: ServerConfig,
  push: PushSender,
  notification: NotificationRecord,
  callerId: string,
): Promise<Promise<void>[]> {
  const { stores } = config;
  const { recipientId, appId } = notification;

  const devices = await pushDevices(stores, push, recipientId, appId);
  if (!devices.success || devices.value.length === 0) return [];
  const takes = await takesPush(stores, recipientId, appId);
  if (!takes.success || !takes.value) return [];
  if (config.watchdog.inc(rateLimitNames.push, callerId, appId) !== null) {
    return [];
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
  return devices.value.map((device) => pushTo(config, push, device, body));
}

/** Push to a device, and forget it when its subscription is gone. Never rejects */
async function pushTo(
  { stores }: ServerConfig,
  push: PushSender,
  device: PushSubscriptionRecord,
  body: string,
): Promise<void> {
  const [e] = await safeTry(
    (async () => {
      const result = await push.send(device, body);
      if (result.status === "gone") {
        await stores.pushSubscriptions.delete(device);
      } else if (result.status === "failed") {
        const { host } = new URL(device.endpoint);
        apiLogger.warn(
          { appId: device.appId, host, detail: result.detail },
          "Push failed",
        );
      }
    })(),
  );
  if (e) apiLogger.error({ err: e }, "Pushing to a device failed");
}
