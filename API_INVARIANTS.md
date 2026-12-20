# API Invariants & Authorization Rules

Authorization constraints for every API endpoint. For domain terminology see `CONTEXT.md`. For implementation details (DB internals, permission check flow, system tables) see `ARCHITECTURE.md`.

Core: one server, no account limits and no payments. Bazaar's cloud adds those; its rules are in the cloud's own doc. Without limits nothing is limited by account: storage, API calls, downloads, teams, org members, the email API and audit logs (`server/limits/hooks.ts`, `noLimits`). Without a market nobody sells (`server/market/hooks.ts`, `noMarket`).

Generated from the executable specs (`server/tests/*-spec/rules.ts`, `ARCHITECTURE.md` → Executable specs): each event's permission column, and the parts between `<!-- spec:… -->` markers. Change the rules, then run `pnpm spec:doc` in `server/`; a test fails while this file differs.

---

## Global Invariants

- **All Socket.IO connections require OAuth2 authentication.** Token is validated on connection via middleware.
- **All frontend REST endpoints (`/api/v1/`) (except login, OAuth2 token, profiles, listing icons, and link metadata) require JWT authentication.**
- **All SDK REST endpoints (`/sdk-api/v1/`) require OAuth2 Bearer token authentication** (same as Socket.IO). A file's `GET` also takes the token of its URL (`v1:files:getUrl`, see Files).
- **A filter or orderBy key is at most 256 characters.** Longer: a socket event answers `BadRequest`, `filter: a key can be at most 256 characters` (or `orderBy: …`).
- **A filter in a payload has at most 200 terms** (`maxFilterTerms`): keys, operators and `$containsAny` values; `$in` values and the IDs a token stands for don't count. More: `BadRequest`, `filter can have at most 200 terms`.
- **A malformed request isn't an error of ours.** A body that doesn't parse, or a malformed URL: 400 `{ message: "Invalid request" }`. Too large: 413 `{ message: "The request is too large" }`. A multer or multipart error on an upload (wrong field name, malformed form): 400 `{ message: "Invalid request" }`. None of these mails support. Other unexpected errors do, at most one email an hour per server: the first at once, the rest of that hour in one summary at its end (count, first and last time per message, a few in full). Nothing is dropped. A failing email provider doesn't take the server down.
- **Rate limits count per user and app, in memory, per server** (`server/limits/constants.ts`). Every Socket.IO event: 1200 per minute per event. Email: 100 recipients per hour, 300 per day, whichever event sends it. Push: 1000 recipients per hour, 5000 per day. SDK REST files: 300 uploads and 300 replaces per hour, 1000 downloads and 5 GB downloaded per hour. App tokens for tools: 60 per minute. Past a limit a socket event answers `RequestLimit`, SDK REST and app tokens for tools a 429 `{ type: RequestLimit, message }` with `Retry-After`; a notification or permission grant goes on without its push. The deployment may add monthly limits on a user's API calls and downloads (`Limits.apiCallLimit`, `Limits.downloadLimit`); without limits there are none. The other limits only log and count (`rate_limit_exceeded_total`) and refuse nothing unless the server runs with `RATE_LIMITS=enforce`.
- **A socket holds at most 1000 subscriptions** (`maxSubscriptionsPerSocket`), of any kind, and a user's sockets for one app at most 2000 together, per server (`maxSubscriptionsPerUser`, in memory). Enforced whatever `RATE_LIMITS` says. More answer `RequestLimit` until some are closed.
- **Socket events need no ack.** A call without one still runs and gets its audit row. Numeric event names are dropped.
- **Storage quota is enforced on writes: DB storage on insert, update and replace, and on creating a collection or table, blob storage on file upload and replace**, against the limit the deployment gives the owner (`Limits.storageLimit`, `Limits.appStoragePool`); refused with `Limits.refusals.storage` (core: "You have reached your storage limit. Delete data to make room."). Without limits there is none.
- **DB storage quota also covers file records:** an upload (its form fields and name) and `v1:files:updateMetadata`.
- **Production mode refuses to start with a secret published in the repo.** Production mode: `NODE_ENV` unset or anything but `development` and `test`. Refused: the `.env.local` and test JWT keys (by public key fingerprint, either half), and Postgres password `bazaar` (also as the fallback) when Postgres is used. The message names the settings, never values (`server/utils/dev-secrets.ts`).
- **No `X-Powered-By`. HTTPS responses carry `Strict-Transport-Security: max-age=31536000`**, without `includeSubDomains`. HTTPS as the proxy reports it (`X-Forwarded-Proto`, trusted in production mode).
- **The dashboard's HTML carries a Content-Security-Policy, report-only for now** (`server/middleware/csp.ts`, `enforceCsp` switches it to enforcing). Scripts from itself, styles from itself, images from itself and `data:`, connections to itself, plus the sources a deployment adds (`Extensions.csp`), no `object`, `base-uri 'self'`. No other site may frame it: `X-Frame-Options: DENY` (SDKs before 1.6 opened `/m/social` and `/m/org` in an iframe: those modals no longer show). Assets and API answers carry none.
- **`POST /api/v1/csp-report` takes browsers' violation reports, no login.** Logged as a warning (`CSP violation`), cut to 2000 characters; answers 204. Over 16 KB: 413.
- **User and org records reach clients only through `server/utils/shown.ts`.** No client gets WorkOS IDs. Your own record (`/users`, login answers) has your ID, handle, name, email, creation date, storage used and limits (null: none). An org goes out by the viewer's tier, each adding to the one before (`orgTier`, table below): anyone, requesters too, gets its ID, handle, name; invitees also its owners and its primary team's admins; members of its primary team also its members and creation date; that team's admins also its invites and requests. A deployment adds its own fields per record and tier (`Extensions.shown`), never removes any. Teams too (`teamFor`, every route that sends one: `/organizations`, `/organizations/:orgId`, `/organizations/find`, `GET /teams`, `PUT /teams/:teamId/requestMembership` and `leaveMembership` answers): below its admins, a viewer sees only their own invite or request. Other users' email goes only to themselves and connected contacts (`userFor`), never to org-mates as such. Apps get at most the member view (`appTier`): `organizations:get` and `organizations:list` by the user's tier, `teams:list` names owners by ID.

<!-- spec:perm-shown -->
What clients see (`perm-spec`, `api-spec`). An org, by viewer (`owner`: in its `admins`; `primaryTeam`: how they stand with its primary team, `unknown`: it has none). Team lists: `all`, the viewer's `own` entry, or `none`:

| Rule | owner | primaryTeam | Outcome |
| --- | --- | --- | --- |
| Owners see what members see, and manage it | yes | any | `id`, `handle`, `name`, `admins`, `createdAt`; team admins: all, members: all, invites: all, requests: all |
| Admins of its primary team also see who's invited and who asked | no | admin | `id`, `handle`, `name`, `admins`, `createdAt`; team admins: all, members: all, invites: all, requests: all |
| Members also see its members and creation date | no | member | `id`, `handle`, `name`, `admins`, `createdAt`; team admins: all, members: all, invites: own, requests: own |
| Invitees also see its owners and its team's admins | no | invited | `id`, `handle`, `name`, `admins`; team admins: all, members: none, invites: own, requests: own |
| Anyone, requesters too, sees its ID, handle, name, and their own request | no | requested, none, unknown | `id`, `handle`, `name`; team admins: none, members: none, invites: own, requests: own |

An org, to an app (`organizations:get`; `organizations:list` with its primary team):

| Rule | owner | primaryTeam | Outcome |
| --- | --- | --- | --- |
| Apps of owners, team admins and members see the member view | any | admin, member | `id`, `handle`, `name`, `admins`, `createdAt`; team admins: all, members: all, invites: own, requests: own |
| Apps of owners outside its team too | yes | invited, requested, none, unknown | `id`, `handle`, `name`, `admins`, `createdAt`; team admins: all, members: all, invites: own, requests: own |
| Apps of invitees see the invitee view | no | invited | `id`, `handle`, `name`, `admins`; team admins: all, members: none, invites: own, requests: own |
| Apps of anyone else see the public view | no | requested, none, unknown | `id`, `handle`, `name`; team admins: none, members: none, invites: own, requests: own |

Another user (`self`: the viewer; `connected`: a connected contact of the viewer):

| Rule | self | connected | Outcome |
| --- | --- | --- | --- |
| You see your own email | yes | any | `id`, `handle`, `name`, `email` |
| Connected contacts see each other's email | no | yes | `id`, `handle`, `name`, `email` |
| Anyone else sees a user's ID, handle and name | no | no | `id`, `handle`, `name` |

Your own record: `id`, `handle`, `name`, `email`, `createdAt`, `dbStorageUsedBytes`, `blobStorageUsedBytes`, `appDbStorageUsedBytes`, `appBlobStorageUsedBytes`; `/users` adds `dbStorageLimitBytes`, `blobStorageLimitBytes`, `appDbStorageLimitBytes`, `appBlobStorageLimitBytes`.

Never: `workosUserId`.
<!-- /spec -->

---

## 1. Authentication & OAuth2

REST API only. No Socket.IO endpoints.

### Endpoints

**Handles:**

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/check-handle` | None | Check if a handle is available |

**WorkOS AuthKit:**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/auth/config` | None | Get the auth method for the dashboard (`workos`, `dev` or `none`) |
| `GET` | `/auth/workos` | None | Get WorkOS authorization URL and `nonce` (only when WorkOS is configured) |
| `POST` | `/auth/callback` | None | Exchange WorkOS authorization `code` for JWT, with the URL's `state` and the browser's `nonce` (only when WorkOS is configured) |
| `POST` | `/auth/dev-login` | None, or `X-Dev-Login-Secret` | Log in by email without a code (non-production, or when `DEV_LOGIN_SECRET` is set) |
| `POST` | `/auth/check-handle` | None | Check if a handle is available |
| `POST` | `/auth/complete-profile` | JWT | Complete profile (handle + name) after first login |

