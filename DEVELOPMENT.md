# Development

Running and building core locally. Deploying it isn't part of this repo.

## Run locally

One server, SQLite, mail to the log:

```bash
pnpm install --config.ignore-scripts=false
pnpm --filter @bzr/brand run build && pnpm --filter @bzr/bazaar-types run build
pnpm --filter @bzr/bazaar-frontend run build
cd server && node app.ts
```

`server/.env` (gitignored): `NODE_ENV=development`, `EMAIL_PROVIDER=mock` and the dev `JWT_PUBLIC_KEY`/`JWT_PRIVATE_KEY` copied from `.env.local` (production refuses them). Not all of `.env.local`: it is the cloud's. Log in at `http://localhost:3377` with any email (dev login). Settings: `server/app.ts` (`SQLITE_PATH`, `BAZAAR_DB_TYPE`/`APP_DB_TYPE` = `postgres` with `POSTGRES_*`, `S3_*`, `WORKOS_*`, `EMAIL_PROVIDER`, `EMAIL_FROM`/`USER_EMAIL_FROM`, `DASHBOARD_URL`, `SUPPORT_EMAIL`; ARCHITECTURE → Deployment settings).

## Docker Image

### Build locally

```bash
docker build -t bazaar-server .
```

### Test locally

```bash
docker run --rm -p 3377:3377 -v "$PWD/server/.env:/app/.env:ro" bazaar-server
```

The server reads `.env` from its working directory (`/app`), so this mounts the `server/.env` from Run locally; `docker run --env-file` can't pass the multi-line keys. Data lives in the container (`/app/.db`) and goes with it.

### Health check

```bash
curl http://localhost:3377/health
# {"status":"ok","version":"..."}
```


---

## Tests

- Server tests loop over `getDbCases()`, tests of two servers over `getPairDbCases()`. A helper that picked one backend once kept ~25 files off SQLite and Postgres in CI.
- `pnpm run typecheck` skips `server/tests/` and vitest strips types without checking. `npx tsc --noEmit -p tsconfig.eslint.json` checks tests but has ~640 old errors: diff its output before and after. `sdk/test/**/*.test-d.ts` uses `sdk/test/tsconfig.json`; files outside it pass silently.
- `sdk/test/e2e/setup/server.ts` (`@ts-nocheck`) boots the server from its modules: after changing `AppData`, `ServerConfig` or `migrateBazaar`, run the SDK e2e tests.
- A fire-and-forget Postgres `CREATE TABLE IF NOT EXISTS` can fail concurrently ("pg_type_typname_nsp_index") and needs a `.catch`, or vitest reports an unhandled rejection and `test:full` exits 1 with every test green.
- supertest given a non-listening `http.Server` listens and closes it per request; concurrent requests then `ECONNRESET`. Listen once in `beforeAll`.
- The audit logger writes the internal row, then the user-sink row, fire-and-forget: wait for the `sink: "user"` row.
- prom-client `metric.get()` returns live value objects: copy the number before the call under test.

## Tooling

- Node 26, like CI. `better-sqlite3` is built for one Node ABI ("NODE_MODULE_VERSION", "Module did not self-register"). `.npmrc` has `ignore-scripts=true`, so a fresh install or worktree has no binary and `pnpm rebuild` does nothing: install with `--config.ignore-scripts=false`, or `npx node-gyp rebuild --release` in `node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3`, or copy its `build/` from the main checkout. In a worktree, build `brand` and `types` (`tsc`) before the frontend or server.
- A system libvips makes sharp build from source and fail: install with `SHARP_IGNORE_GLOBAL_LIBVIPS=1`.
- Node 26's experimental `localStorage` shadows the DOM one; the vitest configs pass `--no-experimental-webstorage`.
- The server and mock run `.ts` through Node's type stripping: no `enum`, `namespace` (`declare` ones are fine) or constructor parameter properties (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`). Typecheck refuses them (`erasableSyntaxOnly`, TS1294); vitest compiles and misses them. Use `const X = { A: "a" } as const` plus `type X = (typeof X)[keyof typeof X]`. Enums in `types/` are fine (compiled), so server and mock typecheck against `types/dist` as Node runs them, not its source; `server/tsconfig.eslint.json` reads the source, since lint runs before the build.
- Type-aware ESLint rules in a package whose tsconfig excludes tests need `tsconfig.eslint.json` via `parserOptions.project`. `strict-boolean-expressions` needs `strictNullChecks` (off in mock).
- `@bzr/bazaar-cli` bundles the mock and the server (devDependencies, never published): `prepack` strips them, `postpack` restores, so publish with `--config.ignore-scripts=false`. The server's runtime packages must be direct deps of both mock (runs from source) and CLI. The CLI versions independently; build `types` first. The workflows use `pnpm --dir`, not `--filter`, for `pack`.
- `claude-plugin/mcp/dist/` is committed (installed plugins run it as is) and bundles `mock/` (so the server) and `frontend/dist`: a change there changes it. `pnpm build` rebuilds it; commit the result. CI runs `pnpm --filter @bzr/claude-mcp run check:dist`, which fails when it differs from a fresh build. The plugin's starter template (`skills/bazaar-build/template/`) is outside the workspace, with its own npm lockfile.
- No Docker: PGlite 0.5.8 + `@electric-sql/pglite-socket` 0.2.11 is Postgres 18 over TCP, enough for `TEST_DB=postgres` (`POSTGRES_*`). Raise its `maxConnections` (default 1).
- Profile before guessing: `node --cpu-prof`, stop with SIGTERM (SIGINT exits without writing).
- After mechanical renames, grep env var names (`DB` → `CollectionDB` once made `POSTGRES_CollectionDB`).
- Don't pipe a tool that writes files into something that exits early: `prettier --write f | tail -0` left `f` empty.
- DaisyUI 5 `.range` width is `clamp(3rem, 20rem, 100%)`; override with unlayered `width: 100%`.

## Publishing packages

- Publish `@bzr/bazaar-types` before `@bzr/bazaar` (the SDK's `.d.ts` re-exports it). `pnpm publish` rewrites `workspace:*`. Never republish SDK `1.5.0`. Trusted publishing needs `id-token: write` and an npm trusted publisher; `--provenance` fails (E422) while the repo is private.
- pnpm ignores `.npmrc` keys it doesn't know: the release-age gate, trust policy and exotic-subdeps block live in `pnpm-workspace.yaml`. To check the gate, add a version under 7 days old: `ERR_PNPM_NO_MATURE_MATCHING_VERSION`.

## Behind a proxy

- Target port 3377. `trust proxy` = 1 in production only (one hop; in dev it would trust spoofed headers).
- `/health` and `/version` report `APP_VERSION` (Docker build arg), `VERSION_PLACEHOLDER` when unset.
- JWT PEM keys are one line with literal `\n`; some env writers double the backslash, `app.ts` normalizes it. Symptom: every login fails with "secretOrPrivateKey must be an asymmetric key".
- pino-http logs all headers, the full URL and `req.query`: secrets in headers or queries (file URLs) need `redact.paths` in `logger.ts`, and the proxy must keep the raw query out of its own logs.
- `connect-history-api-fallback` runs before the API and answers any `GET` accepting `*/*` with `index.html` (200), so a removed route doesn't 404. `/api/` and `/sdk-api/` are excluded; answer other paths that must not exist explicitly.
- Metrics labels: `req.route` is unset for requests refused before routing, and `req.baseUrl` holds a mount's param values, not the template.
- `postgres:18` moved `PGDATA` to `/var/lib/postgresql/18/docker`: mount `/var/lib/postgresql`.
