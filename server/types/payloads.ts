/**
 * Socket.IO event payload types.
 *
 * Built from SDK types where possible. Each type describes the shape
 * that Joi validates at runtime; the generic on `validatePayload<T>()`
 * gives the validated value this compile-time type.
 */

import type {
  Prettify,
  FilterObject,
  OrderBy,
  PermissionsQuery,
  LinksQuery,
  GrantedPermissionsQuery,
  SharingNotification,
  EmailMessage,
  CalendarInvite,
  PermissionType,
  GranteeType,
  PermissionTemplate,
  NewPermissionGroup,
  ProductRepeatInterval,
  SendNotification,
  ColumnDef,
  ColumnChanges,
} from "@bzr/bazaar-types";

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

interface WithOwner {
  ownerId?: string;
}

// ---------------------------------------------------------------------------
// Common
// ---------------------------------------------------------------------------

export type CreateContextPayload = { ownerId: string };

// ---------------------------------------------------------------------------
// Collection CRUD
// ---------------------------------------------------------------------------

export type CollectionGetOnePayload = Prettify<
  WithOwner & { collectionName: string; docId: string }
>;

export type CollectionGetAllPayload = Prettify<
  WithOwner & {
    collectionName: string;
    orderBy?: OrderBy;
    startOffset?: number;
    endOffset?: number;
    filter?: FilterObject;
  }
>;

export type CollectionSubscribeOnePayload = Prettify<
  WithOwner & { collectionName: string; docId: string }
>;

export type CollectionSubscribeAllPayload = Prettify<
  WithOwner & { collectionName: string; filter?: FilterObject }
>;

export type CollectionInsertOnePayload = Prettify<
  WithOwner & { collectionName: string; doc: Record<string, unknown> }
>;

export type CollectionUpdateOnePayload = Prettify<
  WithOwner & {
    collectionName: string;
    docId: string;
    doc: Record<string, unknown>;
  }
>;

export type CollectionReplaceOnePayload = CollectionUpdateOnePayload;

export type CollectionDeleteOnePayload = Prettify<
  WithOwner & { collectionName: string; docId: string }
>;

export type CollectionDeleteAllPayload = Prettify<
  WithOwner & { collectionName: string; filter?: FilterObject }
>;

// ---------------------------------------------------------------------------
// Collections DDL
// ---------------------------------------------------------------------------

export type CollectionsCreatePayload = Prettify<
  WithOwner & { collectionName: string }
>;

export type CollectionsDropPayload = CollectionsCreatePayload;

export type CollectionsListPayload = WithOwner;

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

export type PermissionsListPayload = Prettify<
  WithOwner & { query?: PermissionsQuery }
>;

export type PermissionsCreatePayload = Prettify<
  WithOwner & {
    permission: {
      collectionName?: string;
      tableName?: string;
      granteeType: GranteeType;
      granteeId?: string;
      types: PermissionType[];
      filter?: FilterObject;
    };
    notification?: SharingNotification;
  }
>;

export type PermissionsDeletePayload = Prettify<
  WithOwner & { permissionId: string }
>;

// ---------------------------------------------------------------------------
// Granted Permissions
// ---------------------------------------------------------------------------

export type GrantedPermissionsListPayload = Prettify<
  WithOwner & {
    query?: GrantedPermissionsQuery;
    /**
     * Legacy bazaar-js sent the query object as the payload. `collectionName`
     * and `type` at the top level are folded into `query` when that nested
     * field is absent. Top-level `ownerId` stays the grantee context.
     */
    collectionName?: string;
    type?: PermissionType;
  }
>;

export type GrantedPermissionsSubscribePayload = GrantedPermissionsListPayload;

export type GrantedPermissionsDeletePayload = Prettify<
  WithOwner & { grantedPermissionId: string }
>;

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export type LinksListPayload = Prettify<WithOwner & { query?: LinksQuery }>;

export type LinksSubscribePayload = LinksListPayload;

export type LinksCreatePayload = Prettify<
  WithOwner & {
    permission: PermissionTemplate;
    description?: string;
    limit?: number;
  }
>;

export type LinksDeletePayload = { linkId: string };

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export type GroupsGetPayload = Prettify<WithOwner & { groupId: string }>;

export type GroupsListPayload = WithOwner;

export type GroupsCreatePayload = Prettify<
  WithOwner & { group: NewPermissionGroup }
>;

export type GroupsAddMemberPayload = Prettify<
  WithOwner & { groupId: string; userId: string }
>;

export type GroupsRemoveMemberPayload = GroupsAddMemberPayload;

export type GroupsDeletePayload = GroupsGetPayload;

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export type NotificationsListPayload = {
  senderId?: string;
  includeHidden?: boolean;
  startTs?: Date;
  endTs?: Date;
};

