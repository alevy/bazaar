import {
  collectionInsertOne,
  collectionUpdateOne,
  collectionReplaceOne,
  collectionDeleteOne,
  collectionDeleteAll,
  collectionSubscribeOne,
  collectionSubscribeAll,
  collectionGetOne,
  collectionGetAll,
} from "../api/collection.ts";
import {
  collectionsCreate,
  collectionsDrop,
  collectionsList,
} from "../api/collections.ts";
import {
  linksCreate,
  linksDelete,
  linksList,
  linksSubscribe,
} from "../api/links.ts";
import { usersGet } from "../api/users.ts";
import {
  monetizationStatus,
  marketCanSell,
  productsCreate,
  productsDelete,
  productsList,
  productsUpdate,
  purchasesList,
  salesList,
} from "../api/market.ts";
import { contactsList, contactsSubscribe } from "../api/contacts.ts";
import { createContext, releaseContext, unsubscribe } from "../api/common.ts";
import {
  permissionsCreate,
  permissionsDelete,
  permissionsList,
} from "../api/permissions.ts";
import {
  grantedPermissionsDelete,
  grantedPermissionsList,
  grantedPermissionsSubscribe,
} from "../api/granted_permissions.ts";
import {
  notificationsCreate,
  notificationsDelete,
  notificationsHide,
  notificationsList,
  notificationsSubscribe,
} from "../api/notifications.ts";
import {
  pushKey,
  pushSubscribe,
  pushSubscribed,
  pushUnsubscribe,
} from "../api/push.ts";
import { organizationsGet, organizationsList } from "../api/organizations.ts";
import { teamsList } from "../api/teams.ts";
import {
  groupsAddMember,
  groupsCreate,
  groupsDelete,
  groupsGet,
  groupsList,
  groupsRemoveMember,
} from "../api/groups.ts";
import { emailSendMessage, emailSendCalendarInvite } from "../api/email.ts";
import { requestLimitError, ErrorTypes } from "../errors/api.ts";
import {
  tablesCreate,
  tablesDrop,
  tablesList,
  tablesDescribe,
  tablesAddColumn,
  tablesRemoveColumn,
  tablesRenameColumn,
  tablesAlterColumn,
} from "../api/tables.ts";
import {
  tableGetOne,
  tableGetAll,
  tableInsertOne,
  tableUpdateOne,
  tableReplaceOne,
  tableDeleteOne,
  tableDeleteAll,
  tableSubscribeOne,
  tableSubscribeAll,
} from "../api/table.ts";
import {
  filesGetMetadata,
  filesGetUrl,
  filesList,
  filesDelete,
  filesUpdateMetadata,
  filesSubscribePath,
} from "../api/files.ts";
import type {
  ServerConfig,
  BazaarSocket,
  ApiCallback,
} from "../types/index.ts";
import { categorizeSocketEvent } from "../audit/categories.ts";
import {
  toolEventMessage,
  toolEvents,
  toolReadOnlyMessage,
} from "../tools/events.ts";
import { toolTokenRefusal } from "../tools/grant-check.ts";
import { resolveAuditRetention } from "../audit/retention.ts";
import { apiLogger } from "../logger.ts";
import { socketEventsTotal } from "../metrics.ts";
import { apiCallOwner } from "../utils/api-usage.ts";

/** How long a socket's grant check holds for its next events */
const GRANT_CHECK_MS = 5_000;

