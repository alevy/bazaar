# Bazaar

Backend as a service with scoped data ownership. Users own their data; apps get a database, files, permissions and payments per user, team or org without running a backend.

Pitch: [bzr.dev](https://www.bzr.dev). Building an app on Bazaar: [docs](https://www.bzr.dev/docs/), SDK on npm as [`@bzr/bazaar`](https://www.npmjs.com/package/@bzr/bazaar).

This repo is the platform itself, core: server, dashboard, SDK, mock and website. One server with no account limits and no payments. Self-hostable: data, accounts, teams, orgs, contacts, notifications, links, email, logins, the dashboard.

Bazaar's hosted service runs core with payments (plans, marketplace, payouts) and several regions on top, in its own codebase. It composes core through neutral interfaces (`ARCHITECTURE.md` → Core and the cloud).

## Packages

pnpm workspaces + Turbo.

| Dir               | Package                      | What                                                                             |
| ----------------- | ---------------------------- | -------------------------------------------------------------------------------- |
| `server/`         | `@bzr/bazaar-server`         | Express 5 REST API + Socket.IO data API. Mock, SQLite or Postgres                |
| `frontend/`       | `@bzr/bazaar-frontend`       | Dashboard: Vue 3 + Vite + Pinia                                                  |
| `sdk/`            | `@bzr/bazaar`                | Browser SDK for apps. Published, Apache 2.0                                      |
| `types/`          | `@bzr/bazaar-types`          | Types shared by SDK and server. Published, Apache 2.0                            |
| `brand/`          | `@bzr/brand`                 | Logos, icons, design files, shared Tailwind/DaisyUI styling                      |
| `website/`        | `@bzr/website`               | Marketing site and docs (Astro + Starlight, docs in `website/src/content/docs/`) |
| `cli/`            | `@bzr/bazaar-cli`            | `bzr`: mock server for developing apps locally (`bzr mock`), a real Bazaar from the terminal (`bzr login`, `bzr apps`), and its tools for MCP clients (`bzr mcp`). Published, bundles mock, server and MCP tools |
| `mock/`           | `@bzr/bazaar-mock`           | Mock server, run by `bzr mock` and the cloud. Not published (deprecated on npm)   |
| `mcp/`            | `@bzr/bazaar-mcp`            | The Bazaar tools for MCP clients (Claude and others): served at `/mcp` by the server, and over stdio by `bzr mcp`. Not published (bundled into the CLI), Apache 2.0 |

`docs/adr/` holds architecture decision records.

## Prerequisites

- Node 24+ (`engines`); CI and the Docker image use Node 26
- pnpm 10 (`packageManager` pins 10.34.9)
- Docker, for Postgres tests

## Quick start

```bash
pnpm install --config.ignore-scripts=false
pnpm --filter @bzr/bazaar-types run build
pnpm run dev:mock
```

- `.npmrc` sets `ignore-scripts=true`. The flag lets the allow-listed native builds (`better-sqlite3`, `esbuild`, `sharp`) run; without it every SQLite test fails. If `sharp` tries to build from source because a system libvips was found, prefix the install with `SHARP_IGNORE_GLOBAL_LIBVIPS=1`.
- `dev:mock` needs the built types. `pnpm run build` builds them too.

`dev:mock` starts the dashboard on http://localhost:5173 and the mock server on :3377 (Vite proxies `/api` to it). Sign up with any email, no code. Mock payments and email; data in memory, gone on restart (files in `mock/.db/blobs/`).

Core alone (SQLite, no payments): `pnpm run dev` with `server/.env` holding `NODE_ENV=development`, `EMAIL_PROVIDER=mock` and the dev JWT keys from `.env.local`. Running it without Vite: [DEVELOPMENT.md](DEVELOPMENT.md) → Run locally.

## Tests

```bash
pnpm run test                                        # all packages; server on mock DB
pnpm --filter @bzr/bazaar-server run test:sqlite
pnpm --filter @bzr/bazaar-server run test:psql       # starts Postgres in Docker (:5433)
pnpm --filter @bzr/bazaar-server run test:full       # mock, SQLite, Postgres in one run
```

The mock DB filters in JS and differs from SQL: run `test:full` for server changes. CI runs the mock tests on PRs and all three backends on `main`.

One file: `cd server && npx vitest run tests/auth.test.ts`.

## Build, lint, format, typecheck

```bash
pnpm run build
pnpm run lint
pnpm run format       # prettier --write
pnpm run format:check # prettier --check, as CI runs it
pnpm run typecheck
```

## Further reading

- [CONTEXT.md](CONTEXT.md): domain terms and entities
- [ARCHITECTURE.md](ARCHITECTURE.md): DB backends, storage, permissions, the seams a deployment plugs into
- [API_INVARIANTS.md](API_INVARIANTS.md): API rules, authorization, ownership
- [DEVELOPMENT.md](DEVELOPMENT.md): running core, Docker image, tests, tooling

## Releases

Pushing a tag publishes to npm (`.github/workflows/publish-*.yml`). The workflows publish the version in `package.json`, not the tag, so bump it first.

| Tag            | Publishes                                                                  |
| -------------- | -------------------------------------------------------------------------- |
| `sdk-vX.Y.Z`   | `@bzr/bazaar-types` (if that version isn't on npm yet), then `@bzr/bazaar` |
| `types-vX.Y.Z` | `@bzr/bazaar-types` only                                                   |
| `cli-vX.Y.Z`   | `@bzr/bazaar-cli`, with the mock, server and dashboard bundled             |

```bash
git tag sdk-v1.12.0 && git push origin sdk-v1.12.0
```

## Deployment

Not in this repo. Bazaar's hosted service builds its own image with core in it; after every green push to `main`, CI hands the commit to it (`.github/workflows/ci.yml`, skipped on forks).

## License

Bazaar is Fair Source. Read it, run it, change it, build products on it. The one thing you can't do is offer Bazaar itself as a competing service. Each release becomes Apache 2.0 two years after it ships.

| Part                                            | Licence                                                 |
| ----------------------------------------------- | ------------------------------------------------------- |
| Server, dashboard, mock, website, everything else outside the rows below | [FSL-1.1-ALv2](LICENSE): any use except a competing service; Apache 2.0 after two years |
| `sdk/`, `types/`                                | [Apache 2.0](sdk/LICENSE): ship them in your app        |
| `brand/`                                        | All rights reserved, use allowed as part of Bazaar and to refer to it ([brand/LICENSE](brand/LICENSE)) |

Questions (self-hosting, selling apps, client work): [LICENSING.md](LICENSING.md). The licences cover the code, not the Bazaar name or logos: [TRADEMARKS.md](TRADEMARKS.md).
