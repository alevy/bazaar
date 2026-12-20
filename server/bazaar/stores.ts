/**
 * The bazaar stores. Each method is defined once, over this server's tables,
 * with its partition (bazaar/partition.ts):
 *
 * - a user, team or org: its own rows; a row about a person (contacts,
 *   received connection requests, notifications, grants, app
 *   authorizations, sessions, API usage, purchases) with that person; a
 *   product with its seller, a link with its owner, a domain with its org
 * - lookups by an ID that names no one (`getById` of such a row, a token):
 *   found in any partition
 * - queries across people (`involving`, `sentBy`, `ofProducts`): all
 *   partitions
 *
 * Other users are seen as a `UserSummary`; the full record is `account`.
 * Handles, emails, apps and sent emails are plain tables.
 */
import type { CollectionGetAllOptions, FilterObject } from "@bzr/bazaar-types";
import type {
  UserRecord,
  TeamRecord,
  Organization,
  HandleRecord,
  EmailRecord,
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
  DomainRecord,
  PermissionRecord,
} from "../types/db-records.ts";
import type { AppData, PermissionRef } from "../appdata/index.ts";
import type { Result } from "../types/result.ts";
import { ok } from "../types/result.ts";
import type { DbError } from "../types/db-error.ts";
import type { FullStore } from "./store.ts";
import type { LocalStores } from "./local.ts";
import type { SessionGrant, UserSummary } from "./types.ts";
import {
  bind,
  byOwner,
  byOwnerLive,
  byOwnerWrite,
  eachByOwner,
  eachFound,
  found,
  fromAll,
  local,
  type Bound,
  type Defs,
  type Route,
  type StoreContext,
} from "./partition.ts";
import { emailKey } from "../utils/email-key.ts";
import { activateLocalLink, type LinkAnswer } from "../utils/links.ts";

/** How long a routed team or org may be reused */
const TEAM_CACHE_MS = 30_000;

type Lookup<T> = Promise<Result<T | null, DbError>>;
type Rows<T> = Promise<Result<T[], DbError>>;
type ById<T> = Promise<Result<Map<string, T>, DbError>>;

export function toSummary(user: UserRecord): UserSummary {
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
  };
}

async function first<T>(rows: Rows<T>): Lookup<T> {
  const result = await rows;
  return result.success ? ok(result.value[0] ?? null) : result;
}

async function byId<T extends { id: string }>(
  rows: Promise<Result<T[] | null, DbError>>,
): ById<T> {
  const result = await rows;
  if (!result.success) return result;
  return ok(new Map((result.value ?? []).map((row) => [row.id, row])));
}

/** `options` narrowed to the rows with `field` equal to `value` */
const narrowed = (
  field: string,
  value: string,
  options?: CollectionGetAllOptions,
): CollectionGetAllOptions => ({
  ...options,
  filter: { ...options?.filter, [field]: value },
});

type OwnedTable = {
  [K in keyof LocalStores]: LocalStores[K] extends FullStore<infer T>
    ? T extends { id: string }
      ? K
      : never
    : never;
}[keyof LocalStores];

/** Methods of a table whose rows belong to the user, team or org their `field` names */
function owned<T extends { id: string }, F extends keyof T & string>(
  table: OwnedTable,
  field: F,
) {
  const rows = (ctx: StoreContext) =>
    ctx.local[table] as unknown as FullStore<T>;
  return {
    getById: found(async (ctx, id: string) => rows(ctx).getById(id)),
    /** The rows of `id`, narrowed by `options` */
    of: byOwner(
      async (ctx, id: string, options?: CollectionGetAllOptions) =>
        rows(ctx).getAll(narrowed(field, id, options)),
      ([id]) => id,
    ),
    insert: byOwnerWrite(
      async (ctx, doc: Partial<T> & Pick<T, F>) => rows(ctx).insert(doc),
      ([doc]) => doc[field] as string,
    ),
    update: byOwnerWrite(
      async (ctx, doc: Partial<T> & Pick<T, "id" | F>) => rows(ctx).update(doc),
      ([doc]) => doc[field] as string,
    ),
    delete: byOwnerWrite(
      async (ctx, row: Pick<T, "id" | F>) => rows(ctx).delete(row.id),
      ([row]) => row[field] as string,
    ),
    /** Delete the rows of `id` matching `filter` */
    deleteOf: byOwnerWrite(
      async (ctx, id: string, filter?: FilterObject) =>
        rows(ctx).deleteAll({ filter: { ...filter, [field]: id } }),
      ([id]) => id,
    ),
    /** Changes to the rows of `id` */
    subscribe: byOwnerLive(
      async (ctx, id: string, options?: CollectionGetAllOptions) =>
        rows(ctx).subscribeAll(narrowed(field, id, options)),
      ([id]) => id,
    ),
  };
}

