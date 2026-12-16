import Joi from "joi";
import { unrelated } from "../utils/related.ts";
import { uuidv4, uuidv7 } from "uuidv7";
import debug from "debug";

import { ErrorTypes, dbErrorToApiError } from "../errors/api.ts";
import { rateLimitNames } from "../limits/constants.ts";
import { sendNotificationValidation } from "../errors/validation.ts";
import { debugPrefix } from "../utils/names.ts";
import { takesFrom, takingEmail } from "../utils/notification-settings.ts";
import { pushNotification } from "../push/deliver.ts";
import type { FilterObject } from "@bzr/bazaar-types";
import type {
  NotificationsListPayload,
  NotificationsSubscribePayload,
  NotificationsCreatePayload,
  NotificationsHidePayload,
  NotificationsDeletePayload,
} from "../types/payloads.ts";
import type { NotificationRecord } from "../types/db-records.ts";
import {
  createBazaarHandler,
  refuseOverSubscriptionCap,
} from "./handler-factory.ts";

const debugEmail = debug(debugPrefix + "email");

const notificationsListSchema = Joi.object({
  senderId: Joi.string(),
  includeHidden: Joi.boolean().default(false),
  startTs: Joi.date(),
  endTs: Joi.date(),
});

const notificationsCreateSchema = Joi.object({
  recipientId: Joi.string().required(),
  sendMessage: sendNotificationValidation.default("never"),
  message: Joi.string().max(250).required(),
  // A path in the app, e.g. "/chats/42": what a click on its push opens
  url: Joi.string()
    .max(500)
    .pattern(/^\/(?![/\\])/),
});

const notificationIdSchema = Joi.object({
  notificationId: Joi.string().required(),
});

function buildNotificationFilter(value: {
  senderId?: string;
  includeHidden?: boolean;
  startTs?: Date;
  endTs?: Date;
}): FilterObject {
  const { senderId, includeHidden, startTs, endTs } = value;
  const filter: FilterObject = {};
  if (includeHidden !== true) {
    filter.hidden = false;
  }
  if (senderId != null && senderId !== "") {
    filter.senderId = senderId;
  }
  if (startTs || endTs) {
    const c: Record<string, unknown> = {};
    if (startTs) {
      c.$ge = startTs;
    }
    if (endTs) {
      c.$le = endTs;
    }
    filter.ts = c;
  }
  return filter;
}

export const notificationsList = createBazaarHandler<NotificationsListPayload>(
  { schema: notificationsListSchema, event: "notifications:list" },
  async ({ value, socket, stores, callback }) => {
    const filter = buildNotificationFilter(value);

    const listResult = await stores.notifications.of(socket.userId, {
      filter: { appId: socket.appId, ...filter },
    });
    if (!listResult.success) {
      callback({
        error: dbErrorToApiError(
          listResult.error,
          "Error listing notifications",
        ),
      });
      return;
    }

    callback({ data: listResult.value });
  },
);

export const notificationsSubscribe =
  createBazaarHandler<NotificationsSubscribePayload>(
    { schema: notificationsListSchema, event: "notifications:subscribe" },
    async ({ value, socket, stores, callback }) => {
      const filter = buildNotificationFilter(value);

      const subResult = await stores.notifications.subscribe(socket.userId, {
        filter: { appId: socket.appId, ...filter },
      });
      if (!subResult.success) {
        callback({
          error: dbErrorToApiError(
            subResult.error,
            "Error subscribing to notifications",
          ),
        });
        return;
      }
      const cursor = subResult.value;
      if (refuseOverSubscriptionCap(socket, cursor, callback)) return;
      const subscriptionHandle = uuidv4();

      cursor.each((err, changes) => {
        if (changes != null) {
          socket.emit(subscriptionHandle, changes);
        }
      });

      socket.changefeeds[subscriptionHandle] = cursor;
      callback({ data: subscriptionHandle });
    },
  );

