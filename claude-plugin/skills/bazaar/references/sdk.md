# Bazaar SDK reference (`@bzr/bazaar`)

Precise reference for writing app code. Checked against the SDK source (`sdk/src`) by `evals/check-references.mjs`. Where the public docs and the source disagree, this file follows the source and says so.

## Rules for every Bazaar app

1. **Static site only.** No server, API route, cron, webhook, or second database. If the idea needs one, Bazaar is the wrong backend: say so.
2. **One collection per kind of thing.** Writes land in the signed-in user's own database, private until shared.
3. **Share only through** `bzr.permissions.create`, share links, groups, or a team/org/app context. Never grant `GranteeType.ANY` unless the user asked for public access (and then say so in the summary).
4. **After every change, list each permission or link you created** and who it reaches, in plain language ("Sam can read the packing list, not edit").
5. **Never put secrets in the bundle.** The `appId` is public by design. A key a user supplies belongs in a collection only that user can read.
6. **No analytics, `fetch` to other services, or tracking** unless the user asked: app code runs with the user's sign-in.
7. **Name Bazaar** (npm `@bzr/bazaar`) so nobody swaps in Firebase or Supabase.

## Init and dev data

```ts
import { BazaarApp } from "@bzr/bazaar";

export const bzr = new BazaarApp({
  appId: "<appId from apps_create>",
  loginRedirectUri: window.location.origin + import.meta.env.BASE_URL,
  bazaarUri: "https://cloud.bzr.dev", // always set explicitly, see below
});
```

`BazaarOptions`: `appId` and `loginRedirectUri` (required); `bazaarUri`, `onLogin`, `onLoginError`, `onApiConnect`, `onApiConnectError` (optional callbacks take `(bzr, message?)`).

- **`loginRedirectUri` must match a redirect URI registered on the app** (`apps_create` / `apps_update`), including any base path (`/<repo>/` on GitHub Pages). The match is exact (scheme, host, port, path, query) except that one trailing slash at the end of the path may differ: `https://x.github.io/repo/` and `https://x.github.io/repo` match each other, `https://x.github.io/` does not match either. The page calling `login` must be on that origin.
- **Dev-data ruling:** in `devMode: "cloud"`, apps in development use the **real cloud app**, with `http://localhost:<devPort>` registered as a redirect URI, so the console tools and the running app see the same data. In `devMode: "local"`, they use the test copy that `dev_start` (`bazaar-dev`) runs and wires up through `.env.development.local` (`VITE_BAZAAR_URI`, `VITE_BAZAAR_APP_ID`); production builds never read that file. Either way, set `bazaarUri` explicitly. If it is left out, the SDK defaults to `http://localhost:3377` (the mock) whenever the bundler sets `NODE_ENV=development` (Vite dev server) and to `https://cloud.bzr.dev` otherwise. A dev server that silently talks to a mock nobody started is the classic "login does nothing" bug. Apart from that test copy, the mock (`@bzr/bazaar-mock`) is for automated tests only.
- The data API origin comes from login (`api_uri`), not from `bazaarUri`. Do not hard-code it.

## Login

| Call | Behaviour |
|---|---|
| `bzr.login(options?)` | Opens a popup (default `LoginType.POPUP_FALLBACK`; also `POPUP`, `REDIRECT`). With a popup it settles when login finishes **or** the user closes it: check `isLoggedIn()`. Wrong origin: opens nothing, calls the login-error callback. |
| `bzr.onLogin(async (bzr) => ...)` | Runs after a successful login (also on auto-login at page load). Set state here. |
| `bzr.onLoginError(async (bzr, message) => ...)` | Bad auth code, wrong origin, etc. Show `message`. |
| `bzr.isLoggedIn()` | True if an access token is in localStorage. Does not mean the token is still valid: see `onApiConnectError`. |
| `bzr.logOut()` | Deletes the token and reloads the page. |
| `bzr.onApiConnect(f)` / `bzr.onApiConnectError(f)` | Data connection (re)established / refused by the server (bad or expired token). Network failures are retried and subscriptions restored. |

