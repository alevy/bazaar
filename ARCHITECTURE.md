# Architecture Details

How core's server works inside, and what surprised us there: DB layer, storage, permissions, the seams Bazaar's cloud plugs into, data in the wild. Read the section you work on (`grep -n '^## ' ARCHITECTURE.md`).

Terms: `CONTEXT.md`. Authorization rules: `API_INVARIANTS.md`. Running, testing, publishing: `DEVELOPMENT.md`.

---

## Core and the cloud

This is core: one server, no account limits and no payments. Bazaar's cloud (a separate codebase) composes it: it imports core's parts and adds its own around them. Nothing here names the cloud or what it adds; the interfaces are neutral:

- `server/limits/hooks.ts`: `Limits`, what accounts may do and store (storage, API calls, downloads, teams, org members, email, audit logs, listing, moving an app to another owner), the refusals' messages, and `membersChanging`/`membersChanged` (an org's primary team people change: before saving, which may fail, and after). Default `noLimits`. A deployment calls `setLimits` at startup.
- `ServerConfig.extensions`: `shown` (fields a deployment adds to your own record, an org by viewer tier, a profile; `server/utils/shown.ts`), `auditCategory` (its own routes' audit category, asked first).
- `server/market/hooks.ts`: `Market`, who may sell and where a product's price lives, under the products and purchases API (`api/market.ts`). Default `noMarket`: nobody sells. A deployment calls `setMarket` at startup.
- Store partitions (`server/bazaar/partition.ts`): each store method says whose rows it touches (`byOwner`, `found`, `fromAll`, …). Core runs them all on its own tables; `createBazaarStores(local, appData, route, extension)` takes a `Route` that sends calls elsewhere and a deployment's own methods and plain tables (`StoreExtension`), bound in the same context; `storeMethods(stores)` has them all, for running a routed call.
- Tables (`server/bazaar/schemas.ts`): `withTables(extension)` adds a deployment's columns and tables to core's, for `migrateBazaar` and `createLocalStores`.
- `AppData` (`server/appdata/index.ts`) is a class to extend: `createRefusal` (why a DB isn't created here) and `lockedMessage`.
- `ServerConfig`: `extensions` (routes at the root, routes under `/api/v1` mounted before core's, Socket.IO middleware after its authentication, CSP sources, record fields clients see, `atOwner` asked before core handles a request about an org or team, after authentication, which may answer instead, `onRevoked` after this server closed a revoked app's or token's sockets), `publicUrl()` (the API URL answers and listing icons name, asked each time), `getDataLocation` (the API that keeps another owner's data, for `createContext`). The dashboard's counterpart is `startDashboard(extensions)` (`frontend/src/dashboard.ts`, `extensions.ts`): a deployment starts the dashboard with its routes, nav, account cards, form fields and what an app's login goes back with (`appReturn`; core: nothing); `main.ts` starts it with none. Its styles import `app.css` and add their own sources.
- Blob stores (`server/blob/from-env.ts`): `blobStoresFromEnv()` makes the files, public (listing icons, `icons/`) and audit (`audit-logs/`) stores from `S3_BUCKET`, `PUBLIC_S3_BUCKET`, `AUDIT_S3_BUCKET` (each falls back to `S3_BUCKET`), for `ServerConfig.blobStore`, `publicBlobStore`, `auditBlobStore`.

The mock (`mock/`, run as `bzr mock` by the CLI in `cli/`) uses the same seams: `mockMarket` (anyone sells, buying takes no payment, the SDK's purchase popups are plain pages in `market.ts`) and, with `-c`, `fileLimits` from a config file (`config.ts`). `run.ts` starts it; the cloud starts its own mock with it.

## SQL Storage Prefixes

On SQL backends (SQLite, PostgreSQL), collections and tables are namespaced with prefixes:

| Prefix | Kind | Example |
|---|---|---|
| `c$` | Collection (document-style) | `c$tasks` stores the "tasks" collection |
| `t$` | Table (schema-defined) | `t$tasks` stores the "tasks" table |
| `_` | Reserved | `_permissions`, `_groups`, `_files`, `_table_migrations` (no prefix change) |

A collection and a table can share the same logical name (e.g., both "tasks") because they have different SQL prefixes. Existing databases are lazily migrated: unprefixed user tables are renamed to `c$` prefix on first open.

---

## PostgreSQL Namespace Mode

The PostgreSQL factory supports two namespace modes (`namespaceMode` option):

| Mode | Schema(s) | Table naming | Use case |
|---|---|---|---|
| `"prefix"` (default) | One schema per DB name (e.g., `bazaar`, `userId_appId`) | `c$` / `t$` prefixed | App databases |
| `"schema"` | Two schemas: `collections` and `tables` | Unprefixed logical names | Single-DB factories (e.g., bazaar system DB) |

Schema mode is designed for single-DB-per-factory use. The schema names are always `collections` and `tables` regardless of the DB name, and each is created only when a DB of its kind is opened: the bazaar DB opens only `tables`.

Postgres identifiers max out at 63 bytes; `{teamId}_{appId}` with UUIDs is 73. In prefix mode, a longer DB name's schema is its first 63 characters (what Postgres would truncate it to anyway), with the full name as the schema's comment so `list()` returns it.

---

## Dual Factory Architecture

Factory implementations live in `server/db/factory/` (mock, sqlite, postgres). Each factory creates both CollectionDB and TableDB instances by importing creators from `server/db/collection/` and `server/db/table/` respectively. The `DBFactory` interface is in `server/db/factory/types.ts`.

`app.ts` uses separate factories for the bazaar system DB and app databases:
- `bazaarFactory`: opens the bazaar system DB and the audit DB, once each at startup
- `appFactory`: given to `AppData` for all app DB operations (open, exists, list, drop)

Factories don't cache: each open returns a new instance. `AppData` (`server/appdata/index.ts`) keeps one entry per open app DB (its CollectionDB, AppDbStores, TableDB opened on first use, and the sockets holding it), shares one open among concurrent callers, and closes the DB when its last socket releases it. A DB is created only when the opener names its owner (`createFor`), and not when `createRefusal` gives a reason.

Each DB has one storage form: the bazaar and audit DBs are SQL tables (TableDB), app DBs keep their reserved collections (`_permissions`, `_groups`, `_files`) as collections and hold users' collections and tables.

On SQLite a collection DB and a table DB of the same name share one file handle; the factory closes it when the last of them closes.

Only the SQLite factory has `backup` (the dashboard's database export): SQLite's online backup into a file, then drops the triggers there, since they call `_bzr_notify`, a function registered on Bazaar's connection, and any write to the copy would fail elsewhere. Collection triggers feed subscriptions.

The Postgres TableDB reads a table's columns from `information_schema` once and keeps them for the instance's life; its own schema changes refresh them. A schema change through another instance or process isn't seen until reopen, so each DB is changed through one instance: the bazaar DB's, opened at startup (migrations included), and `AppData`'s per app DB.

---

## Store Abstraction

All handler access to reserved collections and bazaar tables goes through typed store interfaces (`server/bazaar/store.ts`: `FullStore<T>`, `createTableStore`, `createCollectionStore`).

- **Bazaar stores**: `server/bazaar/types.ts` (interfaces), `stores.ts` (`createBazaarStores`, table-backed), `schemas.ts` (columns and indices)
- **App DB stores**: `server/appdb/types.ts` (interfaces), `stores.ts` (`createAppDbStores`, collection-backed)

A query several callers repeat gets a named store method instead of a filter written at each call: `users.byEmail`, `users.byHandle`, `contacts.between(userId, contactUserId)`. Generic `getAll({ filter })` stays for one-off queries. Add one when a feature touches a repeated query.

`config.stores` holds the bazaar stores. An open app DB (`AppDb`) carries its own stores; `appData.openFor` returns them scoped.

A table store reads and writes rows as documents, as the collection stores did: a `null` column is left out of the returned record and of subscription changes, a field set to `undefined` in an update is left unchanged (to clear a column, set `null`), and a field the table has no column for is an error (SQL TableDBs would drop it silently).

`appStores.files.update` merges (`updateOne`): a key left out of a nested object survives. To replace file metadata use the scoped `db.replaceOne`.

SQL table subscriptions are in-process: a write notifies the subscribers of the TableDB it went through. No cross-process notify for tables, even in Postgres `notify` mode. Bazaar contacts, links, notifications and granted permissions subscribe through them.

---

## Bazaar Tables

`server/bazaar/schemas.ts` defines one column per field of each record type (`server/types/db-records.ts`) through `columns<Record>()`, so a record field without a column, or a column that isn't a field, fails typecheck. Fields only attached to API responses (e.g. `Contact.request`) are excluded by name. Column types: `json` for arrays and objects, `datetime` for timestamps. A field becomes `required` only when every real row has it; columns that legacy documents may lack are nullable or have a default.

`migrateBazaar` (`server/db/lifecycle/migrate.ts`), run at startup: creates missing tables, adds missing columns (never drops or alters), creates indices (compound and unique ones in `bazaarTableIndices`). A failed migration stops the server. A new table goes into `collectionNames` and `bazaarTableSchemas`.

`teams.ownerId` stays nullable: login and org creation insert a team without it and set it right after (the ID is generated).

---

## Default Permissions (seeded by `migrateAppDB`)

When a DB is created, 7 permissions are automatically inserted into `_permissions`:

| # | Collection | Grantee | Types | Filter |
|---|---|---|---|---|
| 1 | `_meta_db` | team (owner) | read | none |
| 2 | `_permissions` | team (owner) | read | none |
| 3 | `_meta_db` | admins | read, insert, update, delete | none |
| 4 | `_permissions` | admins | read, insert, update, delete | none |
| 5 | `_groups` | team (owner) | insert | none |
| 6 | `_groups` | any | read, update, delete | `{ members: { $contains: "$user" } }` |
| 7 | `_files` | team (owner) | read, insert, update, delete | none |

A DB seeded before 3 and 4 existed keeps its full grants 1 and 2 until an admin replaces them (`API_INVARIANTS.md`).

Only the owner's admins manage a team DB (grants 3 and 4); members can't grant themselves, so a filter means what it says. The cost: an admin has to open an app in a team's DB before its members can use it, since apps can't set up on a member's first login.

Deleting the default grants of a team or org DB locks everyone out of it over Socket.IO. Recovery is the team admin REST API (`/api/v1/teams/:teamId/permissions`), which bypasses `appData.openFor`; bypass flows open with `appData.open(dbName, { createFor: teamId })`, which creates the DB if missing.

A new reserved collection is created in `migrateAppDB()`, which runs only when a DB is created: older app DBs lack it. Check `listCollections()` before reading a reserved collection of an old DB (a move once stopped at "Collection `_files` does not exist").

**App DBs.** Each app has a team whose ID is the app ID (`kind: "app"`, `primary: false`, owned by the app's user or org), so its DB is `{appId}_{appId}` (`isAppDb`). Code listing a user's or org's non-primary teams must leave app teams out (team lists, `maxTeams`). It has the usual seed and grants: the app's owner decides who reads or writes. The app team's admins are the app's user or its org's admins (`utils/app-team.ts`). App DB storage counts against the owner's app storage pool (`appStoragePool` in `db/lifecycle/quota.ts`, usage summed per owner in `utils/space.ts`).


---

## Permission Check Flow (`appData.openFor`)

`appData.openFor` (`server/appdata/index.ts`) is the one way to reach an app DB on a caller's behalf; the socket and SDK REST handler factories and `links:delete` call it. Server code that checked access itself (team admin permissions, granted permission lookups, the owner's and org admins' database list and export, `checkSpace`) uses `appData.open`, unscoped. It checks permissions and returns the DB, stores and TableDB already scoped to the permission filter (`appdata/scoped-db.ts`, `scoped-stores.ts`), so the filter never leaves the module. An ESLint rule keeps `appdata/`'s internals and `createAppDbStores` from being imported elsewhere.

1. **Own DB** — If `ownerId` is absent or equals `userId`: return immediate full access.
2. **Other DB** — Look up team by `ownerId` -> resolve user's teams/orgs/groups -> query `_permissions` for matching grants:
   - `granteeType: "user"` + `granteeId: userId`
   - `granteeType: "any"`
   - `granteeType: "admins"` if the user is in the `ownerId` team's `admins`
   - `granteeType: "org"` + `granteeId` matching user's org primary teams
   - `granteeType: "team"` + `granteeId` matching user's teams
   - `granteeType: "group"` + `granteeId` matching user's groups in that DB
3. If any matching permission has **no filter** -> unconditional access.
4. If all matching permissions have **filters** -> merge with `$or`, replace tokens (`$user`, `$teams`, `$groups`, and `$purchases` — product IDs of the user's active purchases in this app, looked up only when a filter uses it), apply row-level filtering. The scoped wrappers check a write on the doc it finds and on the doc it leaves: `updateOne` through `mergeDoc` (`db/collection/merge.ts`, what every backend merges with), table rows through `checkInsert`/`checkUpdate`. A doc may leave the filter only if the write just takes the caller out of lists (`isLeaving`, `appdata/scope-helpers.ts`), which is how a member leaves a group.
5. If no matching permissions -> access denied.

- A doc outside a filtered grant answers `NoPermission` (`checkFetchedDoc`), not `null`: a REST handler that treats every failed `getById` as 404 hides it.
- Refuse before side effects: a file write checks its metadata before writing the blob.
- A socket `update` (`table:replaceOne` included) must not create a row; `upsert` is for the scoped and store layers only.

---

## System Tables (Bazaar DB)

All tables below live in the **bazaar system database**, not in per-app databases. Table names are defined in `server/db/names.ts`. A deployment adds its own tables and columns (`withTables`).

**Account:**

| Table | Purpose |
|---|---|
| `users` | User profiles (id, handle, name, email, storage used, feature flags) |
| `teams` | Teams — personal primary teams, org primary teams, and org sub-teams |
| `organizations` | Organizations (contain teams) |
| `handles` | One row per user or org handle (id = the handle), so a handle can't be taken twice |
| `emails` | One row per user email (id = `emailKey`), so an email is one user only |

**Social & API:**

| Table | Purpose |
|---|---|
| `contacts` | User contacts and connection status |
| `connection_requests` | Pending mutual connection requests |
| `granted_permissions` | Index of permissions granted to a user/team across all apps (indexed by `granteeId` + `appId`). The actual access control record lives in the app DB's `_permissions` collection; this is a lookup index. |
| `links` | Sharing links across all apps (indexed by `ownerId` + `appId`). Per-app storage would require iterating every app DB to list a user's links. |
| `notifications` | User notifications (in-app), stored with the recipient; pushed to their devices unless sent with `push: false` (`push/deliver.ts`) |
| `notification_settings` | Which pushes a recipient takes, per app or for all apps (`appId` `*`): `push`, and from whom (`fromContacts`, `fromTeams`, `fromOthers`); no row: all (`utils/notification-settings.ts`) |
| `blocked_users` | Users a recipient blocked: their notifications are dropped (`utils/blocked.ts`) |
| `push_subscriptions` | A user's devices per app for Web Push (endpoint and keys from `PushSubscription`). An endpoint belongs to one user: its hash is the row's ID, and subscribing it again removes it from whoever had it. Gone (404/410) on a push: deleted. Dropped when the user ends the session that subscribed it (`sessionId`) or revokes the app. `serverKey`: the VAPID key it was subscribed with; with another one, no pushes |
| `sent_emails` | Log of sent emails |
| `api_usage` | API calls per user, UTC month, app and app DB owner (null: no app DB, or failed). Counted in memory by `utils/api-usage.ts`, added every minute; `lastAt` is the latest flush that added calls (the dashboard's apps list sorts by it). The same module refuses calls past the monthly allowance, from each user's month read again every minute. Kept for good: the dashboard's API calls page shows every month |
| `bytes_served` | File bytes downloaded per user, UTC month, app and app DB owner. A 304, HEAD or refused download adds nothing. Counted in memory by `utils/bytes-served.ts`, added every minute; the monthly download limit and the dashboard (`GET /users/api-usage`) read the user's month from it. Rows from before downloads counted against the downloader have no `userId`, are counted for no one and stay where they are on a move. `bytes_served_total` in `/metrics` has the server's total |

**Market:**

| Table | Purpose |
|---|---|
| `products` | Products for sale (recurring or one-time) |
| `purchases` | User purchases of products, stored with the buyer |

**Apps & OAuth2:**

| Table | Purpose |
|---|---|
| `apps` | Directory. Developer apps (OAuth2 clients) |
| `app_authorizations` | Saved app authorizations (also temporarily holds authorization codes) |
| `sessions` | Active OAuth2 tokens and sessions |
| `tool_grants` | What a user let a tool (the CLI) do: scopes, expiry, hashes of its code and tokens (`server/tools/index.ts`) |

Authorization for `granted_permissions` and `links` checks `_permissions` access in the relevant app DB (using `ownerId`), not in the bazaar DB itself.

## Filters

One meaning on every backend. `jsFilter` (`db/filter/filter.ts`) is the reference model: the mock DBs and subscriptions run it, scoped DBs check permission filters with it (`matchFilter`), and the SQL filters compile to the same selection. `tests/filter-equivalence.test.ts` checks it with random documents, rows and filters on mock, SQLite and Postgres.

Semantics (user docs: `website/.../features/collections.mdx` → Filtering):

- Typed: `$eq`, `$ne`, `$in` and the comparisons only match values of the same JSON type. `1` doesn't match `"1"` or `true`. Strings compare by code point, never by collation or case.
- `null` matches a null or missing field. `$ne` and `$not` are the exact complement, so they keep docs without the field: SQL wraps `NOT` in `COALESCE(…, FALSE)`.
- `$contains`/`$containsAny` match array elements only, `$startsWith` strings only (case-sensitive).
- Keys are paths: `a.b`, `tags[0]` (`fieldPath`). A comparison on data never errors; a non-matching type just doesn't match.

How each backend gets there:

- SQLite documents (`createSqliteFilter`, `typed: true`): `JSON_EXTRACT` plus a `JSON_TYPE` check; arrays through `JSON_EACH(data, path)`. `LIKE` ignores case, so `$startsWith` uses `substr`.
- Postgres documents (`pgFilter`): jsonb equality (`data->'k' = ?::jsonb`, typed, no casts that could fail), `jsonb_typeof` checks, strings compared `COLLATE "C"`. Collection indexes are on `(data->'k')` to match.
- Tables: columns have one type, so the TableDB first checks the filter against the schema (`tableFilterError`): unknown column, an operator the type doesn't support, or a value of another type is an `INVALID_QUERY` error, the same on every backend. Datetimes compare as ISO strings. Postgres compiles per query (`createPgColumnFilter`), as text columns need `COLLATE "C"`.

Validation fails closed. `filterError` rejects unknown operators (once silently ignored, so `$gte` matched everything), arrays or objects as values, and wrong operand types. Payload schemas use it (`filterSchema`, tokens allowed), so callers get a `BadRequest` naming the problem; `getFilter` throws `FilterError` for anything else. A stored permission filter that fails it grants nothing (`resolvePermissions`). Payload filters also have at most `maxFilterTerms` terms. `jsFilter` parses each key's path once, when the filter is compiled: subscriptions run the predicate on every change.

New operator: `FilterType` + `jsFilter`, `createSqliteFilter`, `pgFilter` and `createPgColumnFilter`, `BINARY_OPS` (`operators.ts`), `OPERANDS` and `COLUMN_OPS` (`filter.ts`), a leaf in the equivalence test's generators, and the user docs.

## Queries

Collections and tables behave the same on every backend, as the DB spec says (Executable specs).

- Order (`db/order.ts`): each `orderBy` key in turn, then id ascending; no `orderBy` is id order. Missing/null first, then numbers, strings (code point), booleans (false first), arrays, objects; arrays and objects tie with their own kind. `desc` reverses a key. SQL builds it from a type rank plus the value (`orderByClause` in each collection backend; `buildColumnOrderByClause` for tables: `NULLS FIRST/LAST`, `COLLATE "C"` on Postgres text).
- Checks before running (`db/query.ts`): offsets and limits are whole numbers ≥ 0; table `orderBy`/`select` name columns, not json ones. `INVALID_QUERY`.
- Filter and orderBy keys come from callers: into SQL only through an accessor that quotes them (`jsonPath` in `db/collection/sqlite.ts`, `jsonbField`, `escKey`, `q`). `renumberParams` skips `?` inside quotes.
- Every TableDB returns `datetime` as an ISO string; wrap in `new Date(...)` where a `Date` is needed (oauth2-server throws on `expiresAt`).
- Never query Postgres `information_schema` per request: ~4 ms CPU each, ~40× an indexed lookup.
- An unindexed `$contains` reads the whole table. Index json arrays queried that way with a `contains` index; count scans with `pg_stat_user_tables` deltas around a load run.
- `getMany` keeps the order of the ids asked for. Lists of collections and tables are sorted. Subscribers get copies, and nothing for a write that changed nothing.
- Tables (`db/table/schema-shared.ts`): each backend checks a write with `checkInsert`/`checkUpdate` and a schema change with the `*Error` helpers before touching SQL, so all refuse the same things with the same message (`INVALID_ROW`, `INVALID_SCHEMA`). Defaults are applied in JS, values normalized (datetimes to ISO text, also in filters via `tableWhere`), `insertMany` is atomic, unique index clashes are `DUPLICATE_VALUE`. `alterColumn` converts values in JS (`convertValue`): SQLite rebuilds the table, Postgres retypes the column and rewrites the values in a transaction. `describeTable` reads defaults back from the DDL. A `contains` index (`createIndex(…, { contains: true })`, json columns only) is a GIN `jsonb_path_ops` index on Postgres, which serves `$contains` (`@>`); SQLite and the mock have none to make. The bazaar DB has them on team and org membership (`bazaarTableIndices`).

## Executable specs

Each seam has a spec in `server/tests/<seam>-spec/`. `rules.ts` is what a human checks: one sentence per rule, decision tables as data (`tests/spec/decide.ts`: a rule holds for listed values of some dimensions; a test checks that exactly one rule holds for every case). The test checks the code against the rules: every case of a small table, random sequences for the rest. `mutants.ts` lists bugs the spec must catch; `pnpm spec:mutants [seam…]` (in `server/`) plants each, runs the spec, and fails if one survives (or the spec fails unmutated). `tests/spec/mutants-text.test.ts` fails when a mutant's text isn't in its file exactly once. On PRs, CI runs `--changed`: the mutants of changed files, and all of a seam's when its spec folder or `tests/spec/` changed. `SPEC_RUNS` sets the random runs (default per spec). Parts of `API_INVARIANTS.md` are generated from the rules (`tests/spec/doc.ts`: each event's permission, and the `<!-- spec:… -->` blocks); `pnpm spec:doc` writes them, `doc.test.ts` fails while the file differs. Backends agreeing isn't the behavior being right: write the model from the rule. A spec step must not do the code's work (a move step that wrote `homes` itself hid a move that didn't).

- **Permissions** (`perm-spec/`): who may do what in an app DB (`resolvePermissions`), the grants a new DB starts with, and the fields of user and org records each viewer sees (`utils/shown.ts`). `model.ts` looks up the rule for a request and works out the filter; every table case and random grant sets run on each backend.
- **DB** (`db-spec/`): what collections and tables do on every backend. Random call sequences (fast-check commands) run on every backend at once and on `model.ts`, plain maps that work out each answer and subscription change (filters: `jsFilter`, checked in `filter-equivalence.test.ts`); errors match the model by type and each other by message. Column changes and indexes, which the model leaves out, are compared with the mock. Migrations: a bazaar DB of random older schema migrates to the fresh one.
- **API** (`api-spec/`): each socket event's access type and target in another owner's DB (`socketRoutes`), the team routes as a decision table, and what REST answers show of users and orgs (the permission spec's fields). The socket and SDK half runs in the SDK's e2e tests (`sdk/test/e2e/api-spec.test.ts`): every event with no grant and with each grant one step off its own, by raw socket and through the SDK; `rest.test.ts` runs every team case over HTTP.

## Login and popups

- Management UI (login, purchases, account) opens in a `window.open` popup on the Bazaar origin, not an iframe: Chrome partitions `localStorage` by top-level site, so a dashboard iframe inside an app doesn't see its token. WorkOS AuthKit's hosted UI also sends its own `frame-ancestors` list, with no customer allowlist ([workos/authkit#70](https://github.com/workos/authkit/issues/70)).
- Popups post to `window.opener` (a popup's `window.parent` is itself). `window.open` must run in the click handler before any `await`, or the browser blocks it.
- A login path that sends a new user to `/onboarding` stores `authReturnTo` first, or an OAuth popup sign-up ends on the dashboard without a token. Never store a `/login` URL there (loops). `sessionStorage` doesn't survive a hop between the API and dashboard hosts.
- Incomplete profiles are gated per surface (`server/middleware/profile-gate.ts`): a new JWT route is gated unless mounted with `allowIncompleteProfile: true`. The dashboard sends a 403 `type: 31` to onboarding, a 401 to logout.
- `/oauth2/token` errors are `{ error: { message } }`, not OAuth2's `error` string (`@badgateway/oauth2-client` prints "OAuth2 error [object Object]"; the SDK reads `parsedBody.error.message`). It reads only `application/x-www-form-urlencoded`.
- Tools (the CLI, MCP clients) get their own grant, not an app login: OAuth 2.1 with the dashboard's `/connect` page as consent, separate endpoints (`/api/v1/tools/*`) and table (`tool_grants`), so app OAuth stays as it is. RFC 8414 metadata, RFC 9728 metadata for `/mcp`, RFC 9207 `iss` in the consent answer, `resource` stored per grant, deny-by-default routes (`authenticate(config, { tool })`). Clients are built in (`bzr-cli`) or describe themselves with a metadata document (CIMD, `server/tools/cimd.ts`), fetched with SSRF guards and cached, never stored. No DCR: the MCP spec keeps it only for older clients, and a name anyone registers proves nothing. Tool tokens don't reach the socket: a data scope swaps for an app token. `/mcp` calls this server's API at the address the request came in on, never a URL from the request (`Host`).
- One `app_authorizations` row per user and app is reused for every login: `saveAuthorizationCode` must overwrite every field of the new code (a stale `redirectUri` once skipped the `redirect_uri` check).

## Sockets

- A handler that throws exits the server (`unhandledRejection` in `app.ts`). `routes/api.ts` registers handlers through `on()`, which answers "Internal error" instead: register new events the same way.
- `sendResult` returns `null` both after sending a 500 and for a `null` value: answer nullable lookups with `sendNullable`, or the request hangs. `Joi.string()` refuses `""` without `.allow("")`.
- `connect_error` fires for refusals and for every failed retry while the network or server is down. `socket.active` tells them apart: true = socket.io keeps retrying, false = the server refused. Never log out on any `connect_error`.
- Server-side subscriptions die with their socket (`socket.changefeeds`); the client's old listener just goes quiet. Read and subscribe aren't atomic: subscribe first, read after, hold back changes during the read (`sdk/src/api/connection.ts`).
- `disconnectSockets(true)` tells the client the server disconnected it, and socket.io never reconnects from that. To make clients reconnect (and hear why they're refused), close the transport: `socket.conn.close()`.

## Deployment settings

Nothing in core names a host or address of its own; the env does:

- `EMAIL_FROM`: sender of the instance's emails (invites, join requests, notifications). `USER_EMAIL_FROM`: sender of emails users send through `v1:email:*` without a verified org domain, Reply-To the user. Both required unless `EMAIL_PROVIDER=mock` (`email/env.ts`).
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url P-256 pair), `VAPID_SUBJECT` (`mailto:` or `https:` URL push services may contact): Web Push (`push/env.ts`). None set: no push. Only some, not a pair or not a contact: the server doesn't start. Every server of a deployment needs the same pair: a push goes out from the sender's server to devices subscribed with the key they got. The mock makes a pair per start unless set.
- `DASHBOARD_URL`: linked in invite and join request emails; without it they say "Open the dashboard".
- `SUPPORT_EMAIL`: named in the product limit error; without it the error names no one.
- Dashboard (build time): `VITE_TERMS_URL`, `VITE_PRIVACY_URL` (the terms line under sign-in; hidden without both), `VITE_OG_IMAGE` (absolute URL for link previews; default `/og.png`).

## Metrics

`/metrics` on `METRICS_PORT` (`metrics.ts`). Nobody is emailed about errors or sign-ups; alerts come from the deployment's Prometheus, details from the logs.

- `bazaar_errors_total{source}`: errors someone should look at, each also logged with its `source`. Core: `http` (500s). `errorReporter(source)` adds a source and starts its count at 0, so the first error is an increase.
- `bazaar_users_created_total`, `bazaar_orgs_created_total`.

## Email

- Brevo's SDK types lag its API: new domains answer `dkim1Record`/`dkim2Record`, not `dkim_record`. Only a run against real Brevo shows this.

## Data in the wild

Old rows don't match today's types; normalize where you read them.

- Users without handle or name (email-code sign-up or a first WorkOS login before onboarding; no backfill). `profileGuard` sends them through onboarding; their app tokens keep working.
- Migrated orgs can lack `admins`, `primaryTeam.invites`, `primaryTeam.requests`; a render throw makes Vue drop the whole component.
- `GET /organizations/` lists orgs where the user is in the primary team's `admins`/`members`/`invites`/`requests`, not `org.admins`: a user added only via `addAdmin` is missing.
- App `url` is often a bare hostname: prefix `https://` before using it as `href`.
- Old SDK bundles send legacy `granted_permissions:list`/`:subscribe` payloads (`{ collectionName }`, not `{ query }`). Keep accepting both; top-level `ownerId` is the grantee context.