export type NotificationsSubscribePayload = NotificationsListPayload;

export type NotificationsCreatePayload = {
  recipientId: string;
  message: string;
  path?: string;
  push?: boolean;
  sendMessage?: SendNotification;
};

export type NotificationsHidePayload = { notificationId: string };

export type NotificationsDeletePayload = NotificationsHidePayload;

export type PushSubscribePayload = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type PushUnsubscribePayload = { endpoint: string };

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export type UsersGetPayload = {
  userId?: string;
  handle?: string;
};

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export type TeamsListPayload = {
  type?: "org" | "user";
};

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

export type OrganizationsGetPayload = {
  orgId?: string;
  handle?: string;
};

// organizationsList has no meaningful payload

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

export type EmailSendMessagePayload = EmailMessage;

export type EmailSendCalendarInvitePayload = CalendarInvite;

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

export type ProductsCreatePayload = Prettify<
  WithOwner & {
    product: {
      name: string;
      costInCents: number;
      repeatInterval: ProductRepeatInterval;
      description?: string;
      group?: string;
    };
  }
>;

export type ProductsListPayload = {
  sellerId?: string;
  group?: string;
};

export type ProductsDeletePayload = Prettify<WithOwner & { productId: string }>;

export type ProductsUpdatePayload = Prettify<
  WithOwner & {
    productId: string;
    product: { name?: string; description?: string };
  }
>;

export type SalesListPayload = {
  group?: string;
  sellerId?: string;
};

export type MarketSellerPayload = {
  sellerId?: string;
};

export type PurchasesListPayload = {
  type?: string;
};

// ---------------------------------------------------------------------------
// Tables DDL
// ---------------------------------------------------------------------------

export type TablesCreatePayload = Prettify<
  WithOwner & {
    tableName: string;
    columns: ColumnDef[];
  }
>;

export type TablesDropPayload = Prettify<WithOwner & { tableName: string }>;

export type TablesListPayload = WithOwner;

export type TablesDescribePayload = Prettify<WithOwner & { tableName: string }>;

// ---------------------------------------------------------------------------
// Tables Schema Migrations
// ---------------------------------------------------------------------------

export type TablesAddColumnPayload = Prettify<
  WithOwner & {
    tableName: string;
    column: ColumnDef;
  }
>;

export type TablesRemoveColumnPayload = Prettify<
  WithOwner & { tableName: string; columnName: string }
>;

export type TablesRenameColumnPayload = Prettify<
  WithOwner & { tableName: string; oldName: string; newName: string }
>;

export type TablesAlterColumnPayload = Prettify<
  WithOwner & {
    tableName: string;
    columnName: string;
    changes: ColumnChanges;
  }
>;

// ---------------------------------------------------------------------------
// Table Row CRUD
// ---------------------------------------------------------------------------

export type TableGetOnePayload = Prettify<
  WithOwner & { tableName: string; rowId: string }
>;

export type TableGetAllPayload = Prettify<
  WithOwner & {
    tableName: string;
    select?: string[];
    orderBy?: OrderBy;
    startOffset?: number;
    endOffset?: number;
    limit?: number;
    filter?: FilterObject;
  }
>;

export type TableSubscribeOnePayload = Prettify<
  WithOwner & { tableName: string; rowId: string }
>;

export type TableSubscribeAllPayload = Prettify<
  WithOwner & { tableName: string; filter?: FilterObject }
>;

export type TableInsertOnePayload = Prettify<
  WithOwner & { tableName: string; row: Record<string, unknown> }
>;

export type TableUpdateOnePayload = Prettify<
  WithOwner & {
    tableName: string;
    rowId: string;
    row: Record<string, unknown>;
  }
>;

export type TableReplaceOnePayload = TableUpdateOnePayload;

export type TableDeleteOnePayload = Prettify<
  WithOwner & { tableName: string; rowId: string }
>;

export type TableDeleteAllPayload = Prettify<
  WithOwner & { tableName: string; filter?: FilterObject }
>;

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export type FilesGetMetadataPayload = Prettify<WithOwner & { fileId: string }>;

export type FilesGetUrlPayload = Prettify<
  WithOwner & { fileId: string; expiresIn?: number }
>;

export type FilesListPayload = Prettify<
  WithOwner & {
    path?: string;
    depth?: "one" | "all";
    filter?: FilterObject;
  }
>;

export interface FilesUpdateMetadataPayload {
  fileId: string;
  metadata: Record<string, unknown>;
  ownerId?: string;
}

export type FilesDeletePayload = Prettify<WithOwner & { fileId: string }>;

export type FilesSubscribePathPayload = Prettify<
  WithOwner & {
    path?: string;
    depth?: "one" | "all";
    filter?: FilterObject;
  }
>;
