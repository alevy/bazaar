// ── Utility ──────────────────────────────────────────────────────────

export type Prettify<T> = {
  [K in keyof T]: T[K];
} & {};

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends (infer U)[]
    ? DeepPartial<U>[]
    : T[P] extends object | undefined
      ? DeepPartial<T[P]>
      : T[P];
};

// ── Enums ────────────────────────────────────────────────────────────

export enum EntityType {
  USER = "user",
  ORG = "org",
}

export enum GranteeType {
  USER = "user",
  ANY = "any",
  GROUP = "group",
  ORG = "org",
  TEAM = "team",
  ADMINS = "admins",
}

export enum PermissionType {
  READ = "read",
  INSERT = "insert",
  UPDATE = "update",
  DELETE = "delete",
}

export enum OrderByType {
  ASC = "asc",
  DESC = "desc",
}

/** @deprecated Only for the deprecated `sendMessage` of {@link SharingNotification}. */
export enum SendNotification {
  INVITE_ONLY = "invite-only",
  ALWAYS = "always",
  NEVER = "never",
}

export enum LoginType {
  POPUP_FALLBACK = "popup_fallback",
  POPUP = "popup",
  REDIRECT = "redirect",
}

export enum ProductRepeatInterval {
  NEVER = "never",
  DAY = "day",
  WEEK = "week",
  MONTH = "month",
  YEAR = "year",
}

export enum PurchaseType {
  SINGLE = "single",
  SUBSCRIPTION = "subscription",
}

// ── Filter ───────────────────────────────────────────────────────────

/**
 * A FilterComparison is an object, that applies a set of comparison operators.
 * Multiple properties are combined with AND. Values only match values of the
 * same type; null matches a null or missing field.
 */
export type FilterComparison = {
  /** Equal */
  $eq?: string | number | boolean | null;
  /** Not equal. Also selects docs without the field. */
  $ne?: string | number | boolean | null;
  /** Greater than */
  $gt?: string | number;
  /** Greater than or equal */
  $ge?: string | number;
  /** Less than */
  $lt?: string | number;
  /** Less than or equal */
  $le?: string | number;
  /** Selects docs where an array field contains the specified value. */
  $contains?: string | number | boolean;
  /** Selects docs where a field value is in the specified array. */
  $in?: (string | number | boolean | null)[] | string;
  /** Selects docs where a string field starts with the specified prefix (case-sensitive). */
  $startsWith?: string;
  /** Selects docs where an array field contains at least one of the specified values. */
  $containsAny?: (string | number | boolean)[] | string;
};

/**
 * A FilterObject is an object that either maps
 * - string keys to string | number | boolean | null. This corresponds to an equality operation
 * - string keys to FilterComparison. This corresponds to the operation defined in FilterComparison
 * - $and to FilterObject[]. This combines the result of each FilterObject in the array with AND
 * - $or to FilterObject[]. This combines the result of each FilterObject in the array with OR
 * - $not to FilterObject. This applies NOT to the result of the FilterObject
 *
 * All fields in a FilterObject are combined with an AND.
 */
export type FilterObject = {
  $and?: FilterObject[];
  $or?: FilterObject[];
  $not?: FilterObject;
  [field: string]:
    | FilterComparison
    | string
    | number
    | boolean
    | null
    | undefined
    | FilterObject
    | FilterObject[];
};

// ── OrderBy ──────────────────────────────────────────────────────────

export type OrderBy = {
  [field: string]: OrderByType;
};

// ── Document ─────────────────────────────────────────────────────────

export type Doc = {
  id: string;
};

export type AnyDoc = Prettify<
  Doc & {
    [key: string | number | symbol]: unknown;
  }
>;

// ── Collection Query Options ─────────────────────────────────────────

export type CollectionQueryOptions = {
  filter?: FilterObject;
};

export type CollectionGetAllOptions = Prettify<
  CollectionQueryOptions & {
    startOffset?: number;
    endOffset?: number;
    orderBy?: OrderBy;
  }
>;

export type CollectionOptions = {
  onCreate?: () => Promise<void>;
};

// ── Context ──────────────────────────────────────────────────────────

export type ContextOptions = {
  ownerId?: string;
};

// ── Permissions ──────────────────────────────────────────────────────

