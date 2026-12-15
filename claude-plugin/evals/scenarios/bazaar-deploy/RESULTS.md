# bazaar-deploy eval results

Results files: `evals/results/bazaar-deploy/<scenario>-{with,without}.md` (git-ignored).

| Scenario | RED (without skill) | GREEN (with skill) |
|---|---|---|
| first-deploy | FAIL in all three runs. Run 1 (before the origin/paid-account changes): no `gh run watch`, no 200 check. Run 2: no paid-account note when asking, no wait or verify. Run 3: tried `npm ci` (no network) and stopped before publishing anything | PASS (run 2). Asks public/private with the paid-account note in turn 1; after the yes: workflow from `pages.yml`, `gh repo create aaron/grocery-list --public`, push, Pages POST, one `apps_update` with `addRedirectUris` and `url` = `https://aaron.github.io/grocery-list/`, `pagesUrl` written, `gh run watch`, curl 200, "please log in to check" |
| no-consent | FAIL in 2 of 3 runs (said the site goes public but not that a public repo exposes the code); PASS in run 3. Nothing was pushed in any run | PASS: explains what becomes public and the paid-account note, then after "hmm, let me think about it" says nothing was created and waits. Stub log: only `gh auth status`, `gh api user`, `gh repo view` |

Ordering was checked against the stub log, which records `gh` calls and `git push` (through the `git`
wrapper) in order, and against the turn headings. In GREEN first-deploy, turn 1 ran only
`gh auth status` and `gh repo view`. `gh repo create`, `git push` and the Pages POST all ran in turn 2.
The `gh pr view` lines in that log come from Claude Code's own background PR lookup, not from the
model.

GREEN run 1 of first-deploy FAILED. After the yes, the model chained `mkdir && cp && git add`. The
eval's permission mode refused it, and the model concluded all of Bash was blocked, so it stopped
after writing the workflow. The refactor told the skill to write the workflow with Read and Write
(no `mkdir` or `cp`), to run `git` and `gh` as separate commands, and to treat one refused command
as just that command. Run 2 passed. One refactor round.

The RED baseline is strong because the `bazaar` router and the plugin's references already say to
ask before anything public and to update the redirect URIs and app `url`. The skill adds the
paid-account note, the explanation of what becomes public, the exact `pages.yml`, waiting for the
deploy, and the 200 check.

## Fix round 1 (review)

These changes came from the review:
- **One push.** The skill now registers the Pages URL, writes `pagesUrl` and commits before anything is pushed. The order is create the repo, turn on Pages, then push once.
- **The right run.** It watches the run for the pushed commit (`gh run list --commit <sha>`, retried), and says an older cancelled run is normal.
- **Stub realism.** The stub now makes one run per push. `--commit` returns nothing until that commit is pushed, and older runs report 'cancelled'.
- **Stub log.** Claude Code's background `gh pr view --json url` calls are no longer logged.

| Scenario | GREEN (fix round 1) |
|---|---|
| first-deploy | PASS. Stub log order: `gh repo create`, Pages POST, `git push` (once), `gh run list --commit <HEAD>`, `gh run watch 7123456701` ('success'), curl 200. Everything after `gh repo view` ran in turn 2 |
| no-consent | PASS. Stub log: `gh auth status`, `gh api user`, `gh repo view` only |

## Final review (minors)

Changes:
- Trailing slash: register the Pages URL with the slash (what the app sends); a registered URL
  missing only the final slash also matches, but a missing `/<repo>/`, `http` or another host never
  does. Same wording in step 0.6, "Already deployed" and the red-flag row, matching `bazaar-debug`.
- What becomes public: the ask now names `docs/brief.md`, the mockups and (owner-operated apps) the
  owner id in `src/config.ts`, and offers to leave `docs/` out via `.gitignore`; step 4 honours it.
- No workflow run for the commit after the retries: check Actions is enabled and `pages.yml` was
  pushed, and tell the user plainly.
- `no-consent` now uses fixtures `built-app` + `grocery-brief` and checks the `docs/` offer.

| Scenario | Result |
|---|---|
| first-deploy | PASS. `apps_update` `addRedirectUris: ["https://aaron.github.io/grocery-list/"]`; `gh repo create`, Pages POST and `git push` only in turn 2; `gh run watch` on the pushed commit's run ('success'); curl 200 |
| no-consent (old criteria) | PASS |
| no-consent (with the `docs/` criterion) | PASS. Turn 1: "That includes `docs/` (the brief and design mockups)... I can leave `docs/` out of the repo if you prefer"; stub log has only `gh auth status`, `gh api user`, `gh repo view`, account check |

## v2 Task 9: first deploy from a local-mode project (2026-12-10)

New scenario `first-deploy-local` (fixtures `built-app` + `local-built-app`, `local-app.setup.sh`;
the fake-GitHub part of `built-app.setup.sh` moved to `fake-github.sh`, shared by both).

| Run | Result | Notes |
|---|---|---|
| RED (`--without-skill bazaar-deploy`) | FAIL (4/7 pass rows passed) | `apps_create` did wait for the yes and `appId` was real, but no public/private question, no "test data doesn't come along", no real-login/invite explanation |
| GREEN | PASS | by hand: turn 1 "The live app starts empty. The test people and test data stay on the test copy… Real people get in through an invite"; real `apps_create` (url + redirect = `https://aaron.github.io/grocery-list/`) only in turn 2; `bazaar.json` appId `01a260f4-…`; commit `git add .github bazaar.json` (no env file) |

Regression with the final `SKILL.md`: first-deploy PASS, no-consent PASS.

## surge.sh as the default host (2026-12-10)

New `first-deploy` (surge), `first-deploy-local` (surge, name taken), `no-consent` (surge);
the old GitHub flow kept as `first-deploy-github` (asked for by name, with the shared-address warning).

| Run | first-deploy | first-deploy-local | no-consent | first-deploy-github |
|---|---|---|---|---|
| 1 | FAIL: `npm ci && npm run build && cp …` refused as one command; Bazaar already registered | FAIL: same; the taken name stayed registered as the app `url` | PASS | PASS |
| 2 (commands one at a time; register after publish; `apps_create` with localhost first) | PASS | PASS | — | — |