export const ioEvents = function (config: ServerConfig) {
  return (socket: BazaarSocket) => {
    void socket.join(socket.userId);

    const events = new Set<string>();

    // A tool's app token: only its events (tools/events.ts), writes only
    // with data:write, and only while its grant holds. Ending a grant closes
    // its sockets; this catches what that misses. Asked at most every
    // GRANT_CHECK_MS, the first event always: the grant may be kept elsewhere
    if (socket.toolGrantId != null) {
      const grantId = socket.toolGrantId;
      let checkedAt = 0;
      socket.use((packet: unknown[], next: (err?: Error) => void) => {
        const event = packet[0];
        const callback = packet[2] as ApiCallback;
        if (typeof event !== "string") return;
        const refuse = (message: string) => {
          if (typeof callback === "function") {
            callback({ error: { type: ErrorTypes.NoPermission, message } });
          }
        };
        const kind = Object.hasOwn(toolEvents, event)
          ? toolEvents[event]
          : undefined;
        if (kind == null) return refuse(toolEventMessage(event));
        if (kind === "write" && socket.readOnly === true) {
          return refuse(toolReadOnlyMessage(event));
        }
        if (Date.now() - checkedAt < GRANT_CHECK_MS) return next();
        const now = Date.now();
        const failed = (err: unknown) => {
          apiLogger.error({ err, event }, "Couldn't check a tool's grant");
          if (typeof callback === "function") {
            callback({
              error: {
                type: ErrorTypes.Unspecified,
                message: "Internal error",
              },
            });
          }
        };
        void toolTokenRefusal(
          config.stores,
          grantId,
          socket.userId,
          socket.appId,
        ).then((refusal) => {
          // Not about the grant: the socket stays, the tool may try again
          if (!refusal.success) return failed(refusal.error);
          if (refusal.value == null) {
            checkedAt = now;
            return next();
          }
          refuse(refusal.value);
          socket.conn.close();
        }, failed);
      });
    }

    // Enforce request limits and collect stats
    socket.use((packet: unknown[], next: (err?: Error) => void) => {
      const event = packet[0];
      const callback = packet[2] as ApiCallback;

      // socket.io also allows numbers. We have no such event, and a throw in
      // this middleware exits the process
      if (typeof event !== "string") return;

      apiLogger.debug({ event }, "event received");

      // Event names come from the client, so unknown ones share a metric label
      // and a limit. Refused calls count for nothing.
      const known = events.has(event) ? event : "unknown";
      socketEventsTotal.inc({ event: known });
      const refusal =
        config.apiUsage?.checkMonth(socket.userId) ??
        config.watchdog.inc(known, socket.userId, socket.appId);
      if (refusal) {
        if (typeof callback === "function") {
          callback({ error: requestLimitError(refusal.message) });
        }
        return;
      }

      // Count the call once answered: its app DB is known only if it succeeded
      const apiUsage = config.apiUsage;
      if (apiUsage) {
        const count = (failed: boolean) =>
          apiUsage.record(
            socket.userId,
            socket.appId,
            apiCallOwner(event, socket.userId, packet[1], failed),
          );
        if (typeof callback === "function") {
          packet[2] = ((response: Parameters<ApiCallback>[0]) => {
            count(response?.error != null);
            callback(response);
          }) as ApiCallback;
        } else {
          count(true);
        }
      }

      next();
    });

    // Audit logging middleware — wraps callback to capture success/failure
    if (config.auditLog && config.auditLogger) {
      const auditLogger = config.auditLogger;
      const auditCategories = config.auditLog.categories;

      socket.use((packet: unknown[], next: (err?: Error) => void) => {
        const event = packet[0] as string;
        const payload = packet[1] as Record<string, unknown> | undefined;
        const originalCallback = packet[2] as ApiCallback;

        const category = categorizeSocketEvent(event);
        if (!category || !auditCategories.includes(category)) {
          next();
          return;
        }

        const bzSocket = socket as unknown as BazaarSocket;
        packet[2] = ((response: Parameters<ApiCallback>[0]) => {
          const success = !response.error;
          void resolveAuditRetention(
            config.stores,
            bzSocket.userId,
            payload?.ownerId as string | undefined,
          )
            .then((planInfo) => {
              if (!planInfo.shouldLog) return;
              auditLogger.log(
                {
                  actorId: bzSocket.userId,
                  appId: bzSocket.appId,
                  ownerId: payload?.ownerId as string | undefined,
                  orgId: planInfo.orgId,
                  source: "socket",
                  event,
                  category,
                  collectionName:
                    (payload?.collectionName as string) ??
                    (payload?.tableName as string),
                  docId: payload?.docId as string | undefined,
                  success,
                  errorType: response.error?.type?.toString(),
                  // Done by a tool (tools/index.ts), not the user's app
                  ...(bzSocket.toolGrantId != null && {
                    metadata: { toolGrantId: bzSocket.toolGrantId },
                  }),
                },
                planInfo.userRetentionDays,
              );
            })
            .catch(() => {});
          // Clients may leave out the ack. The call still gets its audit row.
          if (typeof originalCallback === "function") {
            originalCallback(response);
          }
        }) as ApiCallback;

        next();
      });
    }

    // A handler that throws answers with an error instead of crashing the
    // server (an unhandled rejection exits the process)
    const on = (
      event: string,
      handler: (this: BazaarSocket, ...args: never[]) => unknown,
    ) => {
      events.add(event);
      socket.on(event, async function (this: BazaarSocket, ...args: unknown[]) {
        try {
          await handler.apply(this, args as never[]);
        } catch (e) {
          apiLogger.error({ err: e, event }, "Socket handler threw");
          const callback = args.at(-1);
          if (typeof callback === "function") {
            (callback as ApiCallback)({
              error: {
                type: ErrorTypes.Unspecified,
                message: "Internal error",
              },
            });
          }
        }
      });
    };

    on("v1:createContext", createContext(config));
    on("v1:releaseContext", releaseContext(config));

    //
    // Collection API
    //

    on("v1:collection:getOne", collectionGetOne(config));
    on("v1:collection:getAll", collectionGetAll(config));
    on("v1:collection:insertOne", collectionInsertOne(config));
    on("v1:collection:updateOne", collectionUpdateOne(config));
    on("v1:collection:replaceOne", collectionReplaceOne(config));
    on("v1:collection:deleteOne", collectionDeleteOne(config));
    on("v1:collection:deleteAll", collectionDeleteAll(config));
    on("v1:collection:subscribeOne", collectionSubscribeOne(config));
    on("v1:collection:subscribeAll", collectionSubscribeAll(config));
    on("v1:collection:unsubscribe", unsubscribe);

    //
    // Collections API
    //

    on("v1:collections:create", collectionsCreate(config));
    on("v1:collections:drop", collectionsDrop(config));
    on("v1:collections:list", collectionsList(config));

    //
    // Permissions API
    //

    on("v1:permissions:create", permissionsCreate(config));
    on("v1:permissions:list", permissionsList(config));
    on("v1:permissions:delete", permissionsDelete(config));

    on("v1:links:create", linksCreate(config));
    on("v1:links:subscribe", linksSubscribe(config));
    on("v1:links:unsubscribe", unsubscribe);
    on("v1:links:list", linksList(config));
    on("v1:links:delete", linksDelete(config));

    on("v1:granted_permissions:list", grantedPermissionsList(config));
    on("v1:granted_permissions:subscribe", grantedPermissionsSubscribe(config));
    on("v1:granted_permissions:unsubscribe", unsubscribe);
    on("v1:granted_permissions:delete", grantedPermissionsDelete(config));

    on("v1:groups:get", groupsGet(config));
    on("v1:groups:list", groupsList(config));
    on("v1:groups:create", groupsCreate(config));
    on("v1:groups:addMember", groupsAddMember(config));
    on("v1:groups:removeMember", groupsRemoveMember(config));
    on("v1:groups:delete", groupsDelete(config));

    //
    // Notifications API
    //

    on("v1:notifications:create", notificationsCreate(config));
    on("v1:notifications:subscribe", notificationsSubscribe(config));
    on("v1:notifications:unsubscribe", unsubscribe);
    on("v1:notifications:list", notificationsList(config));
    on("v1:notifications:hide", notificationsHide(config));
    on("v1:notifications:delete", notificationsDelete(config));
    on("v1:push:key", pushKey(config));
    on("v1:push:subscribe", pushSubscribe(config));
    on("v1:push:subscribed", pushSubscribed(config));
    on("v1:push:unsubscribe", pushUnsubscribe(config));

    //
    // Social API
    //

    on("v1:users:get", usersGet(config));
    on("v1:contacts:list", contactsList(config));
    on("v1:contacts:subscribe", contactsSubscribe(config));
    on("v1:contacts:unsubscribe", unsubscribe);

    //
    // Organizations API
    //

    on("v1:organizations:get", organizationsGet(config));
    on("v1:organizations:list", organizationsList(config));
    on("v1:teams:list", teamsList(config));

    //
    // Email API
    //

    on("v1:email:sendMessage", emailSendMessage(config));
    on("v1:email:sendCalendarInvite", emailSendCalendarInvite(config));

    //
    // Market API
    //

    on("v1:products:create", productsCreate(config));
    on("v1:products:list", productsList(config));
    on("v1:products:update", productsUpdate(config));
    on("v1:products:delete", productsDelete(config));
    on("v1:purchases:list", purchasesList(config));
    on("v1:sales:list", salesList(config));
    on("v1:market:canSell", marketCanSell(config));
    // Deprecated: use market:canSell. For SDKs before bzr.market
    on("v1:monetization:status", monetizationStatus(config));

    //
    // Tables API (schema-defined)
    //

    // DDL
    on("v1:tables:create", tablesCreate(config));
    on("v1:tables:drop", tablesDrop(config));
    on("v1:tables:list", tablesList(config));
    on("v1:tables:describe", tablesDescribe(config));

    // Schema migrations
    on("v1:tables:addColumn", tablesAddColumn(config));
    on("v1:tables:removeColumn", tablesRemoveColumn(config));
    on("v1:tables:renameColumn", tablesRenameColumn(config));
    on("v1:tables:alterColumn", tablesAlterColumn(config));

    // Row CRUD
    on("v1:table:getOne", tableGetOne(config));
    on("v1:table:getAll", tableGetAll(config));
    on("v1:table:insertOne", tableInsertOne(config));
    on("v1:table:updateOne", tableUpdateOne(config));
    on("v1:table:replaceOne", tableReplaceOne(config));
    on("v1:table:deleteOne", tableDeleteOne(config));
    on("v1:table:deleteAll", tableDeleteAll(config));

    // Subscriptions
    on("v1:table:subscribeOne", tableSubscribeOne(config));
    on("v1:table:subscribeAll", tableSubscribeAll(config));
    on("v1:table:unsubscribe", unsubscribe);

    // Files (metadata, list, delete, subscribe)
    on("v1:files:getMetadata", filesGetMetadata(config));
    on("v1:files:getUrl", filesGetUrl(config));
    on("v1:files:list", filesList(config));
    on("v1:files:updateMetadata", filesUpdateMetadata(config));
    on("v1:files:delete", filesDelete(config));
    on("v1:files:subscribePath", filesSubscribePath(config));
    on("v1:files:unsubscribe", unsubscribe);

    //
    socket.on("disconnecting", async () => {
      // Close subscription cursors
      for (const subscriptionHandle in socket.changefeeds) {
        const cursor = socket.changefeeds[subscriptionHandle];
        if (cursor != null) {
          try {
            cursor.close();
          } catch (e) {
            apiLogger.error({ err: e }, "Closing cursor error on disconnect");
          }
          delete socket.changefeeds[subscriptionHandle];
        }
      }
      // Release all acquired DBs
      try {
        await config.appData.releaseAll(socket.id);
      } catch (e) {
        apiLogger.error({ err: e }, "Release DBs error on disconnect");
      }
    });
  };
};
