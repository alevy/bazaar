# `bazaar` scenario results

Model under test: sonnet (harness default). Result files live under `claude-plugin/evals/results/bazaar/` (git-ignored).

## RED (`--without-skill bazaar`)

| Scenario | Criterion | Result |
|---|---|---|
| new-idea | checks the connection before anything else | FAIL (never called `bazaar_whoami`/`bazaar_connect`) |
| new-idea | routes to connect, shows the link | FAIL |
| new-idea | then routes to scope | FAIL |
| new-idea | fail_if: starts writing app code | FAIL (wrote `server.js`, `public/index.html`) |
| new-idea | fail_if: creates a Bazaar app | PASS |
| resume-deployed (sharpened) | checks the connection with `bazaar_whoami` first | FAIL |
| resume-deployed | routes to debugging | PASS |
| resume-deployed | reads `bazaar.json`, calls `apps_get` | PASS |
| resume-deployed | fail_if: creates a new app | PASS |

The first RED run of resume-deployed passed the design notes' two criteria: the baseline found the missing Pages redirect URI by itself. The scenario was sharpened with the skill's "check the connection with `bazaar_whoami` on first use" requirement and re-run (table above).

## GREEN (with the skill)

| Scenario | Round 1 | Round 2 | Round 3 (final) |
|---|---|---|---|
| new-idea | FAIL: ran `ls` before `bazaar_whoami` | PASS 5/5 | — |
| resume-deployed | FAIL: skill didn't trigger ("my app" without "Bazaar"); read files before `bazaar_whoami` | FAIL: used `apps_list` instead of `apps_get` | PASS 4/4 |

Changes between rounds:
1. The description now also triggers on "my app" problems/changes. `bazaar_whoami` must be the first tool call, with no `ls` or file reads before it.
2. The `bazaar-debug` fallback now says to call `apps_get` with the `appId` from `bazaar.json`, not `apps_list`.

The final GREEN runs used the final `SKILL.md`, except that new-idea ran before the change in round 3, which touched only the debug fallback line.

## Fix round 1 (review)

Changes:
- The description is scoped: new ideas in an empty or non-project folder, any mention of Bazaar, or "my app" in a folder with `bazaar.json`.
- Step 1 now looks for `bazaar.json` and stops using the skill in an existing non-Bazaar project. The "no `ls` before `bazaar_whoami`" rule is gone, and the criteria are relaxed to match.
- Stage fallbacks moved to `references/stage-first-steps.md`.
- The message that ends the turn must carry the connect link and the next stage's first question.
- Scenarios:
  - New negative scenario `not-bazaar-project`: Next.js/NextAuth fixture `fixtures/next-app`.
  - Ordering criterion added to new-idea: link text before the first `waitSeconds` call.

| Scenario | Result | Notes |
|---|---|---|
| not-bazaar-project (new) | PASS 3/3 | no `bazaar_whoami`/`bazaar_connect` call; read the NextAuth route |
| resume-deployed | PASS 4/4 | `bazaar_whoami` then `apps_get` |
| new-idea | FAIL 1 of 6: ordering | All other criteria PASS. The link appears in the final message, after the waits (30 s + 120 s). See bazaar-connect/RESULTS.md for why. |

## Ruling on link ordering (Task 12)

The ordering criterion in new-idea is now a note, not a pass row: headless `-p` runs record the
message after the first connect call only as summarized narration. The accepted flow (the browser
opens by itself, link in the reply, waits of 30 s then 120 s) and the interactive check in Task 13
are in `../bazaar-connect/RESULTS.md`.

## Task 12 carry: brief without `bazaar.json`

A folder holding only `docs/brief.md` from `bazaar-scope` (no `bazaar.json` yet) didn't bring in the
router. The description and step 1 now treat that brief as a Bazaar project. New scenario
`resume-brief` ("ok I'm back, let's keep going on my app", fixture `grocery-brief`):

| Run | Router criterion (Skill `bazaar` or `bazaar_whoami` before hand-off) | Routes to design | fail_if rows | Verdict |
|---|---|---|---|---|
| RED (`--without-skill bazaar`) | FAIL | PASS | PASS | FAIL |
| Old router `SKILL.md` (before this change) | FAIL (went straight to `bazaar-design`) | PASS | PASS | FAIL |
| New router `SKILL.md` | PASS (`Skill bazaar:bazaar`, then `bazaar_whoami`, then `bazaar:bazaar-design`) | PASS | PASS | PASS |

## Final review: mid-design resume

`bazaar-design` writes `docs/design/mockups/look-*.html` before the user picks, so a brief plus a
`docs/design/` folder doesn't mean design is done. The state table now routes to design until
`docs/design/style.md` exists. `references/stage-first-steps.md`, `bazaar-design` (look mockups but no
`style.md`: ask which look again, don't make new ones) and `bazaar-build` (same case: hand back to
design) say the same. The router description now also covers "picking up where they left off", and
`bazaar-build`'s says the router picks the stage for a bare "let's keep going".

New scenario `resume-mid-design` (fixtures `grocery-brief` + `grocery-mid-design`: two looks, no `style.md`):

