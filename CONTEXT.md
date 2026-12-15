# CONTEXT.md — Domain Glossary

## What is Bazaar?

Backend-as-a-service for single-page apps: auth, realtime NoSQL and SQL DBs, permissions that double as sharing, social features, selling, no server costs for app developers. Data lives in per-owner app DBs (user, team or org), not in the app's backend.

## Key Domain Terms

| Term | Definition |
|---|---|
| **App** | A registered OAuth2 client application owned by a developer or an org (`ownerType`). Has id, name, URL, redirect URIs. |
| **App team / app DB** | Every app has a team with the app's ID (`kind: "app"`), owned by the app's user or org. Its DB, `{appId}_{appId}`, holds the app's own content; the app team grants others what they may read or write. Storage comes from the owner's app storage pool (`Limits.appStoragePool`). |
| **User** | An account holder with id, email, handle, name. Authenticates via OAuth2. |
| **Team** | A group of users that owns app databases. Every user has exactly one primary personal team (where teamId = userId). Orgs also have a primary team plus optional sub-teams; everyone in an org (its admins, the people of its sub-teams) is in its primary team. Teams have **admins** and **members** (see Admin vs Member below). |
| **Organization (Org)** | A multi-user entity (like a company) containing teams. Has its own admins, members and apps. |
| **ownerId** | Always a team ID — never a raw user ID. Four owner types: (1) **User (personal)**: ownerId = userId (user's primary team, `ownerType: "user"`, `primary: true`, immutable). (2) **Org (primary)**: ownerId = orgId (org's primary team, `ownerType: "org"`, `primary: true`). (3) **Org (sub-team)**: ownerId = teamId (non-primary team within an org, `ownerType: "org"`, `primary: false`). (4) **App**: ownerId = appId (the app's team, `kind: "app"`, `primary: false`, `ownerType` user or org = the app's owner). |
| **App DB** | Per-app database named `{ownerId}_{appId}`. One per team-app pair. Contains collections, tables, and reserved collections (`_permissions`, `_groups`, `_files`, `_table_migrations`). |
| **CollectionDB** | Server-side interface for schemaless document access (NoSQL-style). Document-oriented: fetch-by-ID is the primary access pattern. DDL operations (create/drop/list collections) live on `.schema`. |
| **Collection** | Schemaless document container within a CollectionDB. Stores JSON documents with required `id` field. |
| **TableDB** | Server-side interface for schema-defined table access (SQL-style). Query-oriented: `query(table, { select, where, orderBy })` is the primary access pattern, with `getById` as a convenience shorthand. DDL and column migrations live on `.schema`. Independent from CollectionDB (no shared base). |
| **Table** | Schema-defined container within a TableDB. Coexists with collections in the same DB using different storage prefixes (`c$` vs `t$`). |
| **Document** | A single JSON object in a collection. Has a required `id` field (auto-generated). |
| **Row** | A single record in a table. Has a required `id` field (string). Typed columns defined by schema. |
| **Permission** | A grant of access (read/insert/update/delete) on a collection or table to a grantee. Permissions serve dual purpose: access control within teams AND sharing/collaboration between users. |
| **Grantee** | Recipient of a permission. Types: `user` (single user), `team`, `org`, `group` (custom group), `any` (everyone). |
| **Filter** | Query predicate supporting operators (`$eq`, `$ne`, `$gt`, `$ge`, `$lt`, `$le`, `$contains`, `$containsAny`, `$in`, `$startsWith`) and logical combinators (`$and`, `$or`, `$not`). Special tokens (`$user`, `$teams`, `$groups`, `$purchases`, `$now`) resolve server-side. |
| **Link** | A shareable URL that templates a permission. When redeemed, creates the actual permission in the target DB's `_permissions` collection. Has optional usage limits. |
| **Group** | A reusable set of user IDs stored in `_groups`. Can be used as a grantee type for bulk permission grants. |
| **Contact** | A relationship between two users. "Connected" status is mutual (both sides must accept) and enables email visibility. |
| **Product** | An item sold through an app. Can be one-time or recurring (day/week/month/year). The deployment's market decides who may sell (`Market.sellRefusal`). |
| **Product group** | Free-text `group` label on a product. Products of the same seller, app and group are alternatives (e.g. tiers): a buyer can hold one active subscription per group and switches between them instead of subscribing twice. Unrelated to user **Group**s. |
| **Purchase** | A transaction record — either single (one-time) or subscription (recurring). |
| **Tool grant** | What a user let a tool (the `bzr` CLI, MCP clients) do with their account: scopes (`apps:read`, `apps:write`, `data:read`, `data:write`), which apps (all, only these, all except these), until when. Its tokens (`bzr_at_…`) reach only the REST routes that name one of its scopes; a data scope swaps for a short app token in an app the user manages, checked against the grant on every use. Listed, changed and ended under Account → Connected tools. Not an app login: apps get OAuth2 sessions. |
| **Granted Permission** | A record in the bazaar system DB tracking that a permission was granted to a user/team. Acts as a lookup index — the actual access control record lives in the app DB's `_permissions`. |

## Admin vs Member

- **Data access** (`appData.openFor`): No distinction. Admins and members are treated identically — both go through `_permissions`.
- **Team/org management** (REST API): Only admins can invite/remove members, promote/demote, accept requests, rescind invites, add/remove org admins.
- **Org visibility**: by tier, each adding to the one before: anyone (id, handle, name), invitee (+ owners, team admins), member (+ members, creation date), team admin (+ invites, requests). A deployment adds its own fields per tier (`Extensions.shown`). Apps: at most member.