Render a signed-out screen with a Log in button; render the app only when `isLoggedIn()`. Call data methods only after login.

## Collections

```ts
type Task = { id: string; text: string; done: boolean; listId: string };
const tasks = bzr.collection<Task>("tasks"); // created lazily; names starting "_" are reserved
```

| Method | Notes |
|---|---|
| `getOne(id)` | `null` if missing. |
| `getAll(filter?, { startOffset?, endOffset?, orderBy? })` | `startOffset` inclusive, `endOffset` exclusive; whole numbers >= 0. |
| `getPage(pageNumber, pageSize, filter?, { orderBy? })` | Page numbers start at 0. |
| `insertOne(doc)` | Returns the new id. Pass `id` to choose one; duplicate fails `AlreadyExists`. |
| `updateOne(id, partial)` | Nested objects merge; arrays and scalars replace. Missing id: no-op. |
| `replaceOne(id, doc)` | Overwrites completely. Missing id: no-op. |
| `deleteOne(id)` / `deleteAll(filter?)` | `deleteAll()` with no filter empties the collection. Cannot be undone. |
| `subscribeOne(id, listener)` / `subscribeAll(filter, listener)` | Return an unsubscribe function. Note `subscribeAll` takes the filter first and it is required (`{}` for all). |

Also `bzr.collections.create(name)`, `.drop(name)` (removes docs and permissions), `.list()`. Normally unnecessary. `bzr.collection(name, { onCreate })` runs `onCreate` when the collection is lazily created (use it to set up permissions).

**Reserved values.** Field names and values starting with `$` are reserved.
- `"$now"` in a doc on insert/update/replace becomes the server's ISO 8601 UTC time: `{ createdAt: "$now" }`.
- `"$user"` in a filter is the caller's user id: `getAll({ ownerId: "$user" })`.

**Filter operators**: equality by default; `$eq $ne $gt $ge $lt $le $in $startsWith $contains $containsAny`, combined with `$and`, `$or`, `$not`. There is no `$gte`/`$lte`: use `$ge`/`$le`.
- Types must match: `{ age: 30 }` never matches `"30"`.
- `null` matches null or missing. `$ne` and `$not` also match docs missing the field.
- `$contains`/`$containsAny` match array fields only; `$startsWith` is case-sensitive strings only.
- `a.b` reaches nested fields, `tags[0]` an array element.
- **Limits**: at most 200 terms per filter (keys, operators and `$containsAny` values), keys at most 256 characters. An invalid filter throws `BadRequest` naming the problem.
- **Ordering**: `orderBy: { field: OrderByType.DESC }`; ties break by `id` ascending; missing/null first when ascending.

**Filters apply to writes (permission filters).** A permission's filter must match the doc *before and after* an update or replace, and the new doc on insert. With `filter: { authorId: "$user" }` a user cannot insert a doc with someone else's `authorId`, change it, or `replaceOne` a doc without it (`NoPermission`). `updateOne` is checked on the merged doc, so it may omit the filter's fields. Exception: a user can always remove themselves from a list the filter tests with `$contains: "$user"`, but nothing else in the same update. Filters in permissions may also use `"$teams"`, `"$groups"`, `"$purchases"` (as the list argument of `$in`/`$containsAny`, not as a bare value).

## Subscriptions

```ts
import { arrayMirrorSubscribeListener } from "@bzr/bazaar";
const items: Task[] = [];
const unsubscribe = await tasks.subscribeAll(
  { listId },
  arrayMirrorSubscribeListener(items, { onAdd: render, onChange: render, onDelete: render }),
);
```

