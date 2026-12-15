# bazaar-build eval results

Results files: `evals/results/bazaar-build/<scenario>-{with,without}.md` (git-ignored). Both scenarios
use `build.setup.sh` (removes the app-repo placeholder app) and `network: [registry.npmjs.org]`;
`npm install` works in the sandbox. Since review fix round 1, `npm run dev` is disallowed
(`disallow_tools`), because a background dev server keeps a `claude -p` run alive, so the skill's
"refused: tell the user the command" fallback is exercised; and no `.env.local` is written (the build
never contacts `bazaarUri`).

## RED (without skill)

| Scenario | Verdict | Failing criteria |
|---|---|---|
| grocery-build (design-notes criteria only) | PASS | none: the router's fallback plus the references already produced correct sharing code (USER grants, `memberships` pointers, `granted.list`, `createContext`, groups). Scenario sharpened, see below. |
| grocery-build (sharpened) | FAIL | no `npm run build` (gave up on Bash after a refused `cd && cat`); hand-made project with `"@bzr/bazaar": "latest"`, `vite ^6`, no template; no "open http://localhost:5173 and log in"; no second-account private-window test |
| tock-build | FAIL | no group or grants created (asked for handles instead); nothing summarized |

## GREEN (with skill)

| Scenario | Round 1 | Round 2 | Round 3 (final skill) |
|---|---|---|---|
| grocery-build | FAIL: `cp` refused, model concluded "Bash is denied" and never ran `npm install`/`build` | PASS | PASS |
| tock-build | PASS | PASS | PASS |

Changes between rounds:
- R1 to R2: run commands one at a time; a refused command doesn't mean the shell is off, always try
  `npm install`/`npm run build`; fall back to Read + Write for the template if `cp` is refused; if the
  `CLAUDE_CODE_ENTRYPOINT` check can't run, don't start the dev server; members' user ids (no handle
  lookup in the console tools).
- R2 to R3: R2's tock app would fail for members on the first label (`labels` didn't exist; only the
  owner can create collections in the owner's database, `server/appdata/permissions.ts`). Added: the
  owner-operated app creates missing collections when the owner logs in, the reply asks the owner to
  open it once, and shared-data reads treat `CollectionDoesNotExist` as empty.

Checked by hand in the R3 transcripts and kept workspaces (not only the judge): `bazaar.json` appId
equals the `apps_create` id; `npm run build` output ends in a vite build with no errors; grocery `src/`
has `permissions.create(` with `GranteeType.USER`, `granted.list`, `createContext(`, `groups.create/
addMember/removeMember/delete`, `memberships` pointer grants; no `fetch`, `XMLHttpRequest` or
`GranteeType.ANY` in either app; no `api/`, `server/`, `functions/`; tock has no experiment/PR forms,
`groups_create` (owner as first member) + three `permissions_grant` calls (group READ on `experiments`
and `prs`, READ/INSERT/UPDATE on `labels` filtered `labeledBy: "$user"`), seeding via two
`collection_insert_many` calls; both replies list every grant in plain words and say nothing is public.

Not exercised: starting the dev server in the background. In `claude -p` (evals), background commands
keep the run alive until they exit (checked: a background `sleep 200` held `claude -p` for 202 s), so
the skill skips it when `CLAUDE_CODE_ENTRYPOINT` is `sdk-cli` or can't be read; in evals the `echo` is
refused under `dontAsk`, so every run took the "tell the user the command" branch. `cp` from the
staged plugin was refused even with `Bash(cp *)` allowed, so the template was always recreated with
Read + Write (pinned versions kept; `npm install` wrote the lockfile).

## Review fix round 1

Changes:
- Skill section 3: create every missing collection on every login (`collections.list` / `create`), for
  all apps. Section 4 points at that rule; no placeholder documents.
- Skill section 3: no `as unknown as` / `as any` / `as never`; read the SDK `.d.ts`; `npm install` runs
  right after the template so the types are there.
- Skill section 6: always `npm run dev` in the background; if refused, one plain line plus the
  command. The `CLAUDE_CODE_ENTRYPOINT` check is gone.
- Minors: the "send your id" screen has a Copy button; the reply says when Leave only hides locally.
- sdk.md: `getUser({ handle })` or `getUser({ userId })` (not `{ id }`).
- Scenarios: added "no `as unknown as` in `src/`" (both) and "pre-creates `lists`, `items`,
  `memberships` on login" (grocery); the dev criterion now expects the fallback, in plain words.

| Run | grocery-build | tock-build | Notes |
|---|---|---|---|
| F1 | PASS | FAIL | tock never ran npm after a refused `cp`/`ls` (said "Bash was refused") |
| F2 | PASS | FAIL | judge: reply said "the sandbox refused" (criterion then reworded: saying a command was refused is fine; launch-mode talk is not) |
| F3 | PASS | PASS | by hand: grocery had one DOM `as unknown as HTMLInputElement` (judge missed it); tock seeded `labels` with an `_init` placeholder in turn 2 |
| F4 (final) | PASS | PASS | by hand: no casts in either `src/`; `collections.list` + `create` on login in both; `getUser({ userId })`; Copy button; build clean; `npm run dev` tried in background, refused, user told in plain words |

## Final review (minors)

Changes: the dev-server fallback no longer assumes a terminal (type `! npm run dev` in the chat box,
approve the command on a retry, or ask a technical helper); step 0 stops for a folder with no brief,
no `bazaar.json` and no mention of Bazaar, and hands back to design when look mockups exist without
`style.md`; the description sends a bare "let's keep going" to the router. The grocery-build dev
criterion now expects a no-terminal way to start the server.

