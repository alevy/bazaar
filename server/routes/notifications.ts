import type { ServerConfig } from "../types/index.ts";
import express from "express";

import { authenticate } from "../middleware/auth.ts";
import {
  getAllAppsSettings,
  getNotificationSettings,
  hideNotification,
  listNotifications,
  setAllAppsSettings,
  setNotificationSettings,
} from "../controllers/notifications.ts";

export const notificationRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  router.use(authenticate(config));
  router.get("/", listNotifications(config));
  router.get("/settings", getAllAppsSettings(config));
  router.put("/settings", setAllAppsSettings(config));
  router.get("/settings/:appId", getNotificationSettings(config));
  router.put("/settings/:appId", setNotificationSettings(config));
  router.put("/:notificationId", hideNotification(config));
  // router.delete("/:notificationId", deleteNotification(config));
  return router;
};