const contacts = owned<Contact, "userId">("contacts", "userId");
const requests = owned<ConnectionRequest, "userId">(
  "connectionRequests",
  "userId",
);
const notifications = owned<NotificationRecord, "recipientId">(
  "notifications",
  "recipientId",
);
const notificationSettings = owned<NotificationSettingsRecord, "userId">(
  "notificationSettings",
  "userId",
);
const blockedUsers = owned<BlockedUserRecord, "userId">(
  "blockedUsers",
  "userId",
);
const pushSubscriptions = owned<PushSubscriptionRecord, "userId">(
  "pushSubscriptions",
  "userId",
);
const grants = owned<GrantedPermissionRecord, "granteeId">(
  "grantedPermissions",
  "granteeId",
);
const appAuths = owned<AppAuthRecord, "userId">("appAuths", "userId");
const sessions = owned<SessionRecord, "userId">("sessions", "userId");
const toolGrants = owned<ToolGrantRecord, "userId">("toolGrants", "userId");
const links = owned<LinkRecord, "ownerId">("links", "ownerId");
const domains = owned<DomainRecord, "orgId">("domains", "orgId");
const apiUsage = owned<ApiUsageRecord, "userId">("apiUsage", "userId");
const bytesServed = owned<BytesServedRecord, "userId">("bytesServed", "userId");
const products = owned<ProductRecord, "sellerId">("products", "sellerId");
const purchases = owned<PurchaseRecord, "buyerId">("purchases", "buyerId");

