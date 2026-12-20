/**
 * Database record types for all collections.
 */

import type { FilterObject } from "@bzr/bazaar-types";
import type { AppSelection } from "../tools/index.ts";
import {
  GranteeType,
  PermissionType,
  ProductRepeatInterval,
  PurchaseType,
} from "@bzr/bazaar-types";

/** Storage users and orgs use, counted by the hourly space check */
export interface UsageFields {
  dbStorageUsedBytes?: number;
  blobStorageUsedBytes?: number;
  /** Used by DBs of apps this user/org owns, counted against the app pool */
  appDbStorageUsedBytes?: number;
  appBlobStorageUsedBytes?: number;
}

/** users */
export interface UserRecord extends UsageFields {
  id: string;
  email: string;
  handle?: string;
  name?: string;
  createdAt: string | Date;
  emailVerified: boolean;
  lastLogin?: string | Date;
  workosUserId?: string;
  authProvider?: string;
  /** Login JWTs carry it (`ver`); raising it logs out every one issued before */
  tokenVersion?: number;
}

/** teams: a team owns an app, can be personal or can have multiple users */
export interface TeamRecord {
  id: string;
  name: string;
  ownerType: "user" | "org";
  /** The one that pays. Can be user or org ID, depending on type. */
  ownerId: string;
  /** `app`: the team of an app, its ID is the app ID (see `isAppDb`) */
  kind?: "app";
  /** True for primary personal/org teams (cannot modify primary personal teams) */
  primary: boolean;
  /** can manage collections & permissions & collection data */
  admins: string[];
  /** can manage collections & permissions */
  members: string[];
  requests: string[];
  invites: string[];
  createdAt: string | Date;
  dbStorageUsedBytes?: number;
  blobStorageUsedBytes?: number;
}

/** domains: verified sending domains for organizations */
export interface DomainRecord {
  id: string;
  orgId: string;
  domain: string;
  providerDomainId: string;
  verified: boolean;
  authenticated: boolean;
  dnsRecords: import("../email/types.ts").DnsRecord[];
  verifiedAt?: string;
  createdAt: string;
}

/** handles: one row per user or org handle, so a handle can't be taken twice */
export interface HandleRecord {
  /** The handle */
  id: string;
  ownerId: string;
  ownerType: "user" | "org";
}

/** emails: one row per user email */
export interface EmailRecord {
  /** `emailKey` of the email */
  id: string;
  userId: string;
}

/** organizations */
export interface Organization extends UsageFields {
  id: string;
  name: string;
  handle: string;
  admins: string[];
  createdAt: string | Date;
}

/** apps */
export interface App {
  id: string;
  /** A user, or an org when `ownerType` is `org` */
  ownerId: string;
  /** Omitted means `user` */
  ownerType?: "user" | "org";
  name: string;
  url: string;
  redirectUris: string[];
  /** App owner's share of each sale made in the app, 0 to `maxAppFeePercent` */
  feePercent?: number;
  deletedAt?: Date;
  originalOwner?: string;
  /** Shown on the owner's public profile while `listed` and the owner pays */
  listing?: AppListing;
}

export interface AppListing {
  listed: boolean;
  /** At most 80 characters */
  tagline?: string;
  /** Public URL of the icon (`/api/v1/listings/...`), on the host that stored it */
  iconUrl?: string;
}

/** contacts */
export interface Contact {
  id: string;
  userId: string;
  contactUserId: string;
  /** flag to signal if contact is connected (you are trusted by this contact) */
  connected: boolean;
  request?: ConnectionRequest;
  name?: string;
  handle?: string;
  error?: string;
}

/** connection_requests */
export interface ConnectionRequest {
  id: string;
  userId: string;
  contactUserId: string;
  name?: string;
  handle?: string;
  error?: string;
}

/** granted_permissions: {id, granteeId, ownerId, appId, permissionId} */
export interface GrantedPermissionRecord {
  id: string;
  granteeId: string;
  ownerId: string;
  appId: string;
  permissionId: string;
  permission?: PermissionRecord;
}

/** Base fields shared by all permission records */
interface PermissionRecordBase {
  id: string;
  granteeType: GranteeType;
  granteeId?: string;
  types: PermissionType[];
  filter?: FilterObject;
  [key: string]: unknown;
}

/** _permissions (per-app): either collectionName or tableName, plus grantee/types/filter */
export type PermissionRecord =
  | (PermissionRecordBase & { collectionName: string; tableName?: undefined })
  | (PermissionRecordBase & { tableName: string; collectionName?: undefined });

/** _groups (per-app): {id, label, members} */
export interface GroupRecord {
  id: string;
  label: string;
  members: string[];
  [key: string]: unknown;
}

/** links: {id, ownerId, appId, permission, description, limit, users} */
export interface LinkRecord {
  id: string;
  ownerId: string;
  appId: string;
  permission: PermissionRecord;
  description: string;
  limit: number;
  users: string[];
  type?: string;
}

/** notifications: indexed on recipientId and [recipientId, appId] */
export interface NotificationRecord {
  id: string;
  recipientId: string;
  appId: string;
  senderId: string;
  message: string;
  ts: Date;
  hidden: boolean;
  /** Path in the app a click opens */
  path?: string;
}

/**
 * notification_settings: which pushes a recipient takes, for an app or (appId
 * `allApps`) for all of them. No row: all
 */
export interface NotificationSettingsRecord {
  id: string;
  userId: string;
  appId: string;
  push: boolean;
  /** From connected contacts (`utils/related.ts`) */
  fromContacts: boolean;
  /** From people in a team or org with the recipient */
  fromTeams: boolean;
  /** From everyone else: other users of the app */
  fromOthers: boolean;
}

