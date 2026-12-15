import Joi from "joi";
import type { NotificationRecord } from "../types/index.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import { publicUser } from "../utils/shown.ts";
import {
  channelsFor,
  setChannels,
  type NotificationChannels,
} from "../utils/notification-settings.ts";

/**
 * List the user's notifications, without hidden ones and without the apps
 * they took off the dashboard
 */
export const listNotifications = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const all = sendResult(res, await stores.notifications.of(userId));
    if (all === null) return;
    const settings = sendResult(
      res,
      await stores.notificationSettings.of(userId, {
        filter: { dashboard: false },
      }),
    );
    if (settings === null) return;
    const off = new Set(settings.map((s) => s.appId));
    const notifications = all.filter((n) => !n.hidden && !off.has(n.appId));

    // Resolve/expand senderIDs and appIDs
    const senders = await stores.users.getMany(
      notifications.map((n) => n.senderId),
    );
    const notificationInfos = await Promise.all(
      notifications.map(async (notification) => {
        let n: NotificationRecord & Record<string, unknown> = {
          ...notification,
        };
        const appResult = await stores.apps.getById(n.appId);
        const app = appResult.success ? appResult.value : null;
        if (!app) {
          n = {
            ...n,
            appError: "App does not exist",
          };
        } else {
          n = {
            ...n,
            appName: app.name,
            appUrl: app.url,
            appDeleted: !!app.deletedAt,
          };
        }

        const user = senders.success ? senders.value.get(n.senderId) : null;
        if (!user) {
          return {
            ...n,
            senderError: "User does not exist",
          };
        }
        const { name, handle } = publicUser(user);
        n = { ...n, senderName: name, senderHandle: handle };
        return n;
      }),
    );

    res.send(notificationInfos);
  },
);

/**
 * Hide notification
 * Request param is notificationId
 */
export const hideNotification = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const notificationId = req.params.notificationId!;

    const notificationResult =
      await stores.notifications.getById(notificationId);
    if (!notificationResult.success) {
      res.status(500).json({ message: notificationResult.error.message });
      return;
    }
    const notification = notificationResult.value;
    if (!notification || notification.recipientId !== userId) {
      res.status(404).send({ message: "Notification does not exist" });
      return;
    }

    if (
      sendResult(
        res,
        await stores.notifications.update({
          id: notificationId,
          recipientId: userId,
          hidden: true,
        }),
      ) === null
    )
      return;

    res.status(204).send({ message: `Successfully hidden notification` });
  },
);

export type NotificationSettings = NotificationChannels & {
  /** Devices that get the app's pushes */
  pushDevices: number;
};

/**
 * Your notification channels for an app, and its devices
 * Request param is appId
 */
export const getNotificationSettings = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const appId = req.params.appId!;
    const channels = sendResult(res, await channelsFor(stores, userId, appId));
    if (channels === null) return;
    const devices = sendResult(
      res,
      await stores.pushSubscriptions.of(userId, { filter: { appId } }),
    );
    if (devices === null) return;
    const settings: NotificationSettings = {
      ...channels,
      pushDevices: devices.length,
    };
    res.send(settings);
  },
);

const channelsSchema = Joi.object({
  dashboard: Joi.boolean(),
  email: Joi.boolean(),
  push: Joi.boolean(),
}).min(1);

/**
 * Turn channels of an app on or off; the others stay
 * Request param is appId, body is {dashboard?, email?, push?}
 */
export const setNotificationSettings = createRestHandler<
  Partial<NotificationChannels>
>({ schema: channelsSchema }, async ({ value, userId, stores, req, res }) => {
  const appId = req.params.appId!;
  const app = sendResultOr404(
    res,
    await stores.apps.getById(appId),
    "App does not exist",
  );
  if (app === null) return;
  const channels = sendResult(
    res,
    await setChannels(stores, userId, appId, value),
  );
  if (channels === null) return;
  res.send(channels);
});