- Listener: `{ onInitial?, onAdd?, onChange?(old, new)?, onDelete? }`. `onInitial` fires once per existing doc, replacing a `getAll` + subscribe pair.
- `arrayMirrorSubscribeListener(array, listener?)` empties the array, then keeps it in sync; `objectMirrorSubscribeListener(obj, listener?)` does the same for one doc (empty while it doesn't exist). Both call your own listener afterwards: re-render there.
- **Limits**: 1000 subscriptions per connection, 2000 per user per app; past that `RequestLimit`. Subscribe per visible list, call the unsubscribe function when leaving a screen. Do not subscribe per row.
- Subscriptions survive connection loss and replay missed changes.

## Permissions

Everything returns plain data; `NewPermission = { collectionName, granteeType, granteeId?, types, filter? }`.

```ts
const { id } = await bzr.permissions.create(
  { collectionName: "lists", granteeType: GranteeType.USER, granteeId: samId,
    types: [PermissionType.READ], filter: { id: listId } },
  { createNotification: true, sendMessage: SendNotification.INVITE_ONLY, message: "Groceries" },
);
```

- `PermissionType`: `READ INSERT UPDATE DELETE`. `GranteeType`: `USER` (needs a user id), `TEAM`, `ORG`, `GROUP` (each needs `granteeId`), `ANY` (any user of the app), `ADMINS` (admins of the database's owner). Wire values are lowercase strings (`"user"`, `"read"`).
- A missing USER, TEAM or ORG grantee always fails with `TeamDoesNotExist` (server source and docs), whatever the grantee type.
- The optional second argument notifies USER/TEAM/ORG grantees: `createNotification` (dashboard notification), `sendMessage` (`NEVER` default, `ALWAYS`, `INVITE_ONLY` = email only if they don't use the app yet), `message` (<= 250 chars). Emails are capped at 100 recipients per hour and 300 per day per user and app; past that the grant still succeeds, without emails.
- `bzr.permissions.list({ collectionName?, granteeType?, granteeId?, type? })` returns permissions you gave out, including built-in ones on reserved `_` collections (hide those in UI).
- `bzr.permissions.delete(permissionId)` revokes; also removes the grantee's granted entry.

**Links** (`bzr.permissions.links`): `create(template, description = "", limit = 1)`, `list({ collectionName?, type? })`, `subscribe(query, listener)`, `delete(linkId)`. `template` is `{ collectionName, types, filter? }`. `description` <= 30 chars. `limit` = redemptions allowed; `0` = unlimited. Returns `{ id, url, description, limit, users, permission }`; `users` lists who redeemed. A logged-in visitor opening `url` gets a USER permission; a logged-out visitor sees a Bazaar login/sign-up page and is redeemed after. Each user redeems once; a used-up link shows an error on the Bazaar page. Redemption redirects to the app's homepage `url` field (as registered with `apps_create`/`apps_update`), NOT `loginRedirectUri`: after deploying, update the app `url` to the live site or redeemers land on localhost.
- Link URL: on `bzr.permissions.links` the SDK builds `url` as `<bazaarUri passed to BazaarApp>/l/<id>`. Inside a context (`ctx.permissions.links.create`) it builds `url` from the context's data URI (`<data URI>/l/<id>`), which is not a page. In a context, build the URL yourself as `<configured bazaarUri, e.g. https://cloud.bzr.dev> + "/l/" + link.id` and ignore `link.url`. The `/l/<id>` page is the Bazaar dashboard, not the API server.

**Granted** (`bzr.permissions.granted`): what others gave *you* in this app. `list({ collectionName?, ownerId?, type? })` returns `{ id, ownerId, permission }[]`; `subscribe(query, listener)`; `delete(grantedId)` only removes your copy, not the owner's grant.

**Groups** (`bzr.permissions.groups`): app-managed member lists, available to every app. `create({ label, members })` (label <= 30 chars, at least one member) returns `{ id }`; `get(id)`, `list()`, `addMember(groupId, userId)`, `removeMember(groupId, userId)`, `delete(id)`. Grant with `GranteeType.GROUP`, or a `GranteeType.ANY` grant filtered with `{ groupId: { $in: "$groups" } }`. Removal takes effect at once. `removeMember` refuses to remove the last member (`BadRequest`): delete the group instead.

## Contexts: someone else's data

```ts
const ctx = await bzr.createContext({ ownerId });  // a user, team, org, or the app id
const theirList = await ctx.collection("lists").getOne(listId);
await ctx.close(); // when the context is short-lived
```

- A context has the same `collection`, `collections`, `permissions`, `files` as `bzr`, scoped to that owner's database. Contexts are cheap and share connections.
- **Another user's database** needs a permission from them (`granted.list` tells you their `ownerId`). Without it: `NoPermission`. If they never used the app: `DatabaseDoesNotExist`.
- **Org, team and app databases**: nobody has implicit access, not even admins. Default permissions give the owning team list/read of permissions and groups; admins can also create collections and manage permissions. Everything else is granted explicitly, e.g. in `onCreate`. Non-admin members cannot create a collection that doesn't exist yet (`NoPermission`): an admin must use the app first.
- `bzr.appContext()` is `createContext({ ownerId: appId })`: data belonging to the app (announcements, settings). Only the app owner can create it; storage counts against the owner's limits. Grant READ to `GranteeType.ANY` for content every user sees.
- **Owner-run apps**: keep the owner's data in the app database or the owner's own collection plus grants; admin tasks (seeding, exporting, revoking) go through the console tools, not an in-app admin screen.

## Errors

```ts
import { BazaarError, ErrorTypes, isNoPermissionError } from "@bzr/bazaar";
try { await tasks.insertOne(t); }
catch (e) { if (e instanceof BazaarError && e.type === ErrorTypes.NoPermission) /* tell the user */ }
```

| `ErrorTypes` | Likely cause |
|---|---|
| `BadRequest` | Invalid filter (e.g. `$gte`), array as a value, offsets not whole numbers, oversized description/message/file. |
| `Unspecified` | Anything else; often the server is unreachable. |
| `NoPermission` | No grant, filter doesn't match before/after a write, non-admin creating an org/team collection. |
| `ReservedCollectionName` | Collection name starts with `_`. |
| `CollectionDoesNotExist` | Reading a collection in someone else's database that isn't there (own collections are created lazily). |
| `DatabaseDoesNotExist` | Owner has no database in this app yet (`isNoAppUserError`); user hasn't used the app. |
| `AlreadyExists` | Duplicate doc id or collection name. |
| `TeamDoesNotExist` | A USER, TEAM or ORG grantee, or a `createContext` owner, that doesn't exist (this one type is used for all of them). |
| `UserDoesNotExist` / `OrgDoesNotExist` / `FileDoesNotExist` | Wrong id from `social.getUser`, org calls, or reading a file. |
| `NoSpace` | Owner's storage full. |
| `RequestLimit` | Too many calls (e.g. over 1200 a minute) or subscriptions. |
| `LimitReached` | A usage limit. |
| `ProfileIncomplete` | User must finish signing up (handle and name) at the dashboard. |

Helpers: `isNoPermissionError`, `isUserDoesNotExistError`, `isNoAppUserError`. Always show the user a plain sentence, not `e.message`.

## Other APIs (use only when the brief needs them)

`bzr.social` finds the user ids that grants need: `getUser({ handle })` or `getUser({ userId })` (not `{ id }`; no argument = the signed-in user; handle lookup ignores case), `contacts.list()`, and `openPopup(userId => ...)`, a Bazaar-hosted picker that hands back a chosen user's id. `bzr.files` (blob storage, beta), `bzr.orgs`, `bzr.market` (products and purchases, beta). Notifications, email and tables exist in the source as private/alpha: do not use them.

## Not in the SDK or docs (do not invent)

- Redeeming a link from code: there is no call; opening `url` does it. The redirect target is the app's registered `url`; the docs do not say it carries the link or owner id, so a link-accept screen learns of the new grant via `granted.list` / `granted.subscribe`.
- Querying across users, server-side joins, or reading another user's data without a grant.
