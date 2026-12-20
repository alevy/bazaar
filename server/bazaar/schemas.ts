/**
 * SQL tables of the bazaar system database.
 *
 * `columns<Record>()` takes one entry per field of the record type, so a
 * field added to a record without a column (or a column that isn't a field)
 * fails typecheck. Fields only attached to API responses are excluded by name.
 */
import type { ColumnDef, ColumnType } from "@bzr/bazaar-types";
import type {
  UserRecord,
  TeamRecord,
  Organization,
  HandleRecord,
  EmailRecord,
  DomainRecord,
  App,
  Contact,
  ConnectionRequest,
  GrantedPermissionRecord,
  LinkRecord,
  NotificationRecord,
  NotificationSettingsRecord,
  BlockedUserRecord,
  PushSubscriptionRecord,
  ProductRecord,
  PurchaseRecord,
  AppAuthRecord,
  SessionRecord,
  ToolGrantRecord,
  ApiUsageRecord,
  BytesServedRecord,
  SentEmailRecord,
  UsageFields,
} from "../types/db-records.ts";
import { collectionNames as n } from "../db/names.ts";

type Column = Omit<ColumnDef, "name">;

function columns<T, Excluded extends keyof T = never>(defs: {
  [K in Exclude<keyof T, "id" | Excluded>]-?: Column;
}): ColumnDef[] {
  return Object.entries(defs).map(([name, def]) => ({
    name,
    ...(def as Column),
  }));
}

const opt = (type: ColumnType): Column => ({ type });
const req = (type: ColumnType): Column => ({ type, required: true });
/** Required, filled with `value` when a row (or legacy document) lacks it. */
const def = (type: ColumnType, value: unknown): Column => ({
  type,
  required: true,
  default: value,
});

const usage: { [K in keyof UsageFields]-?: Column } = {
  dbStorageUsedBytes: opt("number"),
  blobStorageUsedBytes: opt("number"),
  appDbStorageUsedBytes: opt("number"),
  appBlobStorageUsedBytes: opt("number"),
};