export type BasePermission = {
  id: string;
  collectionName: string;
  types: PermissionType[];
  filter?: FilterObject;
};

export type AnyPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.ANY;
  }
>;

export type UserPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.USER;
    granteeId: string;
  }
>;

export type GroupPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.GROUP;
    granteeId: string;
  }
>;

export type OrgPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.ORG;
    granteeId: string;
  }
>;

export type TeamPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.TEAM;
    granteeId: string;
  }
>;

export type AdminsPermission = Prettify<
  BasePermission & {
    granteeType: GranteeType.ADMINS;
  }
>;

export type Permission =
  | AnyPermission
  | UserPermission
  | GroupPermission
  | OrgPermission
  | TeamPermission
  | AdminsPermission;

export type NewPermission =
  | Omit<AnyPermission, "id">
  | Omit<UserPermission, "id">
  | Omit<GroupPermission, "id">
  | Omit<OrgPermission, "id">
  | Omit<TeamPermission, "id">
  | Omit<AdminsPermission, "id">;

export type PermissionTemplate = Omit<BasePermission, "id">;

export type PermissionGroup = {
  id: string;
  label: string;
  members: string[];
};

export type NewPermissionGroup = Omit<PermissionGroup, "id">;

export type PermissionsQuery = {
  collectionName?: string;
  granteeType?: GranteeType;
  granteeId?: string;
  type?: PermissionType;
};

// ── Sharing / Notifications ──────────────────────────────────────────

/** The notification for who you share with. Without one they aren't notified */
export type SharingNotification = {
  /** At most 250 characters. Default "X shared something with you in app Y" */
  message?: string;
  /** Path in your app a click opens, e.g. "/lists/42" */
  path?: string;
  /** Default `true`; `false` doesn't alert their devices */
  push?: boolean;
  /**
   * @deprecated Pass a notification to notify, none not to. `false` creates
   * none.
   */
  createNotification?: boolean;
  /**
   * @deprecated Emails the grantees. To invite someone who doesn't use your
   * app, share a link. When set, `createNotification` defaults to `false`.
   */
  sendMessage?: SendNotification;
};

/** A notification the logged-in user got in this app */
export type Notification = {
  id: string;
  recipientId: string;
  senderId: string;
  appId: string;
  message: string;
  /** ISO 8601 */
  ts: string;
  hidden: boolean;
  /** Path in the app a click opens */
  path?: string;
};

export type CreateNotification = {
  recipientId: string;
  /** At most 250 characters */
  message: string;
  /** Path on your app's origin a click opens, e.g. "/chats/42" */
  path?: string;
  /**
   * Whether it alerts the recipient's devices. `false` for what can wait
   * until they next open the app, e.g. a like. Default `true`
   */
  push?: boolean;
};

/** What a push carries to the app's service worker */
export type PushPayload = {
  /** The notification's ID */
  id: string;
  appId: string;
  appName?: string;
  senderId: string;
  senderName?: string;
  message: string;
  path?: string;
  /** ISO 8601 */
  ts: string;
};

// ── Links ────────────────────────────────────────────────────────────

export type GrantedPermission = {
  id: string;
  ownerId: string;
  permission: Permission;
};

export type Link = {
  id: string;
  permission: PermissionTemplate;
  limit: number;
  description: string;
  users: string[];
  url: string;
};

export type BasicLink = Omit<Link, "url">;

export type LinksQuery = {
  collectionName?: string;
  type?: PermissionType;
};

export type GrantedPermissionsQuery = {
  collectionName?: string;
  ownerId?: string;
  type?: PermissionType;
};

// ── Subscribe Listeners ──────────────────────────────────────────────

export type SubscribeListener<T extends Doc> = {
  onAdd?: (doc: T) => void;
  onChange?: (oldDoc: T, newDoc: T) => void;
  onDelete?: (doc: T) => void;
  onInitial?: (doc: T) => void;
};

// ── User / Contact / Team / Org ──────────────────────────────────────

export type User = {
  id: string;
  name: string;
  handle: string;
  email: string | undefined;
};

export type Contact = {
  id: string;
  connected: boolean;
  user: User;
};

export type Team = {
  id: string;
  name: string;
  ownerType: EntityType;
  ownerId: string;
  primary: boolean;
  admins: string[];
  members: string[];
};

