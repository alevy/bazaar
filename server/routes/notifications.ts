import type { ServerConfig } from "../types/index.ts";
import express from "express";

import { authenticate } from "../middleware/auth.ts";
import {
  getNotificationSettings,
  hideAppNotifications,
  hideNotification,
  blockUser,
  listBlockedUsers,
  unblockUser,
  listNotifications,
  setNotificationSettings,
} from "../controllers/notifications.ts";

export const notificationRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  router.use(authenticate(config));
  router.get("/", listNotifications(config));
  router.put("/", hideAppNotifications(config));
  // Before "/:notificationId"
  router.get("/settings", getNotificationSettings(config));
  router.put("/settings", setNotificationSettings(config));
  router.get("/settings/:appId", getNotificationSettings(config));
  router.put("/settings/:appId", setNotificationSettings(config));
  router.get("/blocked", listBlockedUsers(config));
  router.put("/blocked/:userId", blockUser(config));
  router.delete("/blocked/:userId", unblockUser(config));
  router.put("/:notificationId", hideNotification(config));
  // router.delete("/:notificationId", deleteNotification(config));
  return router;
};