/** Column definitions per bazaar table. */
export const bazaarTableSchemas: Record<string, ColumnDef[]> = {
  [n.users]: columns<UserRecord>({
    ...usage,
    email: req("string"),
    handle: opt("string"),
    name: opt("string"),
    createdAt: opt("datetime"),
    emailVerified: def("boolean", false),
    lastLogin: opt("datetime"),
    workosUserId: opt("string"),
    authProvider: opt("string"),
    tokenVersion: opt("number"),
  }),
  [n.teams]: columns<TeamRecord>({
    name: req("string"),
    ownerType: req("string"),
    // Set right after insert when the team's ID is its owner's
    ownerId: opt("string"),
    kind: opt("string"),
    primary: def("boolean", false),
    admins: def("json", []),
    members: def("json", []),
    requests: def("json", []),
    invites: def("json", []),
    createdAt: opt("datetime"),
    dbStorageUsedBytes: opt("number"),
    blobStorageUsedBytes: opt("number"),
  }),
  [n.organizations]: columns<Organization>({
    ...usage,
    name: req("string"),
    handle: req("string"),
    admins: def("json", []),
    createdAt: opt("datetime"),
  }),
  [n.handles]: columns<HandleRecord>({
    ownerId: req("string"),
    ownerType: req("string"),
  }),
  [n.emails]: columns<EmailRecord>({
    userId: req("string"),
  }),
  [n.contacts]: columns<Contact, "request" | "name" | "handle" | "error">({
    userId: req("string"),
    contactUserId: req("string"),
    connected: def("boolean", false),
  }),
  [n.connection_requests]: columns<
    ConnectionRequest,
    "name" | "handle" | "error"
  >({
    userId: req("string"),
    contactUserId: req("string"),
  }),
  [n.granted_permissions]: columns<GrantedPermissionRecord, "permission">({
    granteeId: req("string"),
    ownerId: req("string"),
    appId: req("string"),
    permissionId: req("string"),
  }),
  [n.links]: columns<LinkRecord>({
    ownerId: req("string"),
    appId: req("string"),
    permission: req("json"),
    description: def("string", ""),
    limit: req("number"),
    users: def("json", []),
    type: opt("string"),
  }),
  [n.notifications]: columns<NotificationRecord>({
    recipientId: req("string"),
    appId: req("string"),
    senderId: req("string"),
    message: req("string"),
    ts: req("datetime"),
    hidden: def("boolean", false),
    path: opt("string"),
  }),
  [n.notification_settings]: columns<NotificationSettingsRecord>({
    userId: req("string"),
    appId: req("string"),
    push: def("boolean", true),
    fromContacts: def("boolean", true),
    fromTeams: def("boolean", true),
    fromOthers: def("boolean", true),
  }),
  [n.blocked_users]: columns<BlockedUserRecord>({
    userId: req("string"),
    blockedId: req("string"),
  }),
  [n.push_subscriptions]: columns<PushSubscriptionRecord>({
    userId: req("string"),
    appId: req("string"),
    sessionId: opt("string"),
    endpoint: req("string"),
    p256dh: req("string"),
    auth: req("string"),
    serverKey: req("string"),
    createdAt: req("datetime"),
  }),
  [n.sent_emails]: columns<SentEmailRecord>({
    senderId: req("string"),
    appId: req("string"),
    ts: req("datetime"),
    content: req("json"),
  }),
  [n.products]: columns<ProductRecord, "purchases">({
    sellerId: req("string"),
    appId: req("string"),
    name: req("string"),
    costInCents: req("number"),
    currency: def("string", "usd"),
    repeatInterval: req("string"),
    description: def("string", ""),
    group: def("string", ""),
    active: def("boolean", true),
  }),
  [n.purchases]: columns<PurchaseRecord>({
    productId: req("string"),
    buyerId: req("string"),
    appId: req("string"),
    type: req("string"),
    status: req("string"),
    nextInvoice: opt("datetime"),
    canceled: opt("boolean"),
  }),
  [n.api_usage]: columns<ApiUsageRecord>({
    userId: req("string"),
    month: req("string"),
    appId: req("string"),
    ownerId: opt("string"),
    count: req("number"),
    lastAt: opt("datetime"),
  }),
  [n.bytes_served]: columns<BytesServedRecord>({
    // Unset in rows from before downloads counted against the downloader
    userId: opt("string"),
    ownerId: req("string"),
    month: req("string"),
    appId: req("string"),
    bytes: req("number"),
  }),
  [n.domains]: columns<DomainRecord>({
    orgId: req("string"),
    domain: req("string"),
    providerDomainId: req("string"),
    verified: def("boolean", false),
    authenticated: def("boolean", false),
    dnsRecords: def("json", []),
    verifiedAt: opt("datetime"),
    createdAt: opt("datetime"),
  }),
  [n.apps]: columns<App>({
    ownerId: req("string"),
    ownerType: opt("string"),
    name: req("string"),
    url: req("string"),
    redirectUris: def("json", []),
    feePercent: opt("number"),
    deletedAt: opt("datetime"),
    originalOwner: opt("string"),
    listing: opt("json"),
  }),
  [n.app_authorizations]: columns<AppAuthRecord>({
    appId: req("string"),
    userId: req("string"),
    userIp: opt("string"),
    scopes: opt("json"),
    scope: opt("json"),
    redirectUri: opt("string"),
    authorizationCode: opt("string"),
    codeChallenge: opt("string"),
    codeChallengeMethod: opt("string"),
    expiresAt: opt("datetime"),
  }),
  [n.sessions]: columns<SessionRecord>({
    appId: req("string"),
    userId: req("string"),
    // opt: added to tables that had the plain tokens (migrate.ts hashes them)
    accessTokenHash: opt("string"),
    refreshTokenHash: opt("string"),
    accessTokenExpiresAt: opt("datetime"),
    refreshTokenExpiresAt: opt("datetime"),
    scope: opt("json"),
    userIp: opt("string"),
    created: opt("datetime"),
    toolGrantId: opt("string"),
    readOnly: opt("boolean"),
  }),
  [n.tool_grants]: columns<ToolGrantRecord>({
    userId: req("string"),
    clientId: req("string"),
    scopes: req("json"),
    apps: opt("json"),
    resource: opt("string"),
    codeHash: opt("string"),
    codeChallenge: opt("string"),
    redirectUri: opt("string"),
    accessTokenHash: opt("string"),
    accessTokenExpiresAt: opt("datetime"),
    refreshTokenHash: opt("string"),
    refreshTokenExpiresAt: opt("datetime"),
    previousRefreshTokenHash: opt("string"),
    expiresAt: req("datetime"),
    createdAt: req("datetime"),
    lastUsedAt: opt("datetime"),
    lastUsedIp: opt("string"),
  }),
};

export interface IndexSpec {
  name: string;
  columns: string[];
  unique?: true;
  /** For `$contains` on a json array (Postgres GIN) */
  contains?: true;
}

/**
 * Indices per bazaar table. A compound index also serves queries on its
 * leading column, so that column gets no index of its own.
 */
