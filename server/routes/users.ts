import type { ServerConfig } from "../types/index.ts";
import express from "express";

import { authenticate } from "../middleware/auth.ts";
import {
  getMyself,
  updateMyself,
  getUser,
  findUser,
  getApiUsage,
  logoutEverywhere,
} from "../controllers/users.ts";

export const userRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  // The dashboard's onboarding guard reads the user to see what is missing.
  // Tools read it too: who the user is
  const onboarding = authenticate(config, {
    allowIncompleteProfile: true,
    tool: "identity",
  });
  const auth = authenticate(config);
  router.get("/", onboarding, getMyself(config));
  router.post("/logout-everywhere", auth, logoutEverywhere(config));
  router.put("/", auth, updateMyself(config)); // TODO Currently unused, allows name change
  router.post("/find", auth, findUser(config));
  router.get("/api-usage", auth, getApiUsage(config));
  router.get("/:userId", auth, getUser(config));

  return router;
};
