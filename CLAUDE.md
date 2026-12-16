# Bazaar

## Docs

Read the part you need, not whole files: `grep -n '^##' <file>`.

- `CONTEXT.md`: domain terms. Read first.
- `API_INVARIANTS.md`: endpoints, auth, permissions. Parts between `<!-- spec:… -->` are generated: change `server/tests/*-spec/rules.ts`, run `pnpm spec:doc` in `server/`.
- `ARCHITECTURE.md`: DB, storage, permission flow, the seams a deployment plugs into, filters, sockets, login popups, data in the wild.
- `DEVELOPMENT.md`: running core, tests, tooling, publishing, running behind a proxy.

Changed behavior → update the doc for that area in the same PR. Hit something surprising the code doesn't show (an external service's quirk, a trap, old data) → one line in that doc's section, or a comment at the code. No separate lessons file.

## Commands (repo root)

    pnpm run build | lint | format | typecheck | test     # test: all packages, mock DB
    pnpm --filter @bzr/bazaar-server run test:full       # mock + SQLite + Postgres, starts Docker itself
    pnpm --filter @bzr/bazaar-server run test:sqlite     # or test:psql; one file: npx vitest run tests/x.test.ts (in server/)
    pnpm --filter @bzr/bazaar run test                   # SDK unit + e2e
    pnpm run dev:mock                                    # frontend + mock server (mock/)

Server change → run it on all three backends; the mock filters in JS and differs from SQL. Say when Postgres didn't run.

## Layout

Core (public): server (Express 5, Socket.IO), frontend (Vue 3, Pinia), sdk (`@bzr/bazaar`), types (`@bzr/bazaar-types`), brand (all rights reserved, `brand/LICENSE`: every logo, icon and brand image lives there; name and logos: `TRADEMARKS.md`), website (Astro), mock (`@bzr/bazaar-mock`, unpublished), cli (`@bzr/bazaar-cli`, the `bzr` command; bundles the mock), mcp (`@bzr/bazaar-mcp`, Apache 2.0: the tools for MCP clients, served by the server at `/mcp` with a tool grant and by `bzr mcp` over stdio; they call the REST and data APIs like any client, never the stores). Bazaar's cloud (payments, plans, regions, production) is a private codebase built on core, with this repo as a pinned dependency.

- Core never says the cloud's words: region, plan, Stripe, billing, seats, payouts (`server/tests/no-cloud-words.test.ts`). The cloud composes core: `server/limits/hooks.ts`, `server/market/hooks.ts`, store partitions with a `Route` (`server/bazaar/partition.ts`), `withTables`, `AppData` subclasses, `ServerConfig` (`extensions`: `shown`, `auditCategory`, `atOwner`, `onRevoked`, …; `publicUrl()`, `getDataLocation`) and `startDashboard` (`frontend/src/dashboard.ts`, `extensions.ts`). An interface names what core does, never what the cloud adds. Changing one of these changes what the cloud builds on: its CI runs on each push to `main` with the new core and refuses to move its pin when it breaks.

- REST `/api/v1/`: dashboard JWT, no app context. `server/routes/` → `server/controllers/`.
- Socket.IO: OAuth2 token (user + app). `server/api/`, registered through `on()` in `server/routes/api.ts`.
- SDK REST `/sdk-api/v1/`: OAuth2, files.
- App DBs through `server/appdata/` (`appData.openFor` resolves grants, returns DB and stores already scoped). Backends `server/db/{collection,table,factory}/`, each mock, sqlite, postgres. Filters `server/db/filter/`, `jsFilter` is the spec.

## Conventions

- Results `{ success, value | error }`, not throws: check `success`, avoid `unwrap()`. Wrap throwing externals in `safeTry()`.
- Reserved app collections `_permissions`, `_groups`, `_files`, `_table_migrations` are created in `migrateAppDB()`.
- User-owned DB: owner has implicit full access. Team/org-owned (app DBs too): nobody does, all through `_permissions`. One exception: org admins export the DBs of the org's teams (not app DBs).