export const bazaarTableIndices: Record<string, IndexSpec[]> = {
  [n.users]: [
    { name: "handle", columns: ["handle"], unique: true },
    { name: "email", columns: ["email"], unique: true },
  ],
  // Membership is looked up by `$contains` (`teams.memberOf`, `involving`,
  // `orgs.adminOf`), for every permission check
  [n.organizations]: [
    { name: "handle", columns: ["handle"], unique: true },
    { name: "admins", columns: ["admins"], contains: true },
  ],
  [n.teams]: [
    { name: "ownerId", columns: ["ownerId"] },
    { name: "admins", columns: ["admins"], contains: true },
    { name: "members", columns: ["members"], contains: true },
    { name: "invites", columns: ["invites"], contains: true },
    { name: "requests", columns: ["requests"], contains: true },
  ],
  [n.contacts]: [
    { name: "contact", columns: ["userId", "contactUserId"] },
    { name: "contactUserId", columns: ["contactUserId"] },
  ],
  [n.connection_requests]: [
    { name: "userId", columns: ["userId"] },
    { name: "contactUserId", columns: ["contactUserId"] },
  ],
  [n.granted_permissions]: [
    { name: "granteeApp", columns: ["granteeId", "appId"] },
  ],
  [n.links]: [{ name: "ownerApp", columns: ["ownerId", "appId"] }],
  [n.notifications]: [
    { name: "recipientApp", columns: ["recipientId", "appId"] },
  ],
  [n.notification_settings]: [
    { name: "userApp", columns: ["userId", "appId"], unique: true },
  ],
  [n.blocked_users]: [
    { name: "userBlocked", columns: ["userId", "blockedId"], unique: true },
  ],
  [n.push_subscriptions]: [
    { name: "userApp", columns: ["userId", "appId"] },
    { name: "endpoint", columns: ["endpoint"] },
  ],
  [n.sent_emails]: [
    { name: "senderApp", columns: ["senderId", "appId"] },
    { name: "appId", columns: ["appId"] },
  ],
  [n.domains]: [
    { name: "orgId", columns: ["orgId"] },
    { name: "domain", columns: ["domain"] },
  ],
  [n.products]: [{ name: "sellerApp", columns: ["sellerId", "appId"] }],
  [n.purchases]: [
    { name: "productBuyer", columns: ["productId", "buyerId"] },
    { name: "buyerApp", columns: ["buyerId", "appId"] },
  ],
  [n.api_usage]: [{ name: "userMonth", columns: ["userId", "month"] }],
  [n.bytes_served]: [
    { name: "ownerMonth", columns: ["ownerId", "month"] },
    { name: "userMonth", columns: ["userId", "month"] },
  ],
  [n.apps]: [{ name: "ownerId", columns: ["ownerId"] }],
  [n.app_authorizations]: [
    { name: "authorization", columns: ["appId", "userId"], unique: true },
    { name: "userId", columns: ["userId"] },
    { name: "authorizationCode", columns: ["authorizationCode"] },
  ],
  [n.sessions]: [
    { name: "accessTokenHash", columns: ["accessTokenHash"], unique: true },
    { name: "refreshTokenHash", columns: ["refreshTokenHash"] },
    { name: "session", columns: ["appId", "userId"] },
    { name: "userId", columns: ["userId"] },
  ],
  [n.tool_grants]: [
    { name: "userId", columns: ["userId"] },
    { name: "codeHash", columns: ["codeHash"] },
    { name: "accessTokenHash", columns: ["accessTokenHash"] },
    { name: "refreshTokenHash", columns: ["refreshTokenHash"] },
    { name: "previousRefreshTokenHash", columns: ["previousRefreshTokenHash"] },
  ],
};

/** Tables and columns a deployment adds to core's */
export interface TableExtension {
  /** Columns per table: added to core's table, or a table of their own */
  columns: Record<string, ColumnDef[]>;
  indices?: Record<string, IndexSpec[]>;
}

export interface Tables {
  schemas: Record<string, ColumnDef[]>;
  indices: Record<string, IndexSpec[]>;
}

/** Core's tables, with `extension`'s added */
export function withTables(extension?: TableExtension): Tables {
  const schemas = { ...bazaarTableSchemas };
  const indices = { ...bazaarTableIndices };
  for (const [name, columns] of Object.entries(extension?.columns ?? {})) {
    schemas[name] = [...(schemas[name] ?? []), ...columns];
  }
  for (const [name, specs] of Object.entries(extension?.indices ?? {})) {
    indices[name] = [...(indices[name] ?? []), ...specs];
  }
  return { schemas, indices };
}