/** An org of yours, as `orgs.list` answers: the member view */
export type Org = {
  id: string;
  name: string;
  handle: string;
  primaryTeam: Team;
  /** Set by the deployment, e.g. an active paid account; absent: not known */
  paying?: boolean;
  /** Its owners */
  admins: string[];
};

/** What `orgs.get` answers: its owners only to its invitees and members */
export type OrgSummary = Pick<Org, "id" | "name" | "handle" | "paying"> &
  Partial<Pick<Org, "admins">>;

// ── Email ────────────────────────────────────────────────────────────

export type BazaarMessage = { message: string };

export type EmailAttachement = {
  filename: string;
  content: string;
};

export type IcalEvent = {
  method: "publish" | "request" | "reply" | "cancel";
  content: string;
};

/** Not part of the public API. @hidden */
export type EmailMessage = {
  toUserIds: string[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: EmailAttachement[];
  icalEvent?: IcalEvent;
};

/** Not part of the public API. @hidden */
export type CalendarInvite = {
  userIds: string[];
  eventName: string;
  message: string;
  startTs: Date;
  endTs: Date;
  location?: string;
};

// ── Market ───────────────────────────────────────────────────────────

export type Product = {
  id: string;
  sellerId: string;
  appId: string;
  costInCents: number;
  /** Lowercase ISO code, set by Bazaar */
  currency: string;
  repeatInterval: ProductRepeatInterval;
  name: string;
  description: string;
  group: string;
  purchases: Purchase[];
};

export type NewProduct = Prettify<
  Omit<
    Product,
    "id" | "sellerId" | "appId" | "currency" | "group" | "purchases"
  > & {
    group?: string;
  }
>;

export type PurchaseCommon = {
  id: string;
  productId: string;
  buyerId: string;
  appId: string;
  /** e.g. `active`, `trialing`, `past_due`, `canceled`, `refunded` */
  status: string;
  product: Product;
};

export type SinglePurchase = Prettify<
  PurchaseCommon & {
    type: PurchaseType.SINGLE;
  }
>;

export type SubscriptionPurchase = Prettify<
  PurchaseCommon & {
    type: PurchaseType.SUBSCRIPTION;
    /** ISO 8601 */
    nextInvoice: string;
    canceled: boolean;
  }
>;

export type Purchase = SinglePurchase | SubscriptionPurchase;

/** Editable product fields. Prices cannot change. */
export type ProductUpdate = {
  name?: string;
  description?: string;
};

/** A purchase of one of your products, with its buyer */
export type Sale = Purchase & {
  buyer: { id: string; name: string; handle?: string };
};

/**
 * Whether you can create products and receive payments
 * @deprecated Returned by the deprecated `monetization.status()`; use `market.canSell()`.
 */
export type MonetizationStatus = {
  canMonetize: boolean;
  paymentsEnabled: boolean;
};

// ── Table Types ──────────────────────────────────────────────────────

/** Not part of the public API. @hidden */
export type ColumnType = "string" | "number" | "boolean" | "datetime" | "json";

/** Not part of the public API. @hidden */
export interface ColumnDef {
  name: string;
  type: ColumnType;
  required?: boolean;
  default?: unknown;
}

/** Not part of the public API. @hidden */
export type ColumnChanges = {
  type?: ColumnType;
  required?: boolean;
  default?: unknown;
};

/** Not part of the public API. @hidden */
export type TableGetAllOptions = {
  select?: string[];
  filter?: FilterObject;
  orderBy?: OrderBy;
  startOffset?: number;
  endOffset?: number;
  limit?: number;
};

/** Not part of the public API. @hidden */
export type TableQueryOptions = {
  filter?: FilterObject;
};

// ── Files (blob storage) ─────────────────────────────────────────────

/** Custom data on a file, for your app and for permission filters */
export type FileMetadata = Record<string, unknown>;

export interface BazaarFile {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  path: string;
  createdAt: string;
  createdBy: string;
  metadata?: FileMetadata;
}

export interface FileListResult {
  files: BazaarFile[];
  directories: string[];
}

export type FileListOptions = {
  path?: string;
  depth?: "one" | "all";
  filter?: FilterObject;
};

export interface TransferProgress {
  loaded: number;
  total: number | undefined;
}

export type OnProgress = (event: TransferProgress) => void;
