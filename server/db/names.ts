// Type definitions now live in server/types/db.ts — re-export for consumers
export type {
  AnyDoc,
  SubscribeListener,
  CollectionDB,
  SubEntry,
  IndexDef,
} from "./collection/types.ts";
export type { DBFactory } from "./factory/types.ts";
export type { TableDB } from "./table/types.ts";

export const getDbName = function (userId: string, appId: string): string {
  return `${userId}_${appId}`;
};

export const getAppIdFromDb = function (dbName: string): string {
  return dbName.split("_")[1]!;
};

export const getOwnerIdFromDb = function (dbName: string): string {
  return dbName.split("_")[0]!;
};

export const isDbOwner = function (dbName: string, ownerId: string): boolean {
  return dbName.split("_")[0] === ownerId;
};

/**
 * The app DB belongs to the app's own team, whose ID is the app ID, so its
 * name is `{appId}_{appId}`. Only that team may write to it.
 */
export const isAppDb = function (ownerId: string, appId: string): boolean {
  return ownerId === appId;
};

export const reservedCollectionNamePrefix = "_";
export const metaCollectionNamePrefix = `${reservedCollectionNamePrefix}meta_`;

/** SQL table name prefix for collections (document-style). */
export const COLLECTION_PREFIX = "c$";
/** SQL table name prefix for schema-defined tables. */
export const TABLE_PREFIX = "t$";

/**
 * Check if a collection name is reserved.
 */
export const reservedCollectionName = (collectionName: string): boolean => {
  return collectionName.startsWith(reservedCollectionNamePrefix);
};

/**
 * Check if a collection name is a meta collection.
 */
export const metaCollectionName = (collectionName: string): boolean => {
  return collectionName.startsWith(metaCollectionNamePrefix);
};

export const collectionNames = {
  /**
   * Per app collections
   */

  // Meta names
  db: `${metaCollectionNamePrefix}db`, // This is a meta name for collections ops (create, list, drop)

  // Real tables
  permissions: `${reservedCollectionNamePrefix}permissions`,
  groups: `${reservedCollectionNamePrefix}groups`,
  tableMigrations: `${reservedCollectionNamePrefix}table_migrations`,
  files: `${reservedCollectionNamePrefix}files`,

  /**
   * Bazaar collections
   */

  // Account
  users: "users",
  teams: "teams",
  organizations: "organizations",
  handles: "handles",

  emails: "emails",

  // API related
  contacts: "contacts",
  connection_requests: "connection_requests",
  granted_permissions: "granted_permissions",
  links: "links",
  notifications: "notifications",
  notification_settings: "notification_settings",
  blocked_users: "blocked_users",
  push_subscriptions: "push_subscriptions",
  sent_emails: "sent_emails",

  products: "products", // recurring or one-time
  purchases: "purchases",
  api_usage: "api_usage",
  bytes_served: "bytes_served",

  // Email domains
  domains: "domains",

  // Apps & OAuth2
  apps: "apps", // called "clients" in OAuth2 speak
  app_authorizations: "app_authorizations", // Saved app authorizations and temporarily also holds authorization code
  sessions: "sessions", // Active tokens (and refresh_tokens)
  tool_grants: "tool_grants", // What a user let a tool (the CLI) do, with its tokens
} as const;

/** Table names in the separate audit database (SQL tables via TableDB). */
export const auditTableNames = {
  audit_logs: "audit_logs",
} as const;