const defs = {
  users: {
    /** Summaries of these users. Unknown IDs are left out */
    getMany: eachByOwner(async (ctx, ids: string[]) => {
      const rows = await ctx.local.users.getMany(ids);
      if (!rows.success) return rows;
      return ok(new Map((rows.value ?? []).map((u) => [u.id, toSummary(u)])));
    }),
    getById: local(async (ctx, id: string): Lookup<UserSummary> => {
      const found = await ctx.stores.users.getMany([id]);
      return found.success ? ok(found.value.get(id) ?? null) : found;
    }),
    byHandle: local(async (ctx, handle: string): Lookup<UserSummary> => {
      const claim = await ctx.local.handles.getById(handle.toLowerCase());
      if (!claim.success) return claim;
      return claim.value?.ownerType === "user"
        ? ctx.stores.users.getById(claim.value.ownerId)
        : ok(null);
    }),
    byEmail: local(async (ctx, email: string): Lookup<UserSummary> => {
      const claim = await ctx.local.emails.getById(emailKey(email));
      if (!claim.success) return claim;
      return claim.value == null
        ? ok(null)
        : ctx.stores.users.getById(claim.value.userId);
    }),
    /** Users with a verified email whose ID, email or handle this is */
    find: local(async (ctx, query: string): Rows<UserSummary> => {
      const byEmail = await ctx.local.emails.getById(emailKey(query));
      if (!byEmail.success) return byEmail;
      const byHandle = await ctx.local.handles.getById(query.toLowerCase());
      if (!byHandle.success) return byHandle;
      const ids = [
        query,
        byEmail.value?.userId,
        byHandle.value?.ownerType === "user"
          ? byHandle.value.ownerId
          : undefined,
      ].filter((id): id is string => id != null);
      const found = await ctx.stores.users.getMany(ids);
      if (!found.success) return found;
      return ok([...found.value.values()].filter((u) => u.emailVerified));
    }),
    /** The user's full record */
    account: byOwner(
      async (ctx, id: string) => ctx.local.users.getById(id),
      ([id]) => id,
    ),
    update: byOwnerWrite(
      async (ctx, doc: Partial<UserRecord> & { id: string }) =>
        ctx.local.users.update(doc),
      ([doc]) => doc.id,
    ),
  },
  teams: {
    /** These teams. Unknown IDs are left out */
    getMany: eachByOwner(
      async (ctx, ids: string[]) => byId(ctx.local.teams.getMany(ids)),
      { cacheMs: TEAM_CACHE_MS },
    ),
    getById: local(async (ctx, id: string): Lookup<TeamRecord> => {
      const found = await ctx.stores.teams.getMany([id]);
      return found.success ? ok(found.value.get(id) ?? null) : found;
    }),
    /** Teams this user is an admin, member, invitee or requester of */
    involving: fromAll(async (ctx, userId: string) =>
      ctx.local.teams.getAll({
        filter: {
          $or: [
            { admins: { $contains: userId } },
            { members: { $contains: userId } },
            { invites: { $contains: userId } },
            { requests: { $contains: userId } },
          ],
        },
      }),
    ),
    /** Teams this user is an admin or member of, for access checks; routed ones may be up to 30 s old */
    memberOf: fromAll(
      async (ctx, userId: string) =>
        ctx.local.teams.getAll({
          filter: {
            $or: [
              { admins: { $contains: userId } },
              { members: { $contains: userId } },
            ],
          },
        }),
      { cacheMs: TEAM_CACHE_MS },
    ),
    /** Teams of this user or org, narrowed by `filter` */
    ownedBy: byOwner(
      async (ctx, ownerId: string, filter?: FilterObject) =>
        ctx.local.teams.getAll({ filter: { ...filter, ownerId } }),
      ([ownerId]) => ownerId,
    ),
    insert: byOwnerWrite(
      async (ctx, team: Partial<TeamRecord> & Pick<TeamRecord, "ownerId">) =>
        ctx.local.teams.insert(team),
      ([team]) => team.ownerId,
    ),
    update: byOwnerWrite(
      async (ctx, doc: Partial<TeamRecord> & { id: string }) =>
        ctx.local.teams.update(doc),
      ([doc]) => doc.id,
    ),
  },
  orgs: {
    /** These orgs. Unknown IDs are left out */
    getMany: eachByOwner(
      async (ctx, ids: string[]) => byId(ctx.local.orgs.getMany(ids)),
      { cacheMs: TEAM_CACHE_MS },
    ),
    getById: local(async (ctx, id: string): Lookup<Organization> => {
      const found = await ctx.stores.orgs.getMany([id]);
      return found.success ? ok(found.value.get(id) ?? null) : found;
    }),
    byHandle: local(async (ctx, handle: string): Lookup<Organization> => {
      const claim = await ctx.local.handles.getById(handle.toLowerCase());
      if (!claim.success) return claim;
      return claim.value?.ownerType === "org"
        ? ctx.stores.orgs.getById(claim.value.ownerId)
        : ok(null);
    }),
    /** Orgs this user is an admin of */
    adminOf: fromAll(async (ctx, userId: string) =>
      ctx.local.orgs.getAll({ filter: { admins: { $contains: userId } } }),
    ),
    insert: byOwner(
      async (ctx, org: Organization) => ctx.local.orgs.insert(org),
      ([org]) => org.id,
    ),
    update: byOwner(
      async (ctx, doc: Partial<Organization> & { id: string }) =>
        ctx.local.orgs.update(doc),
      ([doc]) => doc.id,
    ),
  },
  contacts: {
    of: contacts.of,
    /** `userId`'s contact entry for `contactUserId` */
    between: byOwner(
      async (ctx, userId: string, contactUserId: string) =>
        first(ctx.local.contacts.getAll({ filter: { userId, contactUserId } })),
      ([userId]) => userId,
    ),
    insert: contacts.insert,
    update: contacts.update,
    delete: contacts.delete,
    subscribe: contacts.subscribe,
  },
  connectionRequests: {
    getById: requests.getById,
    /** Requests this user received */
    of: requests.of,
    /** Requests this user sent (each is stored with its recipient) */
    sentBy: fromAll(async (ctx, userId: string) =>
      ctx.local.connectionRequests.getAll({
        filter: { contactUserId: userId },
      }),
    ),
    insert: requests.insert,
    delete: requests.delete,
  },
  notifications: {
    getById: notifications.getById,
    of: notifications.of,
    insert: notifications.insert,
    update: notifications.update,
    delete: notifications.delete,
    subscribe: notifications.subscribe,
  },
  notificationSettings: {
    of: notificationSettings.of,
    insert: notificationSettings.insert,
    update: notificationSettings.update,
  },
  blockedUsers: {
    of: blockedUsers.of,
    insert: blockedUsers.insert,
    deleteOf: blockedUsers.deleteOf,
  },
  pushSubscriptions: {
    of: pushSubscriptions.of,
    insert: pushSubscriptions.insert,
    update: pushSubscriptions.update,
    delete: pushSubscriptions.delete,
    deleteOf: pushSubscriptions.deleteOf,
    /** Delete a device's subscriptions, whoever they're of */
    deleteEndpoint: fromAll(async (ctx, endpoint: string): Rows<never> => {
      const deleted = await ctx.local.pushSubscriptions.deleteAll({
        filter: { endpoint },
      });
      return deleted.success ? ok([]) : deleted;
    }),
  },
  grantedPermissions: {
    getById: grants.getById,
    of: grants.of,
    insert: grants.insert,
    delete: grants.delete,
    deleteOf: grants.deleteOf,
    /** Delete every grant of a permission, whoever it was granted to */
    deleteEverywhere: fromAll(
      async (
        ctx,
        filter: Pick<
          GrantedPermissionRecord,
          "ownerId" | "appId" | "permissionId"
        >,
      ): Rows<never> => {
        const deleted = await ctx.local.grantedPermissions.deleteAll({
          filter,
        });
        return deleted.success ? ok([]) : deleted;
      },
    ),
    subscribe: grants.subscribe,
    /** The permission a grant is for, from its owner's app DB; null if gone */
    permission: byOwner(
      async (ctx, ref: PermissionRef): Lookup<PermissionRecord> =>
        ctx.appData().localPermission(ref),
      ([ref]) => ref.ownerId,
    ),
  },
  appAuths: {
    getById: appAuths.getById,
    of: appAuths.of,
    byCode: found(async (ctx, authorizationCode: string) =>
      first(ctx.local.appAuths.getAll({ filter: { authorizationCode } })),
    ),
    insert: appAuths.insert,
    update: appAuths.update,
    delete: appAuths.delete,
  },
  sessions: {
    getById: sessions.getById,
    of: sessions.of,
    /** What the access token with this hash grants. Tokens stay in their user's home */
    byAccessTokenHash: found(
      async (ctx, accessTokenHash: string): Lookup<SessionGrant> => {
        const session = await first(
          ctx.local.sessions.getAll({ filter: { accessTokenHash } }),
        );
        if (!session.success || session.value == null) return session;
        const { id, userId, appId, scope, accessTokenExpiresAt } =
          session.value;
        const { toolGrantId, readOnly } = session.value;
        return ok({
          id,
          userId,
          appId,
          scope,
          accessTokenExpiresAt,
          ...(toolGrantId != null && { toolGrantId, readOnly }),
        });
      },
      { cacheMs: 60_000, missMs: 15_000 },
    ),
    byRefreshTokenHash: found(async (ctx, refreshTokenHash: string) =>
      first(ctx.local.sessions.getAll({ filter: { refreshTokenHash } })),
    ),
    insert: sessions.insert,
    update: sessions.update,
    delete: sessions.delete,
    deleteOf: sessions.deleteOf,
  },
  toolGrants: {
    getById: toolGrants.getById,
    of: toolGrants.of,
    /** The grant a token or code hash belongs to. Grants stay in their user's home */
    byHash: found(
      async (
        ctx,
        field:
          | "codeHash"
          | "accessTokenHash"
          | "refreshTokenHash"
          | "previousRefreshTokenHash",
        hash: string,
      ) => first(ctx.local.toolGrants.getAll({ filter: { [field]: hash } })),
    ),
    insert: toolGrants.insert,
    update: toolGrants.update,
    delete: toolGrants.delete,
    deleteOf: toolGrants.deleteOf,
  },
  links: {
    getById: links.getById,
    of: links.of,
    insert: links.insert,
    delete: links.delete,
    subscribe: links.subscribe,
    /** Give `userId` the link's permission; null if unknown */
    activate: found(
      async (ctx, linkId: string, userId: string): Lookup<LinkAnswer> =>
        activateLocalLink(ctx, linkId, userId),
    ),
  },
  domains: {
    getById: domains.getById,
    of: domains.of,
    insert: domains.insert,
    update: domains.update,
    delete: domains.delete,
  },
  apiUsage: {
    of: apiUsage.of,
    /** Add calls to a user's count for the month */
    add: byOwnerWrite(
      async (ctx, entry: ApiUsageRecord) => {
        const store = ctx.local.apiUsage;
        const existing = await store.getById(entry.id);
        if (!existing.success) return existing;
        return existing.value
          ? store.update({
              id: entry.id,
              count: existing.value.count + entry.count,
              lastAt: entry.lastAt,
            })
          : store.insert(entry);
      },
      ([entry]) => entry.userId,
    ),
  },
  bytesServed: {
    of: bytesServed.of,
    /** Add bytes to a user's count for the month */
    add: byOwnerWrite(
      async (ctx, entry: BytesServedRecord & { userId: string }) => {
        const store = ctx.local.bytesServed;
        const existing = await store.getById(entry.id);
        if (!existing.success) return existing;
        return existing.value
          ? store.update({
              id: entry.id,
              bytes: existing.value.bytes + entry.bytes,
            })
          : store.insert(entry);
      },
      ([entry]) => entry.userId,
    ),
  },
  products: {
    getById: products.getById,
    /** These products. Unknown IDs are left out */
    getMany: eachFound(async (ctx, ids: string[]) =>
      byId(ctx.local.products.getMany(ids)),
    ),
    /** The seller's products, narrowed by `options` */
    of: products.of,
    insert: products.insert,
    update: products.update,
  },
  purchases: {
    getById: purchases.getById,
    /** The buyer's purchases, narrowed by `options` */
    of: purchases.of,
    /** Purchases of these products, whoever bought them */
    ofProducts: fromAll(async (ctx, productIds: string[]) =>
      ctx.local.purchases.getAll({
        filter: { productId: { $in: productIds } },
      }),
    ),
    insert: purchases.insert,
    update: purchases.update,
  },
};