/** blocked_users: a user whose notifications `userId` doesn't get */
export interface BlockedUserRecord {
  id: string;
  userId: string;
  blockedId: string;
}

/** push_subscriptions: a user's device that gets an app's pushes */
export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  appId: string;
  /** The session that subscribed it; the device goes when that is ended */
  sessionId?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  /** The VAPID public key it was subscribed with */
  serverKey: string;
  createdAt: Date;
}

/** products: indexed on sellerId and [sellerId, appId] */
export interface ProductRecord {
  id: string;
  sellerId: string;
  appId: string;
  name: string;
  costInCents: number;
  /** ISO code, lowercase. Legacy rows: `usd` */
  currency: string;
  repeatInterval: ProductRepeatInterval;
  description: string;
  group: string;
  active: boolean;
  purchases?: PurchaseRecord[];
}

/** purchases: indexed on buyerId, productId, [buyerId, appId], [productId, buyerId] */
export interface PurchaseRecord {
  id: string;
  productId: string;
  buyerId: string;
  appId: string;
  type: PurchaseType;
  status: string;
  nextInvoice?: Date;
  canceled?: boolean;
}

/** bytes_served: file bytes a user downloaded in a month, per app and data owner */
export interface BytesServedRecord {
  id: string;
  /** Who downloaded. Unset in rows from before downloads counted against the downloader */
  userId?: string | null;
  /** Owner (team ID) of the app DB */
  ownerId: string;
  /** `YYYY-MM`, UTC */
  month: string;
  appId: string;
  bytes: number;
}

/** api_usage: a user's API calls in a month, per app and data owner */
export interface ApiUsageRecord {
  id: string;
  userId: string;
  /** `YYYY-MM`, UTC */
  month: string;
  appId: string;
  /** Owner (team ID) of the app DB the calls used. Unset: calls that used no app DB, or failed */
  ownerId?: string | null;
  count: number;
  /** When calls were last added; unset in rows from before it was tracked */
  lastAt?: Date;
}

/** app_authorizations: {id, appId, userId, scopes, redirectUri, authorizationCode, expiresAt} */
export interface AppAuthRecord {
  id: string;
  appId: string;
  userId: string;
  /** The code's fields are null once the code is used */
  userIp?: string | null;
  scopes?: string[];
  /** OAuth2 scopes (the library passes arrays) */
  scope?: string[];
  redirectUri?: string | null;
  authorizationCode?: string | null;
  codeChallenge?: string | null;
  codeChallengeMethod?: string | null;
  expiresAt?: Date | null;
}

/** sessions: an app login. Tokens are never stored, only their SHA-256 */
export interface SessionRecord {
  id: string;
  appId: string;
  userId: string;
  accessTokenHash: string;
  refreshTokenHash?: string;
  accessTokenExpiresAt?: Date;
  refreshTokenExpiresAt?: Date;
  scope?: string[];
  userIp?: string;
  created?: Date;
  /** Swapped for by a tool: the grant, checked on every use */
  toolGrantId?: string;
  /** A tool's with `data:read` only: socket reads only */
  readOnly?: boolean;
}

/**
 * What a user let a tool (the CLI, MCP clients) do: scopes, until
 * when. Holds the hashes of its current tokens, never the tokens. Created
 * pending on consent (code only); the code exchange gives it its tokens.
 */
export interface ToolGrantRecord {
  id: string;
  userId: string;
  /** A built-in tool client (`toolClients` in `server/tools/index.ts`), or a metadata document URL (CIMD) */
  clientId: string;
  scopes: string[];
  /** The apps it reaches; absent: all the user's, new ones too */
  apps?: AppSelection;
  /** What the tokens are for (RFC 8707 `resource`); the server's URL */
  resource?: string;
  /** Pending: the code's hash, PKCE challenge and redirect URI */
  codeHash?: string;
  codeChallenge?: string;
  redirectUri?: string;
  accessTokenHash?: string;
  accessTokenExpiresAt?: Date;
  refreshTokenHash?: string;
  refreshTokenExpiresAt?: Date;
  /** The refresh token before the last rotation: seen again = leaked */
  previousRefreshTokenHash?: string;
  /** Pending: the code's expiry. Then: the grant's, however often refreshed */
  expiresAt: Date;
  createdAt: Date;
  lastUsedAt?: Date;
  lastUsedIp?: string;
}

// ---------------------------------------------------------------------------
// Tables (schema-defined structured data)
// ---------------------------------------------------------------------------

/** _table_migrations (per-app): stores migration history */
export interface TableMigration {
  id: string;
  tableName: string;
  version: number;
  action: "addColumn" | "removeColumn" | "renameColumn" | "alterColumn";
  details: Record<string, unknown>;
  ts: string;
  [key: string]: unknown;
}

/** sent_emails: indexed on senderId and [senderId, appId] */
export interface SentEmailRecord {
  id: string;
  senderId: string;
  appId: string;
  ts: Date;
  content: object;
}

// ---------------------------------------------------------------------------
// Audit logging (stored in separate audit CollectionDB as a SQL table)
// ---------------------------------------------------------------------------

export type AuditCategory =
  "mutation" | "read" | "ddl" | "permission" | "auth" | "admin";

/** audit_logs table row in the audit CollectionDB */
export interface AuditLogRecord {
  id: string;
  ts: string;
  sink: "internal" | "user";
  actorId: string;
  actorIp?: string;
  appId?: string;
  ownerId?: string;
  orgId?: string;
  source: "socket" | "rest" | "sdk-rest";
  event: string;
  category: AuditCategory;
  collectionName?: string;
  docId?: string;
  success: boolean;
  errorType?: string;
  metadata?: Record<string, unknown>;
  retentionDays: number;
  offloaded: boolean;
}