**OAuth2:**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/oauth2/app/:appId` | None | Get public app info (id, name) |
| `GET` | `/oauth2/app_authorization/:appId` | JWT | Get user's existing authorization for an app |
| `POST` | `/oauth2/authorize` | JWT | Authorize an app and receive an authorization code |
| `POST` | `/oauth2/token` | Client credentials | Exchange authorization code for access token. A code works once: used again, 500 "Invalid grant: authorization code is invalid" |

**App Authorizations:**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/app_authorizations/` | JWT | List apps the user has authorized |
| `DELETE` | `/app_authorizations/:id` | JWT | Revoke an app authorization |

**Tool grants** (OAuth 2.1 for tools: the CLI, MCP clients; `server/controllers/tools.ts`):

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/.well-known/oauth-authorization-server` (root, not `/api/v1`) | None | RFC 8414 metadata: the dashboard's `/connect` page is the authorization endpoint |
| `GET` | `/.well-known/oauth-protected-resource/mcp` (root) | None | RFC 9728 metadata for `/mcp`: `resource` `<server>/mcp`, this server as its authorization server, the tool scopes |
| `GET` | `/tools/clients/:clientId?redirect_uri=` | JWT | The client's name, and for a client with a metadata document the `host` its client ID is on, if it may receive codes at `redirect_uri` (the consent page asks). Logged in only: it may fetch the document |
| `POST` | `/tools/authorize` | JWT | The consent page's answer: a pending grant and `{ redirectURL }` with `code`, `state` and `iss` (this server, RFC 9207), or `error=access_denied` with `deny: true`. `apps`: `{ only: [ids] }` or `{ except: [ids] }` (absent: all the user's apps, new ones too); malformed: `error=invalid_request` |
| `POST` | `/tools/token` | None (code + PKCE verifier, or refresh token) | `authorization_code` and `refresh_token` grants; RFC 6749 answers and errors |
| `POST` | `/tools/revoke` | None (the token) | RFC 7009: ends the grant of an access or refresh token; always 200 |
| `POST` | `/tools/apps/:appId/token` | Tool token (`data:read` or `data:write`) | An app token for an app the user owns or administers (else 403 "Tools reach the data of apps you own or administer") and the grant reaches: `{ access_token, token_type, expires_in, scope, api_uri? }`, 10 min (never past the grant), no refresh token. 60 per minute per user and app, then 429. Deletes the grant's run-out app tokens |
| `GET` | `/tools/grants` | JWT | The user's grants in use (no hashes), each with `apps` (`{ except: [] }`: all) |
| `PATCH` | `/tools/grants/:grantId` | JWT | Change which apps it reaches: `{ apps: { only } \| { except } }`; malformed: 400; another user's: 404 "Grant does not exist" |
| `DELETE` | `/tools/grants/:grantId` | JWT | End a grant; another user's: 404 "Grant does not exist" |

**MCP** (`server/routes/mcp.ts`, the tools from `mcp/`):

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/mcp` (root) | Tool token | MCP over Streamable HTTP, stateless, JSON answers. No token or a bad one: 401 with `WWW-Authenticate: Bearer resource_metadata="<server>/.well-known/oauth-protected-resource/mcp"`; a dashboard JWT: 401 "/mcp takes tool tokens only". The tools call this server's REST and data APIs with the caller's token, so its scopes, apps and read-only limits hold |
| `GET`, `DELETE`, others | `/mcp` | — | 405, `Allow: POST`: no stream, no session |

### Constraints
- `/mcp` calls this server's API at the address the request came in on (socket local address and port), never at a URL from the request (`Host`), which would let a caller send the server, with the token, to any host it reaches

- A dashboard JWT carries the user's `tokenVersion` (`ver`; none counts as 0). `POST /users/logout-everywhere` raises it, and a JWT with another version answers 401 `{ message: "Logged out. Log in again." }`. Checked on the user record `authenticate` already reads: no extra lookup. It also ends every app login (app tokens, their sockets on every server through `onRevoked`, their devices' push subscriptions) and every tool grant. There is no WorkOS unlink.
- App tokens (`POST /oauth2/token`) are stored only as SHA-256 hashes (`sessions.accessTokenHash`, `refreshTokenHash`); sessions from before are hashed, and their plain columns dropped, when the server starts (`migrateBazaar`). An app login ends after 30 days unused (1 day outside production); each use (connecting, an SDK REST request, a socket staying open) extends it, written once a thirtieth of that has passed. A socket extends its login only while the session still exists: one that missed its revoke closes when next due. A tool's app token never extends.
- `/auth/dev-login` is mounted only outside production mode or when `DEV_LOGIN_SECRET` is set (only ever on test deployments). Otherwise it returns 404.
- When `DEV_LOGIN_SECRET` is set, `/auth/dev-login` returns 401 unless the `X-Dev-Login-Secret` header matches (constant-time comparison). This applies in every env. Anyone with the secret can log in as any email, creating the user if needed.
- `/auth/config` returns `workos` when WorkOS is configured, otherwise `dev` only when dev-login works without a secret, otherwise `none` (the dashboard then shows no login form). Empty `WORKOS_*` / `DEV_LOGIN_SECRET` values count as unset.
- `/auth/callback` refuses unless `state` is the base64url SHA-256 of `nonce`: 400 "Sign-in expired or started in another browser. Try again.", before asking WorkOS. The dashboard keeps the nonce in `sessionStorage` of the tab (or AuthKit popup) that started the login, so another login's callback URL fails (login CSRF). Stateless: any server checks it.
- `/auth/callback` answers `logoutUrl` when WorkOS names the login's session (`sid` of its access token): WorkOS's logout URL for that session, returning to the dashboard root (`/` of `WORKOS_REDIRECT_URI`, an allowed sign-out redirect in WorkOS). The dashboard keeps it with the token and goes there on logout and after `POST /users/logout-everywhere`: dropping the JWT alone keeps the WorkOS session, and the next login is the same user, unasked. A deployment passes it to `workosLogin` on the `WorkOSUser` (`logoutUrl`).
- A WorkOS user whose `emailVerified` is false is neither linked to the account with that email nor created: 403 "Email address not verified. Verify it when signing in, then try again." Checked in `workosLogin` too, for a deployment that logs the user in itself.
- User CANNOT authorize an app with a redirect URI not registered to that app
- Redirect URI match is exact except for one trailing `/` on the path: registered `https://app.example.com` accepts `https://app.example.com/` and vice versa. Scheme, host, port, rest of path, query stay exact (`validateRedirectUri` in `server/oauth2/model.ts`)
- An app's `url` and `redirectUris` are absolute `http(s)` URLs, on create and update. Rows from before that check: the dashboard won't navigate to anything else (`externalAppUrl`, `isHttpUrl`)
- `/oauth2/token` refuses a code when `redirect_uri` differs from the one it was issued for, also on repeat logins
- `/auth/callback` (`needsOnboarding`) and `/auth/dev-login` (`requiresHandle`, `requiresName`) use that same definition
- Users and orgs share one handle namespace, held by the `handles` table (keyed by handle, `server/utils/handles.ts`). Taking a handle inserts its row, so of two requests for the same handle only one wins: `/auth/complete-profile`, `/auth/callback`'s profile step, `/auth/dev-login` and `POST /organizations` all claim this way. A failed org creation frees its handle again. Each start claims the handles and emails of users and orgs that have none claimed (`fillClaims`); a handle a user and an org both had goes to the first one found.
- A handle is 4–15 characters: letters, digits and underscores, stored lowercase (`handleValidation`, `server/controllers/login.ts`). An underscore is never first, last or doubled. Names in `server/utils/reserved-handles.ts` are refused, compared without underscores (`a_dmin` = `admin`) and in any case, as are handles that start with `bazaar` or `bzr`, or contain one of them and a role word (`official_bazaar`). Lookups by handle (`byHandle`, `users.find`) lowercase their input. Handles claimed before these rules may be longer than 15 and stay valid
- `/auth/complete-profile` refuses a different handle once the user has one ("Handle can't be changed")

### Incomplete profiles

A profile is complete when the user has a non-empty handle and name (`isProfileComplete` in `server/utils/profile.ts`). A complete profile cannot become incomplete again: `PUT /users/` rejects an empty name, and the handle cannot be changed. Until then the user can only read their own profile and finish it. Refusals use `ErrorTypes.ProfileIncomplete` (31) in each surface's own shape (`server/middleware/profile-gate.ts`):