export type StoreDefs = typeof defs;

/** Plain tables */
interface Plain {
  handles: Pick<FullStore<HandleRecord>, "getById" | "insert" | "delete">;
  emails: Pick<FullStore<EmailRecord>, "getById" | "insert" | "delete">;
  apps: Pick<FullStore<App>, "getById" | "getAll" | "insert" | "update">;
  sentEmails: Pick<FullStore<SentEmailRecord>, "insert">;
}

export type BazaarStores = Bound<StoreDefs> & Plain;

/**
 * Store methods and plain tables a deployment adds. Methods of a store core
 * has join its own (same name: the deployment's), bound with the same
 * context and route, so methods built on others reach them too.
 */
export interface StoreExtension {
  defs?: Defs;
  plain?: Record<string, unknown>;
}

/** The stores over this server's tables; `route` sends calls elsewhere */
export function createBazaarStores(
  local: LocalStores,
  appData: () => AppData,
  route?: Route,
  extension: StoreExtension = {},
): BazaarStores {
  const all = mergeDefs(defs, extension.defs);
  // `stores` is set once built
  const ctx: StoreContext = {
    local,
    appData,
    stores: {} as BazaarStores,
  };
  const stores = {
    ...bind(all, ctx, route),
    handles: local.handles,
    emails: local.emails,
    apps: local.apps,
    sentEmails: local.sentEmails,
    ...extension.plain,
  } as unknown as BazaarStores;
  ctx.stores = stores;
  contexts.set(stores, { ctx, defs: all });
  return stores;
}

/** Core's methods with `more` joined in */
function mergeDefs(base: Defs, more: Defs = {}): Defs {
  const all: Defs = { ...base };
  for (const [store, methods] of Object.entries(more)) {
    all[store] = { ...all[store], ...methods };
  }
  return all;
}

/** The context and methods of each stores object */
const contexts = new WeakMap<BazaarStores, { ctx: StoreContext; defs: Defs }>();

function entry(stores: BazaarStores) {
  const found = contexts.get(stores);
  if (found == null) throw new Error("Not stores from createBazaarStores");
  return found;
}

export function storeContext(stores: BazaarStores): StoreContext {
  return entry(stores).ctx;
}

/** Every method `stores` has, a deployment's included, for running a routed call */
export function storeMethods(stores: BazaarStores): Defs {
  return entry(stores).defs;
}

/** This server's tables under `stores`, for jobs over this server's rows */
export function localStores(stores: BazaarStores): LocalStores {
  return storeContext(stores).local;
}

export { defs as storeDefs };