export const notificationsCreate =
  createBazaarHandler<NotificationsCreatePayload>(
    { schema: notificationsCreateSchema, event: "notifications:create" },
    async ({ value, socket, stores, config, callback }) => {
      const { recipientId, sendMessage, message, url } = value;

      const getUserResult = await stores.users.getById(recipientId);
      if (!getUserResult.success) {
        callback({
          error: dbErrorToApiError(getUserResult.error, "Error getting user"),
        });
        return;
      }
      const otherUser = getUserResult.value;
      if (!otherUser) {
        callback({
          error: {
            type: ErrorTypes.UserDoesNotExist,
            message: `User with this ID does not exist.`,
          },
        });
        return;
      }

      const notification: Partial<NotificationRecord> &
        Pick<NotificationRecord, "recipientId"> = {
        recipientId: recipientId,
        appId: socket.appId,
        senderId: socket.userId,
        message: message,
        ts: new Date(),
        hidden: false,
        ...(url != null ? { url } : {}),
      };

      // Not from someone the recipient doesn't take notifications from:
      // dropped, the same reply, so the sender can't tell
      if (
        !(await takesFrom(stores, recipientId, socket.appId, socket.userId))
      ) {
        callback({ data: { ...notification, id: uuidv7() } });
        return;
      }

      // Stored with the recipient
      const insertResult = await stores.notifications.insert(notification);
      if (!insertResult.success) {
        callback({
          error: dbErrorToApiError(
            insertResult.error,
            "Error creating notification",
          ),
        });
        return;
      }
      notification.id = insertResult.value;
      await pushNotification(
        config,
        notification as NotificationRecord,
        socket.userId,
      );

      // Send email
      let sendEmail = sendMessage === "always";
      if (sendMessage === "invite-only") {
        const appAuthResult = await stores.appAuths.of(otherUser.id, {
          filter: { appId: socket.appId },
        });
        if (appAuthResult.success) {
          sendEmail = appAuthResult.value.length === 0;
        }
      }
      // Only to people related to the sender: no email to strangers
      if (sendEmail) {
        const out = await unrelated(stores, socket.userId, socket.appId, [
          otherUser.id,
        ]);
        sendEmail = out.success && out.value.length === 0;
      }
      // Not to a recipient who turned email off for this app
      if (sendEmail) {
        const taking = await takingEmail(stores, socket.appId, socket.userId, [
          otherUser.id,
        ]);
        sendEmail = taking.length === 1;
      }
      // The notification stands without its email, like when sending fails
      if (
        sendEmail &&
        config.watchdog.inc(
          rateLimitNames.email,
          socket.userId,
          socket.appId,
        ) === null
      ) {
        try {
          const r = await config.email.sendBzrEmail(
            otherUser.email,
            "You have got a new notification",
            message,
          );
          debugEmail("Email sent with response", r);
        } catch (e) {
          debugEmail("error sending notification:", e);
        }
      }
      callback({ data: notification });
    },
  );

export const notificationsHide = createBazaarHandler<NotificationsHidePayload>(
  { schema: notificationIdSchema, event: "notifications:hide" },
  async ({ value, socket, stores, callback }) => {
    const { notificationId } = value;

    const getResult = await stores.notifications.getById(notificationId);
    if (!getResult.success) {
      callback({
        error: dbErrorToApiError(getResult.error, "Error hiding notification"),
      });
      return;
    }
    const data = getResult.value;
    if (
      !data ||
      data.recipientId !== socket.userId ||
      data.appId !== socket.appId
    ) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: `Could not find this notification.`,
        },
      });
      return;
    }
    data.hidden = true;
    const updateResult = await stores.notifications.update(data);
    if (!updateResult.success) {
      callback({
        error: dbErrorToApiError(
          updateResult.error,
          "Error hiding notification",
        ),
      });
      return;
    }
    callback({ message: `Hidden notification successfully` });
  },
);

export const notificationsDelete =
  createBazaarHandler<NotificationsDeletePayload>(
    { schema: notificationIdSchema, event: "notifications:delete" },
    async ({ value, socket, stores, callback }) => {
      const { notificationId } = value;

      const getResult = await stores.notifications.getById(notificationId);
      if (!getResult.success) {
        callback({
          error: dbErrorToApiError(
            getResult.error,
            "Error deleting notification",
          ),
        });
        return;
      }
      const data = getResult.value;
      if (
        !data ||
        data.recipientId !== socket.userId ||
        data.appId !== socket.appId
      ) {
        callback({
          error: {
            type: ErrorTypes.BadRequest,
            message: `Could not find this notification.`,
          },
        });
        return;
      }
      const deleteResult = await stores.notifications.delete(data);
      if (!deleteResult.success) {
        callback({
          error: dbErrorToApiError(
            deleteResult.error,
            "Error deleting notification",
          ),
        });
        return;
      }
      callback({ message: `Deleted notification successfully` });
    },
  );
