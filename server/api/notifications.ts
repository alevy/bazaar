import Joi from "joi";
import { reaches } from "../utils/related.ts";
import { uuidv4 } from "uuidv7";

import { ErrorTypes, dbErrorToApiError } from "../errors/api.ts";
import { sendNotificationValidation } from "../errors/validation.ts";
import { sendNotificationEmails } from "../utils/notification-emails.ts";
import { pushNotification } from "../push/deliver.ts";
import type { FilterObject } from "@bzr/bazaar-types";
import type {
  NotificationsListPayload,
  NotificationsSubscribePayload,
  NotificationsCreatePayload,
  NotificationsHidePayload,
  NotificationsDeletePayload,
} from "../types/payloads.ts";
import {
  createBazaarHandler,
  refuseOverSubscriptionCap,
} from "./handler-factory.ts";

const notificationsListSchema = Joi.object({
  senderId: Joi.string(),
  includeHidden: Joi.boolean().default(false),
  startTs: Joi.date(),
  endTs: Joi.date(),
});

const notificationsCreateSchema = Joi.object({
  recipientId: Joi.string().required(),
  message: Joi.string().max(250).required(),
  // A path on the app's origin, e.g. "/chats/42": what a click opens. No
  // "//" or "/\", nor whitespace browsers strip to get one: another site
  path: Joi.string()
    .max(500)
    .pattern(/^\/(?![/\\])\S*$/),
  push: Joi.boolean(),
  // Emails the recipient; from SDKs before `push`, gone from the SDK
  sendMessage: sendNotificationValidation,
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
    filter.ts = {
      ...(startTs ? { $ge: startTs.toISOString() } : {}),
      ...(endTs ? { $le: endTs.toISOString() } : {}),
    };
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
      const { recipientId, message, path, push, sendMessage } = value;
      const created = { message: "Created notification successfully" };

      const getUserResult = await stores.users.getById(recipientId);
      if (!getUserResult.success) {
        callback({
          error: dbErrorToApiError(getUserResult.error, "Error getting user"),
        });
        return;
      }
      if (!getUserResult.value) {
        callback({
          error: {
            type: ErrorTypes.UserDoesNotExist,
            message: `User with this ID does not exist.`,
          },
        });
        return;
      }

      // Dropped, with the same reply, so the sender can't tell
      if (!(await reaches(stores, socket.userId, socket.appId, recipientId))) {
        callback(created);
        return;
      }

      // Stored with the recipient
      const notification = {
        recipientId,
        appId: socket.appId,
        senderId: socket.userId,
        message,
        ts: new Date(),
        hidden: false,
        ...(path != null ? { path } : {}),
      };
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
      if (push !== false) {
        await pushNotification(
          config,
          { ...notification, id: insertResult.value },
          socket.userId,
        );
      }
      if (sendMessage != null) {
        await sendNotificationEmails({
          stores,
          config,
          appId: socket.appId,
          callerId: socket.userId,
          userIds: [recipientId],
          sendMessage,
          subject: "You have got a new notification",
          message,
        });
      }
      callback(created);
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