| Surface | Incomplete user | Response |
|---|---|---|
| JWT REST (`/api/v1/`, `authenticate`) | Refused, except routes mounted with `authenticate(config, { allowIncompleteProfile: true })`: `GET /users/` (the dashboard's onboarding guard reads it) and `POST /auth/complete-profile` | 403 `{ type: 31, message }` |
| `POST /oauth2/authorize`, `GET /oauth2/app_authorization/:appId` | Refused by the same middleware: no code, no app authorization | 403 `{ type: 31, message }` |
| `POST /oauth2/token` (authorization-code and refresh-token grants) | Refused when the code or refresh token belongs to an incomplete user, including ones issued before the check existed | 403 `{ error: { type: 31, message } }` |
| `PUT /links/:linkId` (link activation) | Refused by the JWT middleware | 403 `{ type: 31, message }` |
| SDK REST (`/sdk-api/v1/`) | Refused after the OAuth2 token is verified | 403 `{ type: 31, message }` |
| Socket.IO connection | Refused before the app DB is acquired, so no event runs and no DB is created | `connect_error` with `data: { type: 31 }` |
| No-auth routes (`/auth/check-handle`, `/auth/config`, `/oauth2/app/:appId`, `GET /links/:linkId`, `/profiles/handle/:handle`) | Unchanged | — |

- `POST /users/find` leaves incomplete users out of its results. `/profiles/handle/:handle` and `v1:users:get` by handle cannot find them because they have no handle.
- The dashboard sends a refused user to `/onboarding` (router `profileGuard`, and the HTTP interceptor on a 403 with `type: 31`) and resumes the page afterwards.
- User CANNOT see or revoke other users' authorizations
- Revoking an authorization or deleting a session closes its open sockets (a deployment hears of it through `onRevoked`, to close them elsewhere too; those that stay close when they reconnect, when the token no longer works; `DELETE /sessions/:id` closes that token's only). A socket also closes when its token expires. They come back refused: `access token is invalid` or `access token has expired`
- Tool tokens (`bzr_at_…`) reach only routes mounted with `authenticate(config, { tool })`: `GET /users/` for any (`identity`), `GET /organizations/`, `GET /apps`, `GET /apps/:id` with `apps:read`, `POST /apps`, `PUT /apps/:id`, `DELETE /apps/:id` with `apps:write`, `POST /tools/apps/:appId/token` with `data:read` or `data:write`. Every other route: 403 "This route does not take tool tokens"; a missing scope: 403 "This tool token lacks the <scope> scope" (several: "…the <a> or <b> scope"); an unknown or expired token: 401 "Tool token invalid or expired". Socket.IO and SDK REST don't take them, only the app tokens they swap for. A tool can't set `feePercent` (403 "Tool tokens can't set feePercent"), nor get, list, change or end grants
- A grant reaches the apps it was given (`apps`): a route with `:appId` outside them answers 403 "This tool isn't connected to app <id>. Add it under Account → Connected tools."; `GET /apps` leaves them out. A tool with an `only` grant can't create apps: `POST /apps` answers 403 "This tool is connected to chosen apps only, so it can't create apps. Change that under Account → Connected tools."; with all or all-except it can, and reaches them
- An app token a tool swapped for (`toolGrantId` on its session) is checked against its grant on connecting (the grant in use, with a data scope, reaching the app, the user managing it), on a socket's first event and then at most every 5 s; failing: refused "The tool's connection ended" and the socket closes. A store error is no refusal: `Unspecified` "Internal error", the socket stays, and one that connects may try again. Ending a grant (revoked in the dashboard or by RFC 7009, its refresh token reused, logging out everywhere) deletes its app tokens and closes their sockets, on other servers through `onRevoked`; editing its apps does so for those of apps it no longer reaches. It reaches only the events in `toolEvents` (`server/tools/events.ts`): an app's data, tables, files' metadata, permissions, links, granted permissions, groups, users, orgs and teams; others (email, notifications, push, contacts, the market): `NoPermission` "Tool tokens can't call <event>". With `data:read` only, `write` events: `NoPermission` "This tool may only read data: <event> needs data:write". A `v1:permissions:create` that notifies: `NoPermission` "Tool tokens can't send notifications: share without one", and nothing is shared. What a tool shared (permissions, links) stays when its grant ends. Files' contents go over SDK REST by the same scopes: `data:read` downloads, `data:write` also uploads and replaces (else 403 `NoPermission` "This tool may only read data: uploading files needs data:write"). There the grant is checked on every request; failing: 401 "The tool's connection ended", or 500 "Internal error" on a store error
- Tool clients are built in (`toolClients`, `server/tools/index.ts`): `bzr-cli`, which receives codes only at loopback `http://127.0.0.1|localhost|[::1]:<any port>/<any path>` (RFC 8252). Or a client ID is an https URL with a path, its Client ID Metadata Document (CIMD, `server/tools/cimd.ts`; metadata `client_id_metadata_document_supported: true`): the document's `client_id` equals that URL, `token_endpoint_auth_method` is absent or `none`, no secret, 1 to 10 `redirect_uris`, https or loopback http, matched exactly (loopback: any port). No registration endpoint (DCR). The fetch: https only; every address the host resolves to public (no private, loopback, link-local, CGNAT, documentation, multicast or IPv4-in-IPv6), the connection to the address checked; no redirects; at most 8 KiB, 5 s; cached 5 min, a failure 30 s. The consent page names the host a client ID is on, Connected tools lists its grant under that host. The token endpoint fetches nothing: a grant keeps the client ID consent checked. An unknown client, a document refused or another redirect URI: 400 with why, never a redirect. PKCE S256 only; scopes `apps:read`, `apps:write`, `data:read`, `data:write`; `resource`, when given, must be the server's URL or its `/mcp`. Another: 400 "Your account is on <server>, not <resource>. Set the tool up with <server>/mcp (MCP clients) or <server>.", shown on the consent page, never a redirect: a deployment may run several servers, each with its own accounts, and clients don't follow `iss`. Account → Connected tools gives the MCP URL of the server the account is on
- A code lasts 60 s and works once, with its verifier and exact `redirect_uri`. Access tokens last 1 h. A refresh rotates both tokens; an unused refresh token dies after 30 days, and a grant after 90 days however often refreshed. An earlier refresh token used again ends the grant (a copy leaked). Only SHA-256 hashes of codes and tokens are stored (`tool_grants`)
- `POST /users/logout-everywhere` ends every tool grant and app login too. Audit rows of what a tool did, over REST or a socket, carry `metadata.toolGrantId`
- `GET /app_authorizations/` omits `authorizationCode`, `codeChallenge`, and `codeChallengeMethod`. It includes the app's `appIconUrl` (listing icon, listed or not; icons are public) and `lastUsedAt`: the user's latest API call through the app, from their own `api_usage` (`lastAt`; rows from before it count from the start of their month), absent without calls

### Socket refusals

- A socket refused for who is connecting (no, invalid or expired token, missing user) gets `connect_error` without `data`, an incomplete profile with `data: { type: 31 }`. A failure on the server's side (session lookup, opening the user's DB) gets `data: { type: 1 }`: the SDK tries again instead of reporting the user as refused.

### Gaps

- No endpoint to delete an account
- No endpoint to change email address
- No endpoint to refresh or revoke a JWT. A server remembers a JWT it verified until it expires (`middleware/auth.ts`); the user lookup still runs on every request
- `POST /oauth2/token` accepts the refresh-token grant, but the SDK never uses it (an app login in use doesn't end)
- Lookups by user ID (`GET /users/:userId`, `v1:users:get` with `userId`, contact lists, team member lists, email recipients) still return users who have not finished onboarding, with an empty handle or name. IDs only come from existing relationships, and hiding them could break apps that resolve stored IDs

---

## 2. Data Access

### Context

All data access requires an initialized database context via `v1:createContext`.

| Event | Description |
|---|---|
| `v1:createContext` | Initialize a database context for an owner |
| `v1:releaseContext` | Let go of an owner's DB this socket holds: it closes once no socket holds it, and opens again on the next call. The caller's own DB stays held. No permission: it only drops this socket's hold |

#### Constraints

- User CANNOT create a context if the target DB does not exist and they are not a team member
- The app DB is `{appId}_{appId}`, owned by the app's team (ID = app ID, `kind: "app"`). `createContext` with `ownerId` = the app ID creates the app team on first use; only its admins (the app's user, or its org's admins) can create the DB
- User CANNOT open another app's team as a context (`TeamDoesNotExist`)
- `createContext` is not a security boundary — it only provides a URI handle. All actual data access is enforced by `appData.openFor` on every CRUD operation.

---

---

### Behavior

<!-- spec:db-behavior -->
On every backend (`db-spec`):

- A list comes in `orderBy` order, each key in turn (`desc` reverses it), then by id; values of different types sort by `typeOrder`, strings by code point
- `startOffset`/`endOffset`, `offset`/`limit` must be whole numbers ≥ 0; `endOffset` ≤ `startOffset` is nothing
- `getMany` answers the docs in the order of the IDs asked for, without missing ones
- A call on a collection or table that doesn't exist is `COLLECTION_NOT_FOUND`
- Inserting an ID that exists is `DUPLICATE_ID`, also when a unique index clashes too; an insert without ID gets a new one
- `updateOne` merges into the doc (objects merged, everything else replaced); `replaceOne` replaces it; both do nothing to a doc that doesn't exist
- A table row has its table's columns only, each value of its type (`columnValues`), defaults for missing ones, and no empty required one; else `INVALID_ROW`. `insertMany` inserts all or none; `upsert` replaces a row whole
- A filter names columns, uses operators their type supports (`columnOps`) with operands they take (`operands`); an ordered column isn't json; else `INVALID_QUERY`
- Added columns need a new name, a default when required, a default of their type; removed and renamed ones must exist; else `INVALID_SCHEMA`
- A subscription's changes are every change to what it watches, one per doc a write changed, in ID order (`insertMany`: in the order given); a write that changes nothing sends none
- A subscription's first answer with its changes applied is what asking again answers (a table's: while its columns stay; column changes send nothing)

Types sort: missing or null, number, string, boolean (false first), array, object. Column types take:

| Type | Values | Operators |
|---|---|---|
| `string` | a string | `$eq`, `$ne`, `$in`, `$gt`, `$ge`, `$lt`, `$le`, `$startsWith` |
| `number` | a finite number | `$eq`, `$ne`, `$in`, `$gt`, `$ge`, `$lt`, `$le` |
| `boolean` | true or false | `$eq`, `$ne`, `$in` |
| `datetime` | an ISO 8601 date, or date and time with a zone; stored as UTC ISO text | `$eq`, `$ne`, `$in`, `$gt`, `$ge`, `$lt`, `$le` |
| `json` | any JSON value | `$eq`, `$ne`, `$contains`, `$containsAny` |
<!-- /spec -->

---

### Filters

Collections, tables, files and permission filters share one filter language (ARCHITECTURE.md → Filters).

#### Constraints

- An invalid filter is refused with `BadRequest` naming the problem, and nothing is queried: an unknown operator (e.g. `$gte`), an array or object as a value, a wrong operand type, or a list token as a single value (`{ teamId: "$teams" }`; use `$in`). This includes filters in permissions and links at creation.
- A table filter must fit the schema: an unknown column, an operator the column type doesn't support, or a value of another type is a `BadRequest`.
- A stored permission filter that isn't valid grants nothing. If no other grant applies, the caller gets `NoPermission` naming the permission.
- Filters select the same rows on every backend: values match only values of the same type, `null` matches a missing field, `$ne`/`$not` keep docs without the field, `$startsWith` is case-sensitive (so are path-scoped file permissions).

---

### 2a. Collections (Schemaless)

Socket.IO API only.

**Collections DDL:**

| Event | Description | Permission |
|---|---|---|
| `v1:collections:create` | Create a new collection | `_meta_db` insert |
| `v1:collections:drop` | Drop a collection and its permissions | `_meta_db` delete |
| `v1:collections:list` | List all collection names | `_meta_db` read |

**Collection CRUD:**

| Event | Description | Permission |
|---|---|---|
| `v1:collection:getOne` | Get a document by ID | `read` |
| `v1:collection:getAll` | Query documents with filter, sort, pagination | `read` |
| `v1:collection:insertOne` | Insert a new document | `insert` |
| `v1:collection:updateOne` | Update a document (partial merge) | `update` |
| `v1:collection:replaceOne` | Replace a document entirely | `update` |
| `v1:collection:deleteOne` | Delete a document by ID | `delete` |
| `v1:collection:deleteAll` | Delete documents matching a filter | `delete` |

**Subscriptions:**

| Event | Description | Permission |
|---|---|---|
| `v1:collection:subscribeOne` | Subscribe to changes on a single document | `read` |
| `v1:collection:subscribeAll` | Subscribe to collection changes with filter | `read` |
| `v1:collection:unsubscribe` | Cancel a subscription | None (own only) |

#### Constraints

- User CANNOT create or drop collections with reserved names (prefix `_`)
- If permission has a filter: user CAN only read/write documents matching that filter
- A write through a filtered grant is checked on the doc it leaves too: insert and `replaceOne` on the doc sent, `updateOne` on the doc merged (nested objects merge, arrays and other values replace, `$now` as its ISO string). Otherwise `NoPermission`: `Updated doc does not match permission filter`, and nothing is written. So a grantee can't move a doc out of their filter: no ownership transfer through a filtered grant; that takes the owner or an unfiltered grant. Moving a doc from one applying grant's filter to another's is allowed
- One exception, on every kind of doc: a write that only takes the caller's own user ID out of lists is allowed even if the doc then leaves their filter, so a member can leave what's shared with a list (`{ members: { $contains: "$user" } }`). Anything else in the same write (another field, someone else added), emptying a list, or clearing a single value (`authorId: null`) is refused
- Insert, update, replace, and creating a collection check DB storage quota
- `getAll` results come in one order on every backend: each `orderBy` key, then id; no `orderBy` means id order. Missing/null values sort first, then numbers, strings (by code point), booleans, arrays, objects. `startOffset`/`endOffset` must be whole numbers ≥ 0 (`BadRequest` otherwise); `endOffset` ≤ `startOffset` returns nothing.
- `getMany` returns docs in the order of the ids asked for, leaving out missing ones. A write that changes nothing sends no subscription change.

#### Edge Cases

- **Creating a collection grants no automatic permissions on it.** In a shared DB, a team member with `_meta_db` insert permission can create a collection that only the DB owner (user-owned) can access. Other team members need explicit permissions added.
- **Dropping a collection deletes `_permissions` entries but NOT `granted_permissions`.** Stale granted_permission records remain in the global table.
- **If all permissions for a collection are deleted:** For user-owned DBs, the owner retains implicit full access. For org/team-owned DBs, nobody can access the collection (the org's admins can still export the whole DB).

#### Gaps

- No REST API for reading collection data

---

### 2b. Tables (Schema-Defined)

Socket.IO API only. Private in the SDK (`bzr.table`, `bzr.tables`): no app uses them yet. Tables share the same permission model as collections — `tableName` is treated as `collectionName` in `_permissions`.

**Column types:** `string`, `number`, `boolean`, `datetime`, `json`

**Tables DDL:**

| Event | Description | Permission |
|---|---|---|
| `v1:tables:create` | Create a table with column definitions | `_meta_db` insert |
| `v1:tables:drop` | Drop a table, schema, and migration history | `_meta_db` delete |
| `v1:tables:list` | List all table names | `_meta_db` read |
| `v1:tables:describe` | Get full schema for a table | `_meta_db` read |

**Schema Migrations:**

| Event | Description | Permission |
|---|---|---|
| `v1:tables:addColumn` | Add a column to an existing table | `_meta_db` update |
| `v1:tables:removeColumn` | Remove a column from a table | `_meta_db` update |
| `v1:tables:renameColumn` | Rename a column | `_meta_db` update |
| `v1:tables:alterColumn` | Change column type, required flag, or default | `_meta_db` update |

**Row CRUD:**

| Event | Description | Permission |
|---|---|---|
| `v1:table:getOne` | Get a row by ID | `read` |
| `v1:table:getAll` | Query rows with filter, sort, pagination, column selection | `read` |
| `v1:table:insertOne` | Insert a row (validates against schema) | `insert` |
| `v1:table:updateOne` | Update a row (partial, validates provided fields) | `update` |
| `v1:table:replaceOne` | Replace a row (full, validates all fields) | `update` |
| `v1:table:deleteOne` | Delete a row by ID | `delete` |
| `v1:table:deleteAll` | Delete rows matching a filter | `delete` |

**Subscriptions:**

| Event | Description | Permission |
|---|---|---|
| `v1:table:subscribeOne` | Subscribe to changes on a single row | `read` |
| `v1:table:subscribeAll` | Subscribe to table changes with filter | `read` |
| `v1:table:unsubscribe` | Cancel a subscription | None (own only) |

#### Constraints

- User CANNOT create or drop tables with reserved names (prefix `_`)
- Same permission and quota rules as collections (section 2a). The filter checks the row as it would be stored: defaults set, values normalized; `update` on the row with the changes applied. `Updated row does not match permission filter`
- `v1:table:replaceOne` replaces, it doesn't create, as `update` permission allows: a missing row stays missing and the call succeeds, like `updateOne`. `row.id` must be the row's ID if given, else `BadRequest`: `row.id can't change`
- Rows must fit the columns, the same on every backend (`BadRequest` naming the column): no unknown columns, values of the column's type, a value for every required column (defaults fill missing ones). Datetimes take ISO 8601 (a date, or a date and time with a zone) and come back as ISO text. A row's id can't change.
- `insertMany` writes all rows or none. A write breaking a unique index fails with `AlreadyExists`.
- `orderBy` and `select` must name columns; json columns can't be ordered. Order and ranges as for collections; `limit`/`offset` must be whole numbers ≥ 0.
- Schema changes are refused with `BadRequest` when a column already exists or doesn't, a required column is added without a default, or an index names a missing column or (unique) data that isn't unique. `alterColumn` converts existing values and the default to the new type, and fails if one can't convert or a required column has empty values.

#### Gaps

- No REST API for table operations
- No `v1:tables:update` event for renaming a table

---

### 2c. Files (Blob Storage)

Binary file storage with virtual directory structure. Permissions use `collectionName: "_files"` in `_permissions`. Path-scoped access via `$startsWith` filter on the `path` field.

**Socket.IO Events:**

| Event | Description | Permission |
|---|---|---|
| `v1:files:getMetadata` | Get file metadata by ID | `_files` read |
| `v1:files:getUrl` | Get a URL for a file (`expiresIn` seconds, default 1 hour, at most 24). Missing file: `FileDoesNotExist` | `_files` read |
| `v1:files:list` | List files in a directory (depth: `one` or `all`) | `_files` read |
| `v1:files:updateMetadata` | Replace a file's custom `metadata` | `_files` update |
| `v1:files:delete` | Delete a file (blob + metadata) | `_files` delete |
| `v1:files:subscribePath` | Subscribe to file changes in a path | `_files` read |
| `v1:files:unsubscribe` | Cancel a file subscription | None (own only) |

**SDK REST API (`/sdk-api/v1/`):** OAuth2 Bearer token auth.

| Method | Path | Description |
|---|---|---|
| `POST` | `/sdk-api/v1/files` | Upload a new file (multipart, max 10 MB) |
| `PUT` | `/sdk-api/v1/files/:fileId` | Replace file binary content |
| `GET` | `/sdk-api/v1/files/:fileId` | Download file binary. Takes `?ownerId=…&token=…` from `v1:files:getUrl` in place of the header |

#### Constraints

- SDK REST errors are `{ type, message }`, with `type` as on the socket: a refused call 403 `NoPermission`, full storage 413 `NoSpace`, a missing file 404 `FileDoesNotExist`, too large a file 413 `BadRequest`, a bad `metadata` 400 `BadRequest`
- A file's `path` (upload field) is a string of at most 1024 characters: 400 `BadRequest` "path must be a string of at most 1024 characters"
- A file's `metadata` (upload field, JSON) is an object of at most 4 KB. Permission filters can use it (`{ "metadata.tiers": { $containsAny: "$purchases" } }`). A file a filtered grant doesn't cover is `NoPermission`, in REST as on the socket
- User CANNOT upload files exceeding 10 MB per file
- User CANNOT upload files exceeding blob storage quota
- `PUT /sdk-api/v1/files/:fileId` through a filtered `_files` grant: the metadata it leaves (`contentType`, `size`) must match too. Otherwise `403`, `NoPermission`, and the blob stays as it was
- `v1:files:updateMetadata` through a filtered `_files` grant: the file with its new `metadata` must match too, as for any doc (section 2a). Otherwise `NoPermission`, and nothing changes
- Past a rate limit (Global Invariants) these routes answer 429 `{ type: RequestLimit, message }` with `Retry-After`, before reading an upload or a download's blob. Past a monthly download limit (`Limits.downloadLimit`): `Limits.refusals.downloads` (core: "You reached your monthly download limit (<limit>). It resets on the 1st."), `Retry-After` the start of the next UTC month; checked with the file's whole size against what the downloader's `bytes_served` rows hold for the month plus what this server counted and hasn't added yet. A download counts its file's size against the 5 GB per hour when it starts and gets back what it didn't send (all of a 304, 416, HEAD or missing blob; the rest of a part; what a client that hung up never got)
- A download adds the bytes it wrote to `bytes_served` for the downloader (not the data owner), with the file's owner and app, a part only its own and a client that hung up what it took (the socket's buffers can overcount a little, and a buffering reverse proxy in front takes the rest of a part when its client hangs up). A 304, 416, HEAD or refused one adds nothing. Only counted
- A file's `GET` always answers `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, never inline: the API and the dashboard share an origin, and the dashboard's login token is in localStorage
- `Range` answers 206 (one part; several parts or a malformed header: the whole file; past the end: 416). Each request counts against the 1000 downloads per hour, parts and 304s too. The `ETag` is the whole file's; `If-Range` with another one answers the whole file

#### File URLs

`v1:files:getUrl` answers `<this server>/sdk-api/v1/files/<id>?ownerId=…&token=…`: the server that keeps the owner's data.

- The token is a JWT signed with the login key: audience `bazaar-file`, user, app, owner and file, no `sub`. Dashboard routes refuse it (401 "Not a login token"); a login token isn't one (401 "Invalid or expired file URL")
- It's taken only on that `GET`, no other method, not even `HEAD`, and only without an `Authorization` header, which wins. Another file or owner: 403 "This URL is for another file". Expired: 401 "Invalid or expired file URL". The user removed the app: 401 "The app no longer has access". One a tool asked for names its grant, and holds while that grant reaches the app and the user manages it, not by the user's own authorization: else 401 "The tool's connection ended" or "Tools reach the data of apps you own or administer". Logging out of the app (deleting the session) doesn't stop it
- Every request runs the normal permission check: a removed grant or cancelled purchase is refused at once, as `403` with the permission's message
- Expiry is rounded up, to a quarter of `expiresIn` and at most 15 minutes, so repeat calls answer the same URL. It's at least `expiresIn` later and never over 24 hours: at the maximum it's rounded down, up to 15 minutes short
- Through a URL: `Cache-Control: private, max-age=60`, so for up to 60 s a browser keeps showing a replaced file, or a file whose grant was removed, from its cache; later it revalidates with the `ETag` (a 304 comes after the permission check). A page that stays open keeps an `<img>` of the same URL as long as it's open, whatever the headers say. With the header: `private, no-cache`, as a download right after a replace must get the new file and the URL is the same for every user
- The token stays out of the logs: `pino-http` logs the URL and `req.query` redacted (`server/logger.ts`), audit logs use the route path, and the reverse proxy in front must keep the raw query out of its own logs too.

#### Gaps

- No endpoint to rename or move a file
- `filename`, `path` and `contentType` can't change without re-uploading

---

## 3. Permissions & Sharing

### Endpoints

**Permissions (Socket.IO):**

| Event | Description | Permission |
|---|---|---|
| `v1:permissions:create` | Grant a permission to a grantee. `notification` `{message?, path?, push?}` notifies a user, or the members of a team or org; without it nobody is. Never emails. Deprecated in it: `createNotification` (`false`: none) and `sendMessage` (accepted, sends nothing; when set, `createNotification` defaults to `false`) | `_permissions` insert |
| `v1:permissions:list` | List permissions with optional filters | `_permissions` read |
| `v1:permissions:delete` | Revoke a permission | `_permissions` delete |

**Granted Permissions (Socket.IO) — stored in bazaar system DB:**

| Event | Description | Permission |
|---|---|---|
| `v1:granted_permissions:list` | List permissions granted to a grantee | `_permissions` read |
| `v1:granted_permissions:subscribe` | Subscribe to changes in granted permissions | `_permissions` read |
| `v1:granted_permissions:unsubscribe` | Cancel a subscription | None (own only) |
| `v1:granted_permissions:delete` | Delete a granted permission record | `_permissions` delete |

**Links (Socket.IO) — stored in bazaar system DB:**

| Event | Description | Permission |
|---|---|---|
| `v1:links:create` | Create a shareable link with permission template | `_permissions` insert |
| `v1:links:list` | List links with optional filters | `_permissions` read |
| `v1:links:delete` | Delete a link | `_permissions` delete |
| `v1:links:subscribe` | Subscribe to link changes | `_permissions` read |
| `v1:links:unsubscribe` | Cancel a subscription | None (own only) |

**Links (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/links/:linkId` | None | Get link metadata (owner, app, type) |
| `PUT` | `/links/:linkId` | JWT | Activate/redeem a sharing link |

**Groups (Socket.IO):**

| Event | Description | Permission |
|---|---|---|
| `v1:groups:get` | Get a group by ID | `_groups` read |
| `v1:groups:list` | List groups | `_groups` read |
| `v1:groups:create` | Create a group with initial members | `_groups` insert |
| `v1:groups:addMember` | Add a user to a group | `_groups` update |
| `v1:groups:removeMember` | Remove a user from a group | `_groups` update |
| `v1:groups:delete` | Delete a group | `_groups` delete |

### Who may do what

<!-- spec:perm-access -->
Access to an app DB (`perm-spec`). Owner: as the caller sees it (`none`/`empty`: no `ownerId`); grants: those that apply (next table).

| Rule | owner | db | target | grants | Outcome |
| --- | --- | --- | --- | --- | --- |
| Your own DB (no owner, or your ID): full access; created on first use | none, empty, self | any | any | any | full access |
| An owner that isn't a user, team or org is refused | unknown | any | any | any | `TeamDoesNotExist`: No user/team with this ID exists |
| Another's DB that doesn't exist is refused; only its owner creates it | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | missing | any | any | `DatabaseDoesNotExist`: Database `{db}` does not exist |
| A collection that doesn't exist is refused. Names starting `_` count as there; tables are checked where they're used | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | exists | missingCollection | any | `CollectionDoesNotExist`: Collection {name} does not exist |
| In another's DB, being in its team grants nothing by itself: without a grant that applies, no access | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | exists | collection, meta, reserved, table | none | `NoPermission`: No ({type}) permissions set for this user and this {kind} ({name}) |
| A grant whose filter isn't valid grants nothing; if no other applies, the refusal names it | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | exists | collection, meta, reserved, table | invalid | `NoPermission`: Permission {permission} has an invalid {why} |
| Grants that apply, each with a valid filter: the rows any of their filters match, tokens resolved (`tokens`). A write must also leave the row matching, unless it only takes the caller out of lists | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | exists | collection, meta, reserved, table | filtered | filtered access |
| A grant that applies without a filter: full access | user, team, myTeam, org, myOrg, adminTeam, adminOrg, app | exists | collection, meta, reserved, table | full | full access |
<!-- /spec -->

<!-- spec:perm-grants -->
When a grant applies. Grantee `orgOtherTeam`: an org the caller is in only by another of its teams.

| Rule | grantee | target | type | caller | Outcome |
| --- | --- | --- | --- | --- | --- |
| A grant applies if it is for the collection or table asked for, has the access asked for, and its grantee is you, anyone, a team you're a member or admin of, an org whose primary team you're in, or a group of this DB you're in | me, any, teamMember, teamAdmin, orgMember, orgAdmin, groupMember | same | has | any | applies |
| A grant to another user, a team or group you're not in, or an org you're in only by another of its teams, doesn't apply | otherUser, otherTeam, orgOtherTeam, otherOrg, otherGroup | same | has | any | doesn't apply |
| A grant to `admins` applies if you're an admin of the DB's owner | admins | same | has | ownerAdmin | applies |
| A member of the owner's team isn't one, and neither is anyone else | admins | same | has | other | doesn't apply |
| A grant of other access doesn't apply | any | same | lacks | any | doesn't apply |
| A grant for another collection or table doesn't apply, nor one for a table named like the collection (or back) | any | otherName, otherKind | any | any | doesn't apply |

Tokens in a grant's filter:

- `$user`: your ID
- `$teams`: the IDs of the teams you're a member or admin of
- `$groups`: the IDs of this DB's groups you're in
- `$purchases`: the product IDs of your purchases in this app that are `active` or `trialing`
<!-- /spec -->

<!-- spec:perm-defaults -->
A new DB's grants (`<owner>`: its owner):

| Collection | Grantee | Types | Filter |
|---|---|---|---|
| `_meta_db` | team `<owner>` | read | `{}` |
| `_meta_db` | admins | read, insert, update, delete | `{}` |
| `_permissions` | team `<owner>` | read | `{}` |
| `_permissions` | admins | read, insert, update, delete | `{}` |
| `_groups` | team `<owner>` | insert | `{}` |
| `_groups` | any | read, update, delete | `{"members":{"$contains":"$user"}}` |
| `_files` | team `<owner>` | read, insert, update, delete | `{}` |
<!-- /spec -->

### Constraints

- User CANNOT manage permissions without `_permissions` access: by default the DB owner's admins have it, members of its team only read
- User CANNOT redeem a link they have already redeemed (duplicate prevention)
- User CANNOT redeem a link that has exceeded its usage limit
- `v1:permissions:create` creates the permission in the app DB and stores the grant (and notifications) with the grantee (a user, team or org); `v1:permissions:delete` removes the grant there
- A subscription to another owner's collection or table (`subscribeOne`/`subscribeAll`, `files:subscribePath`) checks the permission again before each change; once it's gone, the subscription ends without sending it (the filter stays the one it started with)
- `v1:granted_permissions:list` and `:subscribe` read each grant's permission from its owner's app DB
- For `addMember`/`removeMember`: the update permission filter is checked against the **current** group state via `matchFilter()` before the mutation. A non-member cannot add themselves to a group. The result is checked as for any doc (section 2a): a member can leave, as that only takes them out of a list, and with the default grant a member can add anyone.
- Granted permissions authorization checks `_permissions` access in the grantee's app DB (using `ownerId` + `appId`)
- `v1:granted_permissions:list` and `v1:granted_permissions:subscribe` accept `{ query?: { collectionName?, ownerId?, type? }, ownerId? }`. They also accept the legacy bazaar-js payload that places `collectionName` and `type` on the payload itself. Those top-level fields are used as the query filter when the nested field is absent. Top-level `ownerId` remains the grantee whose grants are listed, not a filter on the permission owner.

### Edge Cases

- **Deleting default `_permissions` permissions locks everyone out on the socket API.** Only the DB owner (user-owned) retains access. For org-owned DBs, nobody can manage permissions there.
- **Deleting default `_meta_db` permission:** Same effect for DDL operations.
- **Deleting default `_groups` permissions:** Nobody except the owner (user-owned DB only) can manage groups.
- **Deleting all permissions in an org-owned DB is recoverable via the team admin REST API.** Team admins can use `GET /teams/:teamId/permissions/defaults` to retrieve defaults and `POST /teams/:teamId/permissions` to re-create them. That API checks admin status itself, so an admin can always get back in.
- **`granteeType: "admins"` means the admins of the DB's owner.** It takes no `granteeId`, and works on any collection or table, so an app can give admins access to its own data. It isn't synced to `granted_permissions`.
- **Only a team's admins set up its DB.** A member's first use of a collection that doesn't exist is refused (`No (insert) permissions set for this user and this collection (_meta_db)`), and stays so until an admin has created it. An app's `onCreate` runs for admins only; a member's client never leaves a collection without grants.
- **An admin can hand this on.** A grant on `_permissions` or `_meta_db` to a user, group or org works as any other, so does a filtered one to the team. Whoever holds it can grant themselves more: filters on `_permissions` limit what they can do, links included: a `links:create` or `links:delete` whose permission the filter doesn't let in is `NoPermission`, `Link permission does not match permission filter`; `links:list` and `links:subscribe` leave such links out (a link's ID activates it).
- **A DB created with the old defaults keeps them.** Its owner's team keeps full access to `_meta_db` and `_permissions`, so its members can still grant themselves access, until an admin changes that: Restore defaults in the dashboard, which only adds what's missing, then delete the two full team grants. Grants members gave themselves while they could can't be told from an admin's. An admin sees them in the dashboard.
- **Filter tokens (`$user`, `$teams`, `$groups`) are resolved at query time.** Removing a user from a team/group revokes their access immediately — no permission record changes needed.
- **`$purchases` in a permission filter resolves to the product IDs of the caller's `active` or `trialing` purchases in this app.** Canceled, refunded and other-app purchases grant nothing. Use it with `$containsAny` (array field shares any value) or `$in`. It is only resolved when a matching permission's filter contains it. Subscriptions compute it once, at subscribe time.
- **BUG: Granted permissions authorization for team/org grantees uses wrong check.** When the grantee is a team or org, the endpoints check `_permissions` access in the grantee's own DB rather than verifying team/org membership. This fails if the grantee's DB doesn't exist for that app, or if the user lacks `_permissions` access in it.
- **Filters on `_permissions` are enforced for permission management.** `permissionsCreate`, `permissionsDelete`, and `permissionsList` respect the `permissionFilter` returned by `appData.openFor`.

---

## 4. Social & Users

### Endpoints

**Users (Socket.IO):**

| Event | Description |
|---|---|
| `v1:users:get` | Get a user's profile by ID or handle |

**Contacts (Socket.IO):**

| Event | Description |
|---|---|
| `v1:contacts:list` | List the authenticated user's contacts, each with `user`: `{id, handle, name}`, plus `email` when connected |
| `v1:contacts:subscribe` | Subscribe to real-time contact changes; `newDoc.user` has the same shape as in `v1:contacts:list` |
| `v1:contacts:unsubscribe` | Cancel a contacts subscription |

**Users (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/users/` | JWT | Get current user's own profile |
| `PUT` | `/users/` | JWT | Update current user's name |
| `GET` | `/users/:userId` | JWT | Get another user's profile |
| `POST` | `/users/logout-everywhere` | JWT | Log out everywhere: every dashboard login issued so far, this one included, answers 401 from now on; every app login and tool grant ends. 204 |
| `POST` | `/users/find` | JWT | Search for users by handle or email |
| `GET` | `/users/api-usage` | JWT | Your API calls and downloaded file bytes in `?month=YYYY-MM` (default this month), per app and app DB (`count`, `downloadBytes`), your allowance, your monthly download limit (`downloadLimitBytes`), and every month's totals. The month's and this month's `downloadBytes` include bytes not yet flushed; the per-app ones don't |

**Contacts (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/contacts/` | JWT | List own contacts |
| `POST` | `/contacts/` | JWT | Add a contact |
| `POST` | `/contacts/connect` | JWT | Request a connection |
| `PUT` | `/contacts/:contactUserId` | JWT | Disconnect from a contact |
| `DELETE` | `/contacts/:contactUserId` | JWT | Delete a contact |

**Connection Requests (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/connection_requests/` | JWT | List incoming connection requests |
| `DELETE` | `/connection_requests/:requestId` | JWT | Reject a connection request |

**Profiles (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/profiles/handle/:handle` | None | Public profile by handle: `{id, handle, name, type, apps}`. `apps`: `{id, name, url, tagline?, iconUrl?}` of its listed apps, by name |

### Constraints

- User CANNOT see email of non-connected users (`v1:users:get`, `v1:contacts:list`, `v1:contacts:subscribe`)
- User CANNOT update another user's profile
- User CANNOT add themselves as a contact
- User CANNOT add duplicate contacts
- User CANNOT see other users' contact lists
- User CANNOT see another user's API usage or downloads. `GET /users/api-usage` reads only the caller's rows
- A profile lists an app only while its owner may list (`Limits.mayList`; everyone without limits), and only apps it owns (`ownerType` matches), not deleted, with `listing.listed`. Checked at read time

### Edge Cases

- **API usage counts every socket call and SDK REST file call, per user issuing it.** The month is UTC. A call has an owner (the app DB it used: payload `ownerId`, or the caller's own DB) only for app DB events (collection(s), table(s), permissions, groups, files, links, createContext) that succeeded. Other calls and failed calls count with owner null, so a made-up `ownerId` never becomes a row or reveals a name. Counts are saved every minute and on SIGTERM. Dashboard REST calls are not counted. The allowance is `Limits.apiCallLimit` (none without limits).
- **Connection is mutual.** Adding a contact does not make you "connected." Both sides must connect. The `connected` flag controls email visibility.

---

## 5. Organizations & Teams

### Endpoints

**Organizations (Socket.IO):**

| Event | Description |
|---|---|
| `v1:organizations:get` | Get org details by ID or handle (data scoped by admin status) |
| `v1:organizations:list` | List orgs the user is admin or member of |

**Teams (Socket.IO):**

| Event | Description |
|---|---|
| `v1:teams:list` | List teams the user belongs to (optional type filter) |

**Organizations (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/organizations/` | JWT | List user's orgs |
| `POST` | `/organizations/` | JWT | Create a new org |
| `POST` | `/organizations/find` | JWT | Search orgs by id or handle |
| `GET` | `/organizations/:orgId` | JWT | Get org details |
| `PUT` | `/organizations/:orgId/addAdmin` | JWT | Add a user as org admin |
| `PUT` | `/organizations/:orgId/removeAdmin` | JWT | Remove an org admin |

**Teams (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/teams/` | JWT | List user's teams |
| `POST` | `/teams/` | JWT | Create a sub-team (org admin only) |
| `PUT` | `/teams/:teamId/promoteAdmin` | JWT | Promote member to admin |
| `PUT` | `/teams/:teamId/demoteAdmin` | JWT | Demote admin to member |
| `PUT` | `/teams/:teamId/inviteMember` | JWT | Invite user to team |
| `PUT` | `/teams/:teamId/rescindInvite` | JWT | Rescind a sent invite |
| `PUT` | `/teams/:teamId/acceptRequest` | JWT | Accept a membership request |
| `PUT` | `/teams/:teamId/removeMember` | JWT | Remove a member |
| `PUT` | `/teams/:teamId/acceptInvite` | JWT | Accept a team invite |
| `PUT` | `/teams/:teamId/requestMembership` | JWT | Request to join a team |
| `PUT` | `/teams/:teamId/leaveMembership` | JWT | Leave a team |

**Team Permission Management (REST, admin only, bypasses `_permissions` check):** An app team's DB only exists in its own app; another `appId` is refused (`400`), as on the socket.

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/teams/:teamId/permissions?appId=X` | JWT | List all permissions in team's app DB |
| `GET` | `/teams/:teamId/permissions/defaults?appId=X` | JWT | Get the 5 default permission templates |
| `POST` | `/teams/:teamId/permissions` | JWT | Create a permission in team's app DB |
| `DELETE` | `/teams/:teamId/permissions/:permissionId?appId=X` | JWT | Delete a permission from team's app DB |

### Team routes

<!-- spec:team-routes -->
Team routes answer by team, caller and action as the table says, and change the team as their action says (`api-spec`). Callers: `owner` is a user team's user or an org team's org admin, not in the team.

| Rule | team | caller | action | Outcome |
| --- | --- | --- | --- | --- |
| A user's primary team can't be changed | primaryUser | any | any | `400` Team cannot be modified |
| An admin is admin already | userTeam, orgTeam | admin | promoteSelf | `400` User is already admin |
| A team's owner may make itself admin | userTeam, orgTeam | owner | promoteSelf | ok |
| No one else may make itself admin | userTeam, orgTeam | member, invited, requested, stranger | promoteSelf | `400` Only team admins can add other admins |
| An admin may promoteMember | userTeam, orgTeam | admin | promoteMember | ok |
| Only admins may promoteMember | userTeam, orgTeam | member, invited, requested, owner, stranger | promoteMember | `400` Only team admins can add other admins |
| An admin may demoteAdmin | userTeam, orgTeam | admin | demoteAdmin | ok |
| Only admins may demoteAdmin | userTeam, orgTeam | member, invited, requested, owner, stranger | demoteAdmin | `400` Only team admins can remove other admins |
| An admin may invite | userTeam, orgTeam | admin | invite | ok |
| Only admins may invite | userTeam, orgTeam | member, invited, requested, owner, stranger | invite | `400` Only team admins can invite members |
| An admin may rescind | userTeam, orgTeam | admin | rescind | ok |
| Only admins may rescind | userTeam, orgTeam | member, invited, requested, owner, stranger | rescind | `400` Only team admins can rescind invites |
| An admin may acceptRequest | userTeam, orgTeam | admin | acceptRequest | ok |
| Only admins may acceptRequest | userTeam, orgTeam | member, invited, requested, owner, stranger | acceptRequest | `400` Only team admins can accept requests |
| An admin may remove | userTeam, orgTeam | admin | remove | ok |
| Only admins may remove | userTeam, orgTeam | member, invited, requested, owner, stranger | remove | `400` Only team admins can remove members |
| The invited may accept | userTeam, orgTeam | invited | acceptInvite | ok |
| No one else may accept | userTeam, orgTeam | admin, member, requested, owner, stranger | acceptInvite | `400` User is not invited |
| An admin can't request to join | userTeam, orgTeam | admin | request | `400` Already an admin |
| Nor a member | userTeam, orgTeam | member | request | `400` Already a member |
| Anyone else may: the invited join, a request stands | userTeam, orgTeam | invited, requested, owner, stranger | request | ok |
| A member may leave | userTeam, orgTeam | member | leave | ok |
| No one else, admins neither: they're demoted first | userTeam, orgTeam | admin, invited, requested, owner, stranger | leave | `400` User is not member |
<!-- /spec -->

### Constraints

- User CANNOT add/remove org admins unless they are an org admin
- User CANNOT remove the last org admin (minimum 1 enforced)
- User CANNOT perform any management operations on primary user teams (`ownerType: "user"`, `primary: true`)
- User CANNOT demote the last team admin (minimum 1 enforced)
- User CANNOT invite existing admins (must demote first)
- Teams CANNOT have sub-teams — only orgs can create sub-teams
- User CANNOT manage team permissions via REST unless they are a team admin
- Team permission REST endpoints bypass `appData.openFor` — team admin status IS the authorization

### Edge Cases

- **Admins cannot leave a team directly.** `leaveMembership` only removes from `members`. An admin must be demoted to member first.
- **Primary user teams are fully immutable.** All modification endpoints reject with "Team cannot be modified."
- **Personal team creation asks the limits** (`Limits.teamAllowance`; unlimited without limits). App teams don't count.
- **Invite + request auto-resolve.** If user A invites user B who has a pending request, B is auto-added (and vice versa).
- **Org admins are separate from team admins.** An org admin is not automatically admin of sub-teams. However, org admins can add themselves as admin to any sub-team via `promoteAdmin` (self-only).
- **User-owned team owner can self-promote.** The team owner can add themselves as admin to their own team via `promoteAdmin` (self-only), preventing permanent lockout.
- **Every way into an org's primary team asks the limits**: accepting an invite or a request, asking when invited, inviting someone who asked. Refused (400, `Limits.memberRefusal`'s message) when the org takes no one else; never without limits. Every change to an org's primary team people is asked first (`Limits.membersChanging`: an error answers 500 with it, nothing saved) and told once saved (`Limits.membersChanged`), each with the people before.
- **Everyone in an org is in its primary team**: its admins and the admins and members of its other teams (app teams aside, they follow the org's admins). Becoming an org admin (`addAdmin`), creating one of its teams, making yourself a team's admin as org admin, and joining one of its teams put you in the primary team if you aren't yet, asked as above.
- **Leaving an org's primary team leaves the org**: `leaveMembership` and `removeMember` take the user out of its other teams too. Refused (400) for an org admin ("You're an org admin: step down as org admin first", or "They're an org admin: remove them as org admin first") and for the last admin of another of its teams ("Team <name> needs another admin first").
- **Org and team changes stay on Bazaar, on purpose.** Apps only read them over Socket.IO; changes go through the dashboard REST API, from the dashboard or the `/m/org` popup, so an app can't act on a user's account.

### Gaps

- No endpoint to update org name or handle
- No endpoint to update team name
- No endpoint to delete an org or team

---

## 6. Notifications & Email

### Endpoints

**Notifications (Socket.IO):**

| Event | Description |
|---|---|
| `v1:notifications:create` | Create a notification `{recipientId, message, path?, push?}` for a related recipient (below), and push it to their devices unless `push` is `false`. `path`: a path on the app's origin (`/…`, not `//`, no whitespace), stored and pushed. Never emails. Answers `{message}` only |
| `v1:notifications:list` | List own notifications |
| `v1:notifications:subscribe` | Subscribe to real-time notification changes |
| `v1:notifications:unsubscribe` | Cancel a subscription |
| `v1:notifications:hide` | Hide a notification |
| `v1:notifications:delete` | Delete a notification |

**Push (Socket.IO):**

| Event | Description |
|---|---|
| `v1:push:key` | The server's VAPID public key, to subscribe a device with |
| `v1:push:subscribe` | Save this device's `PushSubscription` (`{endpoint, keys: {p256dh, auth}}`) for the user and app |
| `v1:push:subscribed` | Whether the device (`{endpoint}`) gets the caller's pushes for this app: `{data: boolean}`. If so, it goes with the caller's session from now on |
| `v1:push:unsubscribe` | Forget a device (`{endpoint}`) |

Without push set up (`VAPID_*`), `key` and `subscribe` are refused, BadRequest "Push notifications aren't set up on this server", and `subscribed` answers `false`. The server doesn't start with `VAPID_*` that can't work. An endpoint must be `https` on a browser push service (`api/push.ts` `pushHosts`), else BadRequest "Not a push service endpoint". Bazaar posts nowhere else and follows no redirect. Its keys must be a P-256 point and a 16-byte secret, else BadRequest "Not a device's push keys". An endpoint belongs to one user: subscribing it removes it from whoever had it (a shared device gets the last user's pushes). At most 10 devices per user and app; a new one drops the oldest. Both hold for requests at once too.

A stored notification, from `v1:notifications:create` or a permission grant, is pushed to the recipient's devices for its app, unless it was sent with `push: false` or the recipient's settings turn it away (below). The push carries `{id, appId, appName, senderId, senderName, message, path, ts}`, encrypted for the device (RFC 8291), `Urgency: high`, kept 24 h for an offline device. Pushes go out in the background, at most 50 at once per push service and server: no reply waits for them or fails with them. Each recipient counts against the push rate limit (1000 per hour, 5000 per day, per sender and app); past it the notification stands without its push. A device the push service calls gone (404, 410) is deleted; one subscribed with another VAPID key is skipped. Ending a session deletes its devices, revoking the app's authorization all the user's devices for it. A refreshed token is a new session: its device goes with it once it subscribes or asks `subscribed` again.

**Only related senders notify** (`server/utils/related.ts`, the rule emails have, below): in an app the recipient uses, anyone; in others, only themselves, a connected contact who trusts the sender, or a member of a team or org with the sender. Never one the recipient blocked. Otherwise `v1:notifications:create` stores and pushes nothing and answers the same, so the sender can't tell; a permission grant creates no notification for that grantee (the permission is granted all the same). A grant's notification has the granting user as its sender, also when they share from another owner's DB.

**Recipient settings, for all apps and per app** (`server/utils/notification-settings.ts`): `push`, and from whom: `fromContacts` (a connected contact), `fromTeams` (in a team or org with them), `fromOthers` (neither: another user of the app). All on until turned off. A push goes out only when both the settings for all apps and the app's let it through: push on in both, and in both one of the sender's relations allowed. Their own notifications always. Only the recipient changes them, on the dashboard (REST below). Apps can neither read nor change them. Stored in `notification_settings`, all apps under `appId` `*`. Turned away: nothing is pushed, the devices stay subscribed, and the notification is still created: listed in the app and on the dashboard.

**Blocked users** (`blocked_users`): the recipient gets none of their notifications, in any app: not stored, not pushed, the same answer (above). Only the recipient sees and changes the list, on the dashboard. No allow list.

**Email (Socket.IO):**

| Event | Description |
|---|---|
| `v1:email:sendMessage` | Send an email with optional attachments and iCal events |
| `v1:email:sendCalendarInvite` | Send a calendar invite email |

Both need the sender to be allowed (`Limits.mayEmail`; everyone without limits). Refused with NoPermission (`Limits.refusals.email`; core: "This account may not send email") before recipients are looked up or anything is sent.

**Recipients must be related to the sender** (`server/utils/related.ts`): the sender, a connected contact (one who trusts the sender), a member of a team or org the sender belongs to, or a user of the calling app. The email events refuse the whole call if any recipient isn't, before anything is sent: NoPermission "Recipients must be your contacts, in a team or org with you, or users of this app". `v1:notifications:create` and permission grants leave an unrelated recipient out instead (above).

**One email per recipient**, so nobody sees the other recipients' addresses. Each calendar invite names only its recipient and the organizer; all share one event UID.

Each recipient counts against the email rate limit (100 per hour, 300 per day, per user and app; Global Invariants), checked before anything is sent.

**Email Sending Model:**
- **Org members with verified domain:** Emails sent `From: user@orgdomain.com` directly. Org admins verify domains via REST endpoints below.
- **Personal users (no verified org domain):** Emails sent `From:` the deployment's `USER_EMAIL_FROM` with `Reply-To: user@personal.com`.

**Domain Management (REST, nested under organizations):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/organizations/:orgId/domains` | JWT | List domains for an org |
| `POST` | `/organizations/:orgId/domains` | JWT | Add a domain for verification |
| `GET` | `/organizations/:orgId/domains/:domainId` | JWT | Check domain verification status |
| `DELETE` | `/organizations/:orgId/domains/:domainId` | JWT | Remove a domain |

- Only org admins can add, check, or remove domains
- Domain verification requires DNS records (DKIM, DMARC, provider-specific TXT)

**Notifications (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/notifications/` | JWT | List own notifications, without hidden ones |
| `PUT` | `/notifications/:notificationId` | JWT | Hide a notification |
| `PUT` | `/notifications` | JWT | Hide own notifications of an app up to a time, `{appId, until}`; later ones stay |
| `GET` | `/notifications/settings` | JWT | Own settings for all apps, `{push, fromContacts, fromTeams, fromOthers}` |
| `PUT` | `/notifications/settings` | JWT | Change them: any of `{push, fromContacts, fromTeams, fromOthers}`, at least one |
| `GET` | `/notifications/settings/:appId` | JWT | Own settings for the app, `{push, fromContacts, fromTeams, fromOthers, pushDevices}` |
| `PUT` | `/notifications/settings/:appId` | JWT | Change them, as above. 404 "App does not exist" |
| `GET` | `/notifications/blocked` | JWT | Users you blocked, `[{id, handle, name}]` |
| `PUT` | `/notifications/blocked/:userId` | JWT | Block a user; again: no change. 400 "You can't block yourself", 404 "User does not exist" |
| `DELETE` | `/notifications/blocked/:userId` | JWT | Unblock a user |

### Constraints

- User CANNOT list or modify other users' notifications
- User CANNOT send emails to non-existent users
- Recipients can turn off pushes, by app and by sender's relation, and block single senders' notifications; not an app's emails, nor single senders' emails. Contact requests and org invites email whoever they name, with fixed texts.

### Gaps

- No REST endpoint to create or delete notifications
- No REST endpoint to send email
- No settings for an app the recipient never used: the dashboard lists apps they signed in to. People they know can still notify them through it

---

## 7. Apps & Databases

### Endpoints

**Apps (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/apps/` | JWT | List own apps and apps of orgs you administer |
| `POST` | `/apps/` | JWT | Create a new app; `orgId` creates it for that org (org admins only) |
| `GET` | `/apps/:appId` | JWT | Get app details (full if owner, limited if other) |
| `PUT` | `/apps/:appId` | JWT | Update own app (`feePercent` 0 to `MARKET_MAX_APP_FEE_PERCENT`, default 5; omitted keeps it) |
| `DELETE` | `/apps/:appId` | JWT | Soft-delete own app |
| `GET` | `/apps/:appId/transfer` | JWT | Where you can move own app: you and orgs you administer, each with `refusal` when it can't move there |
| `POST` | `/apps/:appId/transfer` | JWT | Move own app to an org you administer (`orgId`), or to yourself (no `orgId`) |
| `PUT` | `/apps/:appId/listing` | JWT | Show own app on its owner's profile, or not: `{listed, tagline?}` (tagline trimmed, ≤ 80; empty or omitted clears it) |
| `PUT` | `/apps/:appId/listing/icon` | JWT | Set own app's icon: multipart `icon`, PNG/JPEG/WebP by content, ≤ 256 KB. Stored on this server, `listing.iconUrl` on its public URL (`publicUrl`) |
| `DELETE` | `/apps/:appId/listing/icon` | JWT | Remove own app's icon |
| `GET` | `/listings/:appId/:sha` | None | An app's icon. `immutable`, `nosniff`, `Content-Security-Policy: default-src 'none'` |

**Databases (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/databases/` | JWT | List databases the user owns |
| `GET` | `/databases/:databaseName` | JWT | Download the database as a SQLite file |
| `DELETE` | `/databases/:databaseName` | JWT | Delete a database |
| `GET` | `/organizations/:orgId/databases` | JWT | List the org's databases (org admins) |
| `GET` | `/organizations/:orgId/databases/:databaseName` | JWT | Download one of them as a SQLite file (org admins) |

**Sessions (REST):**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/sessions/` | JWT | List active sessions |
| `DELETE` | `/sessions/:sessionId` | JWT | Terminate a session |

### Constraints

- User CANNOT modify or delete an app unless they own it or administer the org that owns it
- An app CAN only move between its managers' own spaces: whoever manages it can move it to themselves or to an org they administer. Refused (`400`, same reasons as `refusal` in the list): the same owner; an org the caller doesn't administer; what the deployment's limits refuse (`Limits.transferRefusal`; core refuses nothing more). The app team follows (`ownerType`, `ownerId`, admins), and the app DB's usage moves between both owners' `appDbStorageUsedBytes`/`appBlobStorageUsedBytes` right away. Users' and orgs' DBs in the app don't move. Payouts already recorded stay with the old owner; app fees on later sales go to the new one
- Orgs CAN own apps (`ownerType: "org"`); teams CANNOT
- Listing: `listed: true` and an icon upload need the owner (user, or org itself) to be allowed to list (`Limits.mayList`): 400 `Limits.refusals.listing` otherwise (core: "This account may not list apps on its profile"). Unlisting, the tagline and removing the icon don't. An icon that isn't PNG/JPEG/WebP: 400 "The icon must be a PNG, JPEG or WebP" (no SVG: scripts); over 256 KB: 413 "The icon can be at most 256 KB". Icons don't count against any storage. A replaced or removed icon is deleted when this server stored it; one another server stored stays there.
- Every app has a team (ID = app ID, `kind: "app"`, `primary: false`, `ownerType`/`ownerId` = the app's user or org). Its admins follow the app's owner: the user, or the org's admins (synced when org admins change). A deleted app's team has no admins. Team REST mutations refuse app teams. `/teams/:teamId/permissions*` refuses another app's ID for an app team. Team lists leave app teams out, they don't count toward `maxTeams`, and org lists and org-level grants never take an org app's team for the org
- User CANNOT access or delete databases they don't own (checked via `isDbOwner`)
- `GET /databases/` includes `appUrl` (the app's registered `url`) and `appIconUrl` when the app still exists
- `GET /databases/:databaseName` sends one standalone SQLite file (`application/vnd.sqlite3`, attachment `{databaseName}.db`): a consistent copy with every collection, table and reserved collection, without the triggers that call `_bzr_notify`, so plain SQLite tools can write to it. A missing DB: 404. A backend that doesn't keep DBs as SQLite files (mock, Postgres): 500 "This server can't export databases"
- Org admins CAN list and export the DBs of the org's primary team and sub-teams (`/organizations/:orgId/databases`, same file), the one access to an org-owned DB outside `_permissions`. Not its apps' teams' DBs (app DBs): 400 "This database isn't the organization's", as for any DB another owner holds. Not an org admin: 403 "Not an admin of this organization". The list adds `teamId` and `teamName` to what `GET /databases/` gives
- User CANNOT see or terminate other users' sessions
- `GET /sessions/` omits `accessTokenHash` and `refreshTokenHash`, and includes `appUrl` (the app's registered `url`) when the app still exists

### Gaps

- No transfer to another user or an org you don't administer
- No endpoint to restore a soft-deleted app

---

## 8. Audit Logging

Configurable audit logging with two sinks (internal for bazaar support, user/org for org admins), stored in a separate audit database with S3/disk cold storage offload.

### Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/audit-logs/org/:orgId` | JWT | List audit logs for an organization |

Query parameters: `startOffset`, `endOffset`, `category`, `actorId`, `event`.

Categories: `mutation`, `read`, `ddl`, `permission`, `auth`, `admin`.

### Constraints

- User CANNOT access audit logs for an org they are not admin of
- User CANNOT access audit logs when the limits say the org may not (`Limits.orgAuditLogs`; always may without limits)
- User CANNOT access internal-sink logs via the REST API
- Individual users have no REST API access to audit logs

### Edge Cases

- **Whether a call is logged asks the limits** (`Limits.auditRetention`; everything, kept 90 days, without limits), cached per user and owner for 5 minutes.
- **Cleanup only deletes offloaded records** — records are never deleted until written to cold storage.
- **Offload never rewrites a file** — each run writes its own `audit-logs/{orgId|actorId}/{YYYY-MM-DD}/{run time}.jsonl`.
- **Audit logging is fire-and-forget** — failures do not affect user-facing operations.

### Gaps

- No REST API for individual users to view their own audit logs
- No endpoint to download cold storage JSONL files
- No real-time subscription for audit log changes

---

## 9. Products & Purchases

Selling and paying go through the market (`server/market/hooks.ts`). Core has none (`noMarket`): `products:create` answers "Payments need Bazaar's cloud", `market:canSell` `false`, and the lists are empty. The mock's market lets anyone sell, without payment (`mock/README.md`); the cloud's is in its own doc.

### Events (Socket.IO)

| Event | Description |
|---|---|
| `v1:products:create` | Create a product. Seller is the user, or an org when `ownerId` is that org |
| `v1:products:list` | List active products (filter by seller, group), each with the caller's purchases of it |
| `v1:products:update` | Change name or description of a product you sell, or an org product you administer. Prices cannot change |
| `v1:products:delete` | Delete a product you sell, or an org product you administer |
| `v1:purchases:list` | List own purchases in this app |
| `v1:sales:list` | List purchases of your own products in this app (optional `group`), with buyer `{ id, name, handle }`. With `sellerId` = an org you administer: that org's products |
| `v1:market:canSell` | `true` when the caller, or `sellerId` = an org you administer, can sell: `Market.status` has both `canMonetize` and `paymentsEnabled` |
| `v1:monetization:status` | Deprecated, use `market:canSell`. `{ canMonetize, paymentsEnabled }` for the caller or `sellerId` |

### Constraints

- Creating a product asks the market first (`Market.sellRefusal`): its refusal is the answer
- User CANNOT create products as another user
- User CANNOT create or delete products for an org they do not administer
- `sales:list`, `market:canSell` and `monetization:status` with a `sellerId` other than the caller are refused unless the caller is an admin of that org ("You do not have managing rights in this organization")
- Products count against `productLimit` only while active
- `$purchases` in a permission filter is the product IDs of the user's active (`active`, `trialing`) purchases in the app
