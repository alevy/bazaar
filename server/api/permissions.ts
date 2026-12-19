import Joi from "joi";

import { collectionNames } from "../db/names.ts";
import { ErrorTypes, dbErrorToApiError } from "../errors/api.ts";
import {
  permissionTypeValidation,
  appPathValidation,
  sendNotificationValidation,
  granteeTypeValidation,
  filterSchema,
} from "../errors/validation.ts";
import type {
  PermissionsListPayload,
  PermissionsCreatePayload,
  PermissionsDeletePayload,
} from "../types/payloads.ts";
import type { FilterObject } from "@bzr/bazaar-types";
import { GranteeType } from "@bzr/bazaar-types";
import { createHandler } from "./handler-factory.ts";
import {
  notifies,
  notifyPermissionGranted,
} from "../utils/permission-notifications.ts";
import { toolNotifyMessage } from "../tools/events.ts";
import type { TeamRecord } from "../types/db-records.ts";

// ---------------------------------------------------------------------------
// Joi schemas
// ---------------------------------------------------------------------------

const permissionsListSchema = Joi.object<PermissionsListPayload>({
  query: Joi.object({
    collectionName: Joi.string(),
    tableName: Joi.string(),
    granteeType: granteeTypeValidation,
    granteeId: Joi.string(),
    type: permissionTypeValidation,
  }),
  ownerId: Joi.string(),
});

const permissionsCreateSchema = Joi.object<PermissionsCreatePayload>({
  permission: Joi.object({
    collectionName: Joi.string(),
    tableName: Joi.string(),
    granteeType: granteeTypeValidation.required(),
    granteeId: Joi.string(),
    types: Joi.array().items(permissionTypeValidation).required(),
    filter: filterSchema,
  }).xor("collectionName", "tableName"),
  notification: Joi.object({
    message: Joi.string().max(250),
    path: appPathValidation,
    push: Joi.boolean(),
    // Deprecated; always sent by SDKs before `path` and `push`. `sendMessage`
    // no longer emails
    createNotification: Joi.boolean(),
    sendMessage: sendNotificationValidation,
  }),
  ownerId: Joi.string(),
});

const permissionsDeleteSchema = Joi.object<PermissionsDeletePayload>({
  permissionId: Joi.string().required(),
  ownerId: Joi.string(),
});

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

const permissionsTarget = { collectionName: collectionNames.permissions };

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export const permissionsList = createHandler<PermissionsListPayload>(
  {
    schema: permissionsListSchema,
    event: "permissions:list",
    permissionType: "read",
    permissionTarget: permissionsTarget,
  },
  async ({ value, appStores, callback }) => {
    const { query = {} } = value;
    const { collectionName, granteeType, granteeId, type } = query;
    const tableName = (query as Record<string, unknown>).tableName as
      string | undefined;

    const filter: FilterObject = {};
    if (collectionName != null && collectionName !== "") {
      filter.collectionName = collectionName;
    }
    if (tableName != null && tableName !== "") {
      filter.tableName = tableName;
    }
    if (granteeType != null) {
      filter.granteeType = granteeType;
    }
    if (granteeId != null && granteeId !== "") {
      filter.granteeId = granteeId;
    }
    if (type != null) {
      filter.types = { $contains: type };
    }

    const getResult = await appStores.permissions.getAll({ filter });
    if (!getResult.success) {
      callback({
        error: dbErrorToApiError(getResult.error, "Error listing permissions"),
      });
      return;
    }
    callback({ data: getResult.value });
  },
);

