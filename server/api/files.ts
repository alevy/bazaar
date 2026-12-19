import { collectionNames, getDbName } from "../db/names.ts";
import { mergeFilters } from "../db/filter/filter.ts";
import Joi from "joi";
import { filterSchema } from "../errors/validation.ts";
import { dbErrorToApiError, ErrorTypes } from "../errors/api.ts";
import type {
  FilesGetMetadataPayload,
  FilesGetUrlPayload,
  FilesListPayload,
  FilesDeletePayload,
  FilesUpdateMetadataPayload,
  FilesSubscribePathPayload,
} from "../types/payloads.ts";
import type { FilterObject } from "@bzr/bazaar-types";
import type { BazaarSocket } from "../types/index.ts";
import {
  DEFAULT_EXPIRES_IN,
  MAX_EXPIRES_IN,
  signFileToken,
} from "../utils/file-url.ts";
import { createHandler, createSubscriptionHandler } from "./handler-factory.ts";

// ---------------------------------------------------------------------------
// Joi schemas
// ---------------------------------------------------------------------------

const filesGetMetadataSchema = Joi.object<FilesGetMetadataPayload>({
  fileId: Joi.string().required(),
  ownerId: Joi.string(),
});

const filesGetUrlSchema = Joi.object<FilesGetUrlPayload>({
  fileId: Joi.string().required(),
  expiresIn: Joi.number().integer().min(1).max(MAX_EXPIRES_IN),
  ownerId: Joi.string(),
});

const filesListSchema = Joi.object<FilesListPayload>({
  path: Joi.string().allow(""),
  depth: Joi.string().valid("one", "all"),
  filter: filterSchema,
  ownerId: Joi.string(),
});

/** Custom data on a file. Small: it comes with every file listed. */
export const fileMetadataSchema = Joi.object()
  .unknown(true)
  .custom((value: unknown, helpers) =>
    JSON.stringify(value).length > 4096
      ? helpers.message({ custom: "must be at most 4 KB" })
      : value,
  );

const filesUpdateMetadataSchema = Joi.object<FilesUpdateMetadataPayload>({
  fileId: Joi.string().required(),
  metadata: fileMetadataSchema.required(),
  ownerId: Joi.string(),
});

const filesDeleteSchema = Joi.object<FilesDeletePayload>({
  fileId: Joi.string().required(),
  ownerId: Joi.string(),
});

const filesSubscribePathSchema = Joi.object<FilesSubscribePathPayload>({
  path: Joi.string().allow(""),
  depth: Joi.string().valid("one", "all"),
  filter: filterSchema,
  ownerId: Joi.string(),
});

// ---------------------------------------------------------------------------
// Shared options
// ---------------------------------------------------------------------------

const filesTarget = { collectionName: collectionNames.files };

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export const filesGetMetadata = createHandler<FilesGetMetadataPayload>(
  {
    schema: filesGetMetadataSchema,
    event: "files:getMetadata",
    permissionType: "read",
    permissionTarget: filesTarget,
  },
  async ({ value, appStores, callback }) => {
    const docResult = await appStores.files.getById(value.fileId);
    if (!docResult.success) {
      callback({ error: dbErrorToApiError(docResult.error) });
      return;
    }
    callback({ data: docResult.value });
  },
);

/**
 * This server as the caller reached it: with a context, the server that
 * keeps the owner's data.
 */
function reachedAt(socket: BazaarSocket): string {
  const { headers, secure } = socket.handshake;
  const forwarded = headers["x-forwarded-proto"]?.toString().split(",")[0];
  return `${forwarded ?? (secure ? "https" : "http")}://${headers.host ?? ""}`;
}

export const filesGetUrl = createHandler<FilesGetUrlPayload>(
  {
    schema: filesGetUrlSchema,
    event: "files:getUrl",
    permissionType: "read",
    permissionTarget: filesTarget,
  },
  async ({ value, socket, appStores, config, callback }) => {
    const { fileId, expiresIn = DEFAULT_EXPIRES_IN } = value;

    const docResult = await appStores.files.getById(fileId);
    if (!docResult.success) {
      callback({ error: dbErrorToApiError(docResult.error) });
      return;
    }
    if (!docResult.value) {
      callback({
        error: {
          type: ErrorTypes.FileDoesNotExist,
          message: "File not found",
        },
      });
      return;
    }

    const ownerId = value.ownerId ?? socket.userId;
    const token = signFileToken(
      {
        user: socket.userId,
        app: socket.appId,
        owner: ownerId,
        file: fileId,
        ...(socket.toolGrantId != null && { grant: socket.toolGrantId }),
      },
      expiresIn,
      config.jwtPrivateKey,
    );
    const query = new URLSearchParams({ ownerId, token });
    callback({
      data: `${reachedAt(socket)}/sdk-api/v1/files/${encodeURIComponent(fileId)}?${query.toString()}`,
    });
  },
);

