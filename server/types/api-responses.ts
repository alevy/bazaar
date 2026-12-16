/**
 * Enriched API response types.
 *
 * These extend the SDK's base domain types with additional fields
 * that the server resolves (e.g. joined app/user info).
 * Both server controllers and the frontend consume these types.
 */

import type {
  Prettify,
  Notification as SdkNotification,
  GrantedPermission as SdkGrantedPermission,
  Org as SdkOrg,
  Team as SdkTeam,
  Product as SdkProduct,
  PurchaseCommon as SdkPurchaseCommon,
  BasePermission,
} from "@bzr/bazaar-types";
import {
  GranteeType,
  PurchaseType,
  PermissionType,
  ProductRepeatInterval,
} from "@bzr/bazaar-types";

// Re-export SDK types/enums used directly by consumers
export { GranteeType, PurchaseType, PermissionType, ProductRepeatInterval };
export type { FilterComparison, FilterObject } from "@bzr/bazaar-types";

// --- User API response types ---

/** User object of the authenticated user */
export interface MyUser {
  id: string;
  handle: string;
  name: string;
  email: string;
  createdAt: string;
  dbStorageUsedBytes: number;
  blobStorageUsedBytes: number;
  /** What the deployment's limits allow; null: no limit */
  dbStorageLimitBytes: number | null;
  blobStorageLimitBytes: number | null;
  /** App storage pool, for the DBs of the user's apps; null: no limit */
  appDbStorageUsedBytes: number;
  appDbStorageLimitBytes: number | null;
  appBlobStorageUsedBytes: number;
  appBlobStorageLimitBytes: number | null;
}

/** Your API calls and downloads in a month (UTC), per app and app DB */
export interface ApiUsageSummary {
  /** `YYYY-MM` */
  month: string;
  total: number;
  /** What the limits allow you this month; null: no limit */
  limit: number | null;
  contexts: ApiUsageContext[];
  /** This month back to your first recorded call, newest first */
  months: { month: string; total: number; downloadBytes: number }[];
  /** File bytes you downloaded in the month, any app and owner */
  downloadBytes: number;
  /** Your monthly download limit, from `limit` */
  downloadLimitBytes: number | null;
}

export interface ApiUsageContext {
  appId: string;
  appName: string;
  /** Owner of the app DB, null when the calls used none or failed */
  ownerId: string | null;
  /**
   * `own`: your personal data. `user`: another user's personal data.
   * `org`/`team`: an org's or org team's data. `app`: the app's own DB.
   * `none`: account, contacts, notifications, email, market, or failed.
   */
  kind: "own" | "user" | "org" | "team" | "app" | "none";
  /** User, org or team name. The org name for `team` is in `orgName` */
  ownerName?: string;
  orgName?: string;
  count: number;
  /** File bytes you downloaded from the owner's app DB */
  downloadBytes: number;
}

/** Where an app can move (`GET /apps/:appId/transfer`) */
export interface AppTransferTarget {
  ownerId: string;
  ownerType: "user" | "org";
  /** "You", or the org's name */
  name: string;
  /** Why the app can't move there; absent when it can */
  refusal?: string;
}

/** A user object when getting by ID with `getUser` */
export interface OtherUser {
  id: string;
  handle: string;
  name: string;
  /** email if we have access, or is my user */
  email?: string;
  isContact: boolean;
  isConnected: boolean;
  sentConnectionRequest: boolean;
  receivedConnectionRequest: boolean;
}

/** User object for a findUser search result */
export interface SearchResultUser {
  id: string;
  handle: string;
  name: string;
}

/** Connection request as returned by the REST API */
export interface ConnectionRequestResponse {
  id: string;
  userId: string;
  contactUserId: string;
  name: string;
  handle: string;
  error?: string;
}

/** Contact as returned by the REST API */
export interface ContactResponse {
  id: string;
  userId: string;
  contactUserId: string;
  name: string;
  handle: string;
  connected: boolean;
  request?: ConnectionRequestResponse;
  error?: string;
}

// --- Enriched API response types ---

/** Flattened permission (all variants include granteeId in API responses) */
export type Permission = Prettify<
  BasePermission & {
    granteeType: GranteeType;
    granteeId: string;
  }
>;

/**
 * Org API response, by the viewer's tier (`orgView`): owners only to
 * invitees and up, its creation date to members; a deployment may add
 * fields (`Extensions.shown`)
 */
export type Org = Prettify<
  Omit<SdkOrg, "primaryTeam" | "admins"> & {
    admins?: string[];
    // REST returns the team record with invites and requests, as far as the tier shows them.
    primaryTeam: Team;
    createdAt?: string;
  }
>;

/** Team API response: SDK Team + requests/invites */
export type Team = Prettify<
  SdkTeam & {
    requests: string[];
    invites: string[];
    /** An org's primary team: the org's used storage */
    dbStorageUsedBytes?: number;
    blobStorageUsedBytes?: number;
  }
>;

/** Notification API response: SDK Notification + resolved app/sender info */
export type Notification = Prettify<
  SdkNotification & {
    appError?: string;
    appName: string;
    appUrl: string;
    appDeleted: boolean;
    senderError?: string;
    senderName: string;
    senderHandle: string;
  }
>;

/** GrantedPermission API response: SDK GrantedPermission + resolved owner/app info */
export type GrantedPermission = Prettify<
  SdkGrantedPermission & {
    granteeId: string;
    ownerHandle: string;
    ownerName: string;
    ownerError?: string;
    appId: string;
    appName: string;
    appUrl: string;
    appDeleted: boolean;
    appError?: string;
    permissionId: string;
    permissionError?: string;
  }
>;

/** Product API response: optional purchases, extra flags */
export type Product = Prettify<
  Omit<SdkProduct, "purchases"> & {
    purchases?: Purchase[];
    active?: boolean;
  }
>;

/** Purchase base (omits SDK's expanded product field) */
export type PurchaseCommon = Prettify<Omit<SdkPurchaseCommon, "product">>;

export type SinglePurchase = Prettify<
  PurchaseCommon & {
    type: PurchaseType.SINGLE;
  }
>;

export type SubscriptionPurchase = Prettify<
  PurchaseCommon & {
    type: PurchaseType.SUBSCRIPTION;
    subscriptionId: string;
    nextInvoice: Date;
    canceled: boolean;
  }
>;

export type Purchase = SinglePurchase | SubscriptionPurchase;