export const permissionsCreate = createHandler<PermissionsCreatePayload>(
  {
    schema: permissionsCreateSchema,
    event: "permissions:create",
    permissionType: "insert",
    permissionTarget: permissionsTarget,
  },
  async ({ value, socket, appStores, stores, config, callback }) => {
    let { permission, ownerId } = value;
    const { notification } = value;
    if (socket.toolGrantId != null && notifies(notification)) {
      callback({
        error: { type: ErrorTypes.NoPermission, message: toolNotifyMessage },
      });
      return;
    }

    // Build permission doc
    const p: Record<string, unknown> = {
      granteeType: permission.granteeType,
      types: permission.types,
      filter: permission.filter || {},
    };
    if (permission.collectionName != null) {
      p.collectionName = permission.collectionName;
    } else {
      p.tableName = (permission as Record<string, unknown>).tableName;
    }
    if (permission.granteeId != null && permission.granteeId !== "") {
      p.granteeId = permission.granteeId;
    }

    // Validate grantee exists (for user/team/org)
    const realGrantee =
      permission.granteeType === GranteeType.USER ||
      permission.granteeType === GranteeType.ORG ||
      permission.granteeType === GranteeType.TEAM;
    let grantee: Pick<TeamRecord, "admins" | "members"> | null = null;
    if (realGrantee) {
      // Wherever it lives; a user's primary team has their ID
      const granteeResult = await stores.teams.getMany([permission.granteeId!]);
      if (!granteeResult.success) {
        callback({
          error: dbErrorToApiError(
            granteeResult.error,
            "Error looking up grantee",
          ),
        });
        return;
      }
      grantee = granteeResult.value.get(permission.granteeId!) ?? null;
      if (!grantee) {
        callback({
          error: {
            type: ErrorTypes.TeamDoesNotExist,
            message: `Grantee with this ID does not exist.`,
          },
        });
        return;
      }
    }

    // Insert permission
    const insertResult = await appStores.permissions.insert(p);
    if (!insertResult.success) {
      callback({
        error: dbErrorToApiError(
          insertResult.error,
          "Error creating permission",
        ),
      });
      return;
    }
    p.id = insertResult.value;

    // Track granted permission + notify
    if (realGrantee) {
      if (ownerId == null || ownerId === "") {
        ownerId = socket.userId;
      }
      // Stored with the grantee
      const grantInsertResult = await stores.grantedPermissions.insert({
        granteeId: p.granteeId as string,
        ownerId: ownerId,
        appId: socket.appId,
        permissionId: p.id as string,
      });
      if (!grantInsertResult.success) {
        callback({
          error: dbErrorToApiError(
            grantInsertResult.error,
            "Error creating granted permission",
          ),
        });
        return;
      }

      if (notification) {
        await notifyPermissionGranted({
          stores,
          config,
          ownerId,
          appId: socket.appId,
          callerId: socket.userId,
          grantee: grantee!,
          notification,
        });
      }
    }
    callback({ id: p.id as string });
  },
);

export const permissionsDelete = createHandler<PermissionsDeletePayload>(
  {
    schema: permissionsDeleteSchema,
    event: "permissions:delete",
    permissionType: "delete",
    permissionTarget: permissionsTarget,
  },
  async ({ value, socket, appStores, stores, callback }) => {
    let { permissionId, ownerId } = value;

    // Verify the permission exists and is accessible under the scoped store
    const existingResult = await appStores.permissions.getById(permissionId);
    if (!existingResult.success) {
      callback({
        error: dbErrorToApiError(existingResult.error, "Permission denied"),
      });
      return;
    }
    if (!existingResult.value) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "Permission does not exist",
        },
      });
      return;
    }

    if (ownerId == null || ownerId === "") {
      ownerId = socket.userId;
    }
    // delete all associated granted permissions, stored with the grantee
    const granteeId = existingResult.value.granteeId;
    const grant = { ownerId, appId: socket.appId, permissionId };
    const deleteGrantedResult =
      granteeId != null && granteeId !== ""
        ? await stores.grantedPermissions.deleteOf(granteeId, grant)
        : await stores.grantedPermissions.deleteEverywhere(grant);
    if (!deleteGrantedResult.success) {
      callback({
        error: dbErrorToApiError(
          deleteGrantedResult.error,
          "Error deleting granted permissions",
        ),
      });
      return;
    }

    // delete permission
    const deleteResult = await appStores.permissions.delete(permissionId);
    if (!deleteResult.success) {
      callback({
        error: dbErrorToApiError(
          deleteResult.error,
          "Error deleting permission",
        ),
      });
      return;
    }
    callback({ message: `Permission deleted` });
  },
);