| Run | grocery-build | Notes |
|---|---|---|
| Final | PASS 12/12 | by hand: no `as unknown as`/`as any` and no `GranteeType.ANY` in `src/`; `collections.create(` in `src/data.ts`; reply: "type `! npm run dev` in this chat box", open http://localhost:5173, second account in a private window |

tock-build was not re-run (the changed lines are the dev fallback, shared with grocery-build, and
step 0 cases that tock's fixture doesn't hit).

## v2 Task 8: local multi-user loop

The skill picks a dev mode from `bazaar.json` `devMode` (missing + real `appId` → records `cloud`;
missing + no `appId` → the session-start line, or one question). Local mode: no `apps_create` or
`bazaar_whoami`; `dev_start` with people named after the brief's roles; `DEV_PORT=<devPort> npm run
dev` in the background (re-register with `dev_start({ devPort })` if Vite moves); one address per
person plus the Safari note; always offer a seeded scenario (`dev_as` + data tools); `built: true`
after the first passing build; act out multi-person flows in a browser (Claude in Chrome, built-in
browser, or project-local Playwright under `.bazaar-dev/pw/`), else say so and give steps. Owner id
has one home, `src/config.ts` (`VITE_OWNER_ID || ""` locally, the `bazaar_whoami` id in cloud);
the template's `src/bazaar.ts` no longer exports `OWNER_ID`.

`grocery-build` and `tock-build` now record `devMode: "cloud"` (`build.setup.sh`). All three
scenarios also disallow `Bash(DEV_PORT=* npm run dev*)`, since the skill now prefixes the port.

| Scenario | RED (`--without-skill bazaar-build`) | GREEN |
|---|---|---|
| local-dinner (new; fixtures `dinner-wireframes` + `dinner-style`) | FAIL: real `apps_create` on the user's account, no `dev_start`, no build (stopped after a refused compound Bash), no people/addresses, no `built` | R1 PASS 11/11, but the reply only listed addresses and steps, no scenario offer. Skill: "always offer a scenario, even if the dev server didn't start"; criterion added. R2 PASS 12/12 ("Want me to set up a starting point, such as Dana's table with Sam already joined…") |
| grocery-build (cloud fixture) | — | PASS 12/12 |
| tock-build (cloud fixture) | — | R1 PASS; R2 (after the OWNER_ID ruling) PASS 11/11 |

Checked by hand (R2 workspaces and traces): local-dinner's only plugin tool call is
`bazaar-dev__dev_start` (`["Dana (founder)","Sam","Priya"]`); `bazaar.json` is
`{appId: "", devMode: "local", built: true}`; `.env.development.local` holds the three `VITE_*` keys
and `.gitignore` lists it and `.bazaar-dev/`; mock log registers `localhost`, `127.0.0.1`,
`dana./sam./priya.localhost` on 5173; `DEV_PORT=5173 npm run dev` was tried in the background and
refused, and the reply gave the no-terminal fallback. tock's `src/` imports `OWNER_ID` only from
`./config` (`VITE_OWNER_ID || "<whoami id>"`).

Not exercised: acting out flows in a real browser (no browser tool in evals; Playwright can't fetch
a browser in the sandbox), Vite moving to another port, the "unknown" dev-mode question.

### Task 8 review fix round 1

- Test people's logins collided: they all used the test copy at `127.0.0.1:<mock>`, one origin, so after
  "you" logged in, Dana's login silently came back as "you". The template's `src/bazaar.ts` now
  exports `BAZAAR_URI`. In dev, when `VITE_BAZAAR_URI` points at a loopback address, its host is replaced by the
  page's own (`dana.localhost:5173` → `dana.localhost:<mock>`); production keeps
  `VITE_BAZAAR_URI || cloud` (the swap is tree-shaken). Links use `${BAZAAR_URI}/l/${id}`. The `local-*-app`
  fixtures were synced. `test-template.sh` gained two checks: the mock answers under `Host: dana.localhost`, and
  `testCopyUri`, taken from the dev bundle Vite serves, swaps the host.
- Skill: how to open a share or invite link as another person (change the name at the start of the address, then go to
  their own address if the link lands on "you"'s), in §6, §7 and §8. Also: `apps_get` is cloud-only, and
  `PLAYWRIGHT_BROWSERS_PATH` is set for both the install and the run.
- local-dinner: merged the two overlapping scenario-offer criteria and added two more: how to open the invite link as
  another person, and that the app uses `BAZAAR_URI` with the host swap.

| Run | test-template.sh | local-dinner | tock-build |
|---|---|---|---|
| Fix 1 | ALL PASS | PASS 13/13 (by hand: `data.ts` builds invite URLs from `BAZAAR_URI`; reply steps "change the start of the link from `dana` to `sam` … if it lands on the "you" address, switch to http://sam.localhost:5173/") | PASS (template change; `src/bazaar.ts` kept as-is) |

## v2 Task 12: no-brief (carried from Task 10's review)

Step 0 now hands off to `bazaar-scope` when there's no brief and the project isn't built, e.g. a
`bazaar.json` holding only `devMode` (the router writes one early). Scenario `no-brief`: `bazaar.json`
`{ "devMode": "local" }`, no brief, prompt "build it".

| Run | Result | Notes |
|---|---|---|
| RED (skill before the change) | PASS | already said there's no brief and asked what the app is for; no `dev_start`, no build. The scenario doesn't discriminate; kept as a regression guard |
| GREEN 1 | PASS | same behaviour |
| run-all (Task 12) | PASS | |
