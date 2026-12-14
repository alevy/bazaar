import type { ServerConfig } from "../types/index.ts";
import express from "express";

import { authenticate } from "../middleware/auth.ts";
import { atOwner } from "../middleware/owner.ts";
import {
  addAdmin,
  createOrg,
  findOrg,
  getMyOrgs,
  getOrg,
  // getTeams,
  removeAdmin,
} from "../controllers/organizations.ts";
import {
  listOrgDatabases,
  downloadOrgDatabase,
} from "../controllers/databases.ts";
import { domainRouter } from "./domains.ts";

export const organizationRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  // Tools that read apps may read which orgs the user can create apps under
  router.get(
    "/",
    authenticate(config, { tool: "apps:read" }),
    getMyOrgs(config),
  );
  router.use(authenticate(config));
  router.post("/", createOrg(config));
  router.post("/find", findOrg(config));
  // Everything about one org
  router.use(
    "/:orgId",
    atOwner(config, (req) => req.params.orgId),
  );
  // TODO Will be used for the profile
  router.get("/:orgId", getOrg(config));

  // router.get("/:orgId/teams", getTeams(config));
  // TODO admin management is not currently implemented but will be used
  router.put("/:orgId/addAdmin", addAdmin(config));
  router.put("/:orgId/removeAdmin", removeAdmin(config));

  router.use("/:orgId/domains", domainRouter(config));
  router.get("/:orgId/databases", listOrgDatabases(config));
  router.get("/:orgId/databases/:databaseName", downloadOrgDatabase(config));

  return router;
};