export const filesList = createHandler<FilesListPayload>(
  {
    schema: filesListSchema,
    event: "files:list",
    permissionType: "read",
    permissionTarget: filesTarget,
  },
  async ({ value, appStores, callback }) => {
    const { path: dirPath = "", depth = "one", filter } = value;

    // Always fetch all files under the path (prefix match) so we can
    // derive subdirectories for depth "one".
    const pathFilter: Record<string, unknown> = dirPath
      ? { path: { $startsWith: dirPath } }
      : {};

    const merged = mergeFilters([
      pathFilter,
      filter as Record<string, unknown> | undefined,
    ]);

    const allResult = await appStores.files.getAll({
      filter: merged as FilterObject | undefined,
    });
    if (!allResult.success) {
      callback({ error: dbErrorToApiError(allResult.error) });
      return;
    }

    const allFiles = allResult.value;

    if (depth === "all") {
      // Return every file; directories are unnecessary since all paths are
      // already represented in the file list.
      callback({ data: { files: allFiles, directories: [] } });
    } else {
      // depth "one": return only immediate children as files, and derive
      // immediate subdirectory names from deeper files.
      const files: typeof allFiles = [];
      const dirSet = new Set<string>();

      for (const file of allFiles) {
        const filePath = (file as Record<string, unknown>).path as string;
        if (filePath === dirPath) {
          files.push(file);
        } else {
          const relative = filePath.slice(dirPath.length);
          const firstSlash = relative.indexOf("/");
          if (firstSlash >= 0) {
            dirSet.add(relative.slice(0, firstSlash + 1));
          }
        }
      }

      callback({
        data: { files, directories: [...dirSet].sort() },
      });
    }
  },
);

export const filesUpdateMetadata = createHandler<FilesUpdateMetadataPayload>(
  {
    schema: filesUpdateMetadataSchema,
    event: "files:updateMetadata",
    permissionType: "update",
    permissionTarget: filesTarget,
    checkStorageQuota: true,
  },
  async ({ value, db, appStores, callback }) => {
    const { fileId, metadata } = value;

    const docResult = await appStores.files.getById(fileId);
    if (!docResult.success) {
      callback({ error: dbErrorToApiError(docResult.error) });
      return;
    }
    if (!docResult.value) {
      callback({
        error: {
          type: ErrorTypes.FileDoesNotExist,
          message: "File not found",
        },
      });
      return;
    }

    const updated = { ...docResult.value, id: fileId, metadata };
    // Replaced, not merged: a key left out is gone
    const replaceResult = await db.replaceOne(collectionNames.files, updated);
    if (!replaceResult.success) {
      callback({ error: dbErrorToApiError(replaceResult.error) });
      return;
    }

    callback({ data: updated });
  },
);

export const filesDelete = createHandler<FilesDeletePayload>(
  {
    schema: filesDeleteSchema,
    event: "files:delete",
    permissionType: "delete",
    permissionTarget: filesTarget,
  },
  async ({ value, socket, appStores, config, callback }) => {
    const { fileId } = value;

    // Look up file and check permission filter
    const docResult = await appStores.files.getById(fileId);
    if (!docResult.success) {
      callback({ error: dbErrorToApiError(docResult.error) });
      return;
    }
    if (!docResult.value) {
      callback({ message: "File not found" });
      return;
    }

    // Delete blob
    const dbName = getDbName(value.ownerId ?? socket.userId, socket.appId);
    const blobKey = `${dbName}/${fileId}`;
    await config.blobStore.delete(blobKey);

    // Delete metadata
    const delResult = await appStores.files.delete(fileId);
    if (!delResult.success) {
      callback({ error: dbErrorToApiError(delResult.error) });
      return;
    }

    callback({ message: "Deleted" });
  },
);

export const filesSubscribePath =
  createSubscriptionHandler<FilesSubscribePathPayload>(
    {
      schema: filesSubscribePathSchema,
      event: "files:subscribePath",
      permissionType: "read",
      permissionTarget: filesTarget,
    },
    async ({ value, appStores }) => {
      const { path: dirPath = "", depth = "one", filter } = value;

      const pathFilter: Record<string, unknown> =
        depth === "one"
          ? { path: dirPath }
          : dirPath
            ? { path: { $startsWith: dirPath } }
            : {};

      const merged = mergeFilters([
        pathFilter,
        filter as Record<string, unknown> | undefined,
      ]);

      return appStores.files.subscribeAll({
        filter: merged as FilterObject | undefined,
      });
    },
  );