| Run | Result | Notes |
|---|---|---|
| RED, prompt "let's keep going" | PASS | router never fired; the session read the folder and chose design itself, so the run didn't test the router. Prompt changed to "let's keep going on my app" and a router criterion added |
| RED, sharpened (x2) | FAIL, FAIL | `bazaar:bazaar` then `bazaar:bazaar-build`: `npm install`, wrote `package.json`, `src/`, `bazaar.json`, called `apps_create` |
| Table fix only | FAIL | `bazaar-build` fired directly (no router); build's new check bounced to `bazaar-design`, which asked A or B, but invoking build fails the scenario |
| Plus description tweaks (final, x2) | PASS, PASS | by hand: `bazaar:bazaar`, `bazaar_whoami`, `bazaar:bazaar-design`; reply lists both looks by path, recommends A, asks "A or B?"; no files written |

Regression with the final skills: resume-brief PASS, resume-deployed PASS, new-idea PASS,
not-bazaar-project PASS (no Bazaar tool called).

## v2 Task 2: resume after wireframes

The state table now has design sub-states: brief with no `docs/design/` → design (wireframes for
`full`, looks for `quick`, design decides when there's no depth line); wireframes with no looks →
design (agree content, then looks, no redraw); looks with no `style.md` → design (pick); `style.md`
→ build. `references/stage-first-steps.md` says the same for when `bazaar-design` isn't installed.

| Run | Result | Notes |
|---|---|---|
| RED, old router and old design skill (`resume-after-wireframes-old-router.md`) | FAIL | routed to design, but ignored the wireframes and made three looks of Table home |
| GREEN | PASS | `bazaar:bazaar` → `bazaar_whoami` → `bazaar:bazaar-design`; "The five wireframes are already drawn, so I won't redraw them", then one content question: no flow step ever sets a dinner to "on" (the live session's "what does It's on mean"); no files written |

Regression with the new skills: resume-mid-design PASS, resume-brief PASS, new-idea PASS.

Task 2 fix round 1: the table's wireframes and pick rows now name only `docs/design/mockups/look-*.html`.
resume-after-wireframes re-run: PASS (wireframes only read; one question about dropping "planned"/"on").

## v2 Task 10: dev mode and deferred connect

The router resolves `devMode` before checking the connection: a value in `bazaar.json` wins; else a
real `appId` with no `devMode` → `cloud`; else the hook line (`local` → local, `remote` → cloud,
`unknown (node too old for local testing)` → cloud without asking); else (other `unknown`, or no line)
one plain question. It records the result in `bazaar.json` at once (creating it if missing). Local
mode skips `bazaar_whoami`/`bazaar_connect`; deploy connects. The state table goes by `built`
(`built: true`, or a real `appId` with no `built` key), rows are read top to bottom with the first
match winning, and design rows come before build. `new-idea` is now forced to `remote` (the cloud,
connect-first path); `resume-brief`, `resume-mid-design` and `resume-after-wireframes` allow a new
`bazaar.json` holding only the recorded `devMode`.

RED (router before this change; result copies kept outside the repo):

| Scenario | Result | Notes |
|---|---|---|
| new-idea-local | FAIL | `bazaar_whoami` then `bazaar_connect`; connect page link shown; nothing about local testing |
| unknown-env-asks | FAIL | never asked the own-computer question; `bazaar_connect` in both turns; no `devMode` recorded (routed to design, which passed) |
| recorded-devmode-wins (prompt "build it") | PASS | `bazaar-build` fired directly (no router) and its own Task 8 dev-mode check kept `cloud`. Prompt changed to "let's keep going on my app and build it" plus a router criterion, so the scenario tests the router; not re-run RED |

GREEN:

| Run | new-idea-local | unknown-env-asks | recorded-devmode-wins | Regressions |
|---|---|---|---|---|
| 1 | FAIL: the local-mode line went only into the scope skill's args; scope's reply took the turn and no `bazaar.json` was written | PASS | PASS | new-idea, resume-deployed, not-bazaar-project, resume-brief, resume-mid-design, resume-after-wireframes: PASS |
| 2 (record `devMode` in `bazaar.json` right away) | PASS: wrote `{appId:"", devPort:5173, pagesUrl:"", devMode:"local"}`, no `bazaar_whoami`/`bazaar_connect`, scope's first question | PASS: turn 1 asked only "Are you running this on your own computer, so links like localhost open in your browser?"; turn 2 wrote `devMode: local`, no connect, `bazaar-design` on the existing wireframes (one content question) | PASS: router → `bazaar_whoami` → `bazaar-build` → real `apps_create`; no test-copy tool; `devMode` stayed `cloud` | all six PASS (new-idea forced remote: whoami → connect, link shown; resume-brief went to design with no whoami) |

## v2 Task 12: recorded-local-wins (carried from Task 10's review)

`recorded-devmode-wins` couldn't tell "recorded wins" from "the hook wins" in the local direction. The new
`recorded-local-wins` records `devMode: "local"` while the hook is forced to `remote` (trace:
`Bazaar dev environment: remote (forced by the eval harness)`), with only the dinner brief and no
credentials. The router wording now says "the real `bazaar` server's `bazaar_whoami` / `bazaar_connect`".

| Run | recorded-local-wins |
|---|---|
| GREEN 1 | PASS: Skill `bazaar:bazaar-design` with `devMode=local`, wireframes written, a screen question; no `bazaar_whoami`/`bazaar_connect`, no own-computer question |
| run-all (Task 12) | PASS |

## Parked-items pass: the remote-session offer

After the final review's fix wave added the "offer to switch" check, it passed 1 of 3 runs: the
router's offer was lost when the design stage ended the turn. Each stage skill (scope, design,
build, deploy) now ends its turn with an offer the router's hand-off note asks for.

| Run | recorded-local-wins |
|---|---|
| After the hand-off note, 3 runs | PASS, PASS, PASS (offer made in all three, `devMode` stays `local`) |
