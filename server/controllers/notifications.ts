import Joi from "joi";
import type { NotificationRecord } from "../types/index.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import { publicUser } from "../utils/shown.ts";
import {
  allApps,
  fromFor,
  ownChannels,
  setSettings,
  type NotificationChannels,
  type NotificationsFrom,
  type SettingChanges,
} from "../utils/notification-settings.ts";

/**
 * List the user's notifications, without hidden ones and without the apps
 * they took off the dashboard (all, if they took all apps off)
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
    const notifications = off.has(allApps)
      ? []
      : all.filter((n) => !n.hidden && !off.has(n.appId));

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
  /** Whose notifications they take through the app, defaults applied */
  from: NotificationsFrom;
  /** Their channels for all apps: a channel off there is off here too */
  allApps: NotificationChannels;
  /** Devices that get the app's pushes */
  pushDevices: number;
};

/**
 * Your notification settings for an app, and its devices
 * Request param is appId
 */
export const getNotificationSettings = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const appId = req.params.appId!;
    const channels = sendResult(res, await ownChannels(stores, userId, appId));
    if (channels === null) return;
    const all = sendResult(res, await ownChannels(stores, userId, allApps));
    if (all === null) return;
    const from = sendResult(res, await fromFor(stores, userId, appId));
    if (from === null) return;
    const devices = sendResult(
      res,
      await stores.pushSubscriptions.of(userId, { filter: { appId } }),
    );
    if (devices === null) return;
    const settings: NotificationSettings = {
      ...channels,
      from,
      allApps: all,
      pushDevices: devices.length,
    };
    res.send(settings);
  },
);

const channelKeys = {
  dashboard: Joi.boolean(),
  email: Joi.boolean(),
  push: Joi.boolean(),
};

const appSettingsSchema = Joi.object({
  ...channelKeys,
  from: Joi.string().valid("anyone", "known").allow(null),
}).min(1);

/**
 * Change your settings for an app; the others stay
 * Request param is appId, body is {dashboard?, email?, push?, from?}
 */
export const setNotificationSettings = createRestHandler<SettingChanges>(
  { schema: appSettingsSchema },
  async ({ value, userId, stores, req, res }) => {
    const appId = req.params.appId!;
    const app = sendResultOr404(
      res,
      await stores.apps.getById(appId),
      "App does not exist",
    );
    if (app === null) return;
    const saved = sendResult(
      res,
      await setSettings(stores, userId, appId, value),
    );
    if (saved === null) return;
    const from = sendResult(res, await fromFor(stores, userId, appId));
    if (from === null) return;
    const { dashboard, email, push } = saved;
    res.send({ dashboard, email, push, from });
  },
);

export type AllAppsSettings = NotificationChannels & {
  /** "known": only from people they know, in every app they didn't set */
  from: "known" | null;
  /** Apps they set something off for and don't use, so have no app page */
  otherApps: (NotificationChannels & { appId: string; appName?: string })[];
};

/** Your notification settings for all apps */
export const getAllAppsSettings = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const rows = sendResult(res, await stores.notificationSettings.of(userId));
    if (rows === null) return;
    const auths = sendResult(res, await stores.appAuths.of(userId));
    if (auths === null) return;
    const used = new Set(auths.map((a) => a.appId));
    const all = rows.find((r) => r.appId === allApps);
    const other = rows.filter(
      (r) =>
        r.appId !== allApps &&
        !used.has(r.appId) &&
        (!r.dashboard || !r.email || !r.push),
    );
    const otherApps = await Promise.all(
      other.map(async ({ appId, dashboard, email, push }) => {
        const app = await stores.apps.getById(appId);
        const appName = app.success ? app.value?.name : undefined;
        return { appId, appName, dashboard, email, push };
      }),
    );
    const settings: AllAppsSettings = {
      dashboard: all?.dashboard ?? true,
      email: all?.email ?? true,
      push: all?.push ?? true,
      from: all?.from === "known" ? "known" : null,
      otherApps,
    };
    res.send(settings);
  },
);

const allAppsSchema = Joi.object({
  ...channelKeys,
  from: Joi.string().valid("known").allow(null),
}).min(1);

/**
 * Change your settings for all apps; the others stay
 * Body is {dashboard?, email?, push?, from?}
 */
export const setAllAppsSettings = createRestHandler<SettingChanges>(
  { schema: allAppsSchema },
  async ({ value, userId, stores, res }) => {
    const saved = sendResult(
      res,
      await setSettings(stores, userId, allApps, value),
    );
    if (saved === null) return;
    const { dashboard, email, push, from } = saved;
    res.send({ dashboard, email, push, from: from ?? null });
  },
);
