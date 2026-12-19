/**
 * Shapes the bazaar stores (bazaar/stores.ts) answer with, and each store's
 * type.
 */
import type { UserRecord, SessionRecord } from "../types/db-records.ts";
import type { BazaarStores } from "./stores.ts";

/** What the stores tell of another user */
export type UserSummary = Pick<
  UserRecord,
  "id" | "handle" | "name" | "email" | "emailVerified"
>;

/** What an access token grants */
export type SessionGrant = Pick<
  SessionRecord,
  | "id"
  | "userId"
  | "appId"
  | "scope"
  | "accessTokenExpiresAt"
  | "toolGrantId"
  | "readOnly"
>;

export type UserStore = BazaarStores["users"];
export type TeamStore = BazaarStores["teams"];
export type OrganizationStore = BazaarStores["orgs"];
export type AppStore = BazaarStores["apps"];
export type AppAuthStore = BazaarStores["appAuths"];
export type SessionStore = BazaarStores["sessions"];
export type PurchaseStore = BazaarStores["purchases"];
export type ApiUsageStore = BazaarStores["apiUsage"];
export type BytesServedStore = BazaarStores["bytesServed"];
