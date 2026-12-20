import Joi from "joi";
import type { NotificationRecord } from "../types/index.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";
import { publicUser } from "../utils/shown.ts";
import { pushDevices } from "../utils/push-devices.ts";
import {
  allApps,
  pushSettings,
  setPushSettings,
  type PushSettings,
} from "../utils/notification-settings.ts";

/**
 * List the user's notifications, without hidden ones
 */
export const listNotifications = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const all = sendResult(res, await stores.notifications.of(userId));
    if (all === null) return;
    const notifications = all.filter((n) => !n.hidden);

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

/**
 * Hide an app's notifications up to `until`, the newest one the user saw:
 * later ones stay
 * Body is {appId, until}
 */
export const hideAppNotifications = createRestHandler<{
  appId: string;
  until: Date;
}>(
  {
    schema: Joi.object({
      appId: Joi.string().required(),
      until: Joi.date().required(),
    }),
  },
  async ({ value, userId, stores, res }) => {
    const shown = sendResult(
      res,
      await stores.notifications.of(userId, {
        filter: {
          appId: value.appId,
          hidden: false,
          ts: { $le: value.until.toISOString() },
        },
      }),
    );
    if (shown === null) return;
    for (const { id } of shown) {
      const hidden = await stores.notifications.update({
        id,
        recipientId: userId,
        hidden: true,
      });
      if (sendResult(res, hidden) === null) return;
    }
    res.status(204).send();
  },
);

export type NotificationSettings = PushSettings & {
  /** Devices that get the app's pushes; only for an app */
  pushDevices?: number;
};

const settingsSchema = Joi.object({
  push: Joi.boolean(),
  fromContacts: Joi.boolean(),
  fromTeams: Joi.boolean(),
  fromOthers: Joi.boolean(),
}).min(1);

/**
 * Which pushes you take from an app, and the devices that get them; without
 * appId, from all apps
 * Request param is appId, optional
 */
export const getNotificationSettings = createRestHandler(
  {},
  async ({ userId, config, stores, req, res }) => {
    const appId = req.params.appId;
    const settings = sendResult(
      res,
      await pushSettings(stores, userId, appId ?? allApps),
    );
    if (settings === null) return;
    if (appId == null) {
      res.send(settings satisfies NotificationSettings);
      return;
    }
    const devices = config.push
      ? sendResult(res, await pushDevices(stores, config.push, userId, appId))
      : [];
    if (devices === null) return;
    res.send({
      ...settings,
      pushDevices: devices.length,
    } satisfies NotificationSettings);
  },
);

/**
 * Change which pushes you take from an app; without appId, from all apps
 * Request param is appId, optional; body is any of {push, fromContacts,
 * fromTeams, fromOthers}
 */
export const setNotificationSettings = createRestHandler<Partial<PushSettings>>(
  { schema: settingsSchema },
  async ({ value, userId, stores, req, res }) => {
    const appId = req.params.appId;
    if (appId != null) {
      const app = sendResultOr404(
        res,
        await stores.apps.getById(appId),
        "App does not exist",
      );
      if (app === null) return;
    }
    const saved = sendResult(
      res,
      await setPushSettings(stores, userId, appId ?? allApps, value),
    );
    if (saved === null) return;
    res.status(204).send();
  },
);

/** The users you blocked: you get none of their notifications */
export const listBlockedUsers = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const rows = sendResult(res, await stores.blockedUsers.of(userId));
    if (rows === null) return;
    const users = sendResult(
      res,
      await stores.users.getMany(rows.map((r) => r.blockedId)),
    );
    if (users === null) return;
    res.send(
      rows.flatMap((r) => {
        const u = users.get(r.blockedId);
        return u ? [publicUser(u)] : [];
      }),
    );
  },
);

/**
 * Block a user: their notifications to you are dropped, and they can't tell
 * Request param is userId
 */
export const blockUser = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const blockedId = req.params.userId!;
    if (blockedId === userId) {
      res.status(400).send({ message: "You can't block yourself" });
      return;
    }
    const user = sendResultOr404(
      res,
      await stores.users.getById(blockedId),
      "User does not exist",
    );
    if (user === null) return;
    const inserted = await stores.blockedUsers.insert({ userId, blockedId });
    // Blocked already, maybe by a request at the same time
    if (!inserted.success && inserted.error.type !== "DUPLICATE_VALUE") {
      sendResult(res, inserted);
      return;
    }
    res.status(204).send();
  },
);

/**
 * Unblock a user
 * Request param is userId
 */
export const unblockUser = createRestHandler(
  {},
  async ({ userId, stores, req, res }) => {
    const deleted = sendResult(
      res,
      await stores.blockedUsers.deleteOf(userId, {
        blockedId: req.params.userId!,
      }),
    );
    if (deleted === null) return;
    res.status(204).send();
  },
);
