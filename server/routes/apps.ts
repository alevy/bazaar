import type { ServerConfig } from "../types/index.ts";
import express from "express";
import multer from "multer";

import { authenticate } from "../middleware/auth.ts";
import { uploadErrorsAre400 } from "../middleware/error.ts";
import {
  listApps,
  createApp,
  getApp,
  updateApp,
  deleteApp,
  transferApp,
  listAppTransferTargets,
} from "../controllers/apps.ts";
import {
  MAX_ICON_BYTES,
  deleteListingIcon,
  putListingIcon,
  updateListing,
} from "../controllers/listings.ts";

const iconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ICON_BYTES },
});

export const appRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  // What tool tokens may do with apps; the rest below refuses them
  const read = authenticate(config, { tool: "apps:read" });
  const write = authenticate(config, { tool: "apps:write" });
  router.get("/", read, listApps(config));
  router.post("/", write, createApp(config));
  router.get("/:appId", read, getApp(config));
  router.put("/:appId", write, updateApp(config));
  router.delete("/:appId", write, deleteApp(config));
  router.use(authenticate(config));
  router.get("/:appId/transfer", listAppTransferTargets(config));
  router.post("/:appId/transfer", transferApp(config));
  router.put("/:appId/listing", updateListing(config));
  router.put(
    "/:appId/listing/icon",
    uploadErrorsAre400(iconUpload.single("icon")),
    putListingIcon(config),
  );
  router.delete("/:appId/listing/icon", deleteListingIcon(config));
  router.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({ message: "The icon can be at most 256 KB" });
        return;
      }
      next(err);
    },
  );
  return router;
};
