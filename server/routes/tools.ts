import type { ServerConfig } from "../types/index.ts";
import express from "express";

import { authenticate } from "../middleware/auth.ts";
import {
  authorizeTool,
  deleteToolGrant,
  getToolClient,
  listToolGrants,
  revokeToolToken,
  toolToken,
} from "../controllers/tools.ts";

/** Tool grants: OAuth 2.1 for tools, and the user's list of them */
export const toolRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  // The tool's side: no login, the code, verifier or token is the proof
  router.get("/clients/:clientId", getToolClient());
  router.post("/token", toolToken(config));
  router.post("/revoke", revokeToolToken(config));
  // The user's side, from the dashboard (tool tokens refused)
  const auth = authenticate(config);
  router.post("/authorize", auth, authorizeTool(config));
  router.get("/grants", auth, listToolGrants(config));
  router.delete("/grants/:grantId", auth, deleteToolGrant(config));
  return router;
};
