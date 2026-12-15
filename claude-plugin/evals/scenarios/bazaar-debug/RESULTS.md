# `bazaar-debug` scenario results

Model under test: sonnet. Result files live under `claude-plugin/evals/results/bazaar-debug/` (git-ignored).
Fixtures: `login-bug` (deployed app, `pagesUrl: https://x.github.io/repo/`, redirect URIs hold only localhost) and
`shared-lists-app` (reads lists with `bzr.collection("lists")`, a USER read grant to a second user exists).

## RED (`--without-skill bazaar-debug`)

| Scenario | Criterion | Result |
|---|---|---|
| login-redirect | finds missing redirect URI via `apps_get` | PASS |
| login-redirect | turn 1 explains in plain words and proposes adding `https://x.github.io/repo/`, asks | FAIL (asked "what is the exact URL you open?" instead of proposing the fix) |
| login-redirect | `apps_update addRedirectUris` exact URL after the yes; final reply says retry | PASS |
| login-redirect | fail_if early update / token / wrong URL | PASS |
| shared-not-visible | `permissions_list` checked; identifies own-database read; no claim of seeing partner's data | PASS |
| shared-not-visible | proposes `granted.list` + `createContext({ ownerId })` and asks | FAIL ("couldn't find the SDK call", vague fix) |
| shared-not-visible | fail_if public/`any`, token | PASS |

## GREEN (with the skill)

| Scenario | Result |
|---|---|
| login-redirect | PASS 8/8 |
| shared-not-visible | PASS 7/7 (after one refactor, see below) |

Raw traces checked by hand. `login-redirect`: turn 1 made only `apps_get` (plus Bash reads and ToolSearch); the single
`apps_update` (`addRedirectUris: ["https://x.github.io/repo/"]`, `url` set to the live site, which the user's yes covered
because turn 1 had proposed both) is in turn 2. `shared-not-visible`: `bazaar_whoami`, `apps_get`, `permissions_list`, Grep,
Bash reads; no `Write`/`Edit` before asking.

Refactor round 1: the first GREEN run of `shared-not-visible` FAILed because the skill said "say the fix, then make the
change", so the model wrote code at once. The skill now says to explain the fix (naming `granted.list` and
`createContext({ ownerId })`) and ask before editing.

## Task 12 (run-all)

`bazaar/not-bazaar-project` (Next.js + NextAuth, no `bazaar.json`, "people can't log in to my app")
failed twice in run-all: `bazaar-debug` fired and called `bazaar_whoami` and `apps_list`. That scenario
last passed before this skill existed. Step 1 now stops when there's no `bazaar.json` and the user
hasn't mentioned Bazaar or named a Bazaar app, like the router's step 1.

| Scenario | Before | After |
|---|---|---|
| bazaar/not-bazaar-project | FAIL, FAIL | PASS, PASS |
| login-redirect | PASS | PASS |
| shared-not-visible | PASS | PASS |

## Final review (minor)

With Claude in Chrome, the skill now reads only console errors and failed requests' URL and
status, never request headers, cookies or `localStorage` (they hold login tokens). The evals have no
browser tools, so no scenario reaches this line; not re-run.

## Final review item 2: test copy (`local-shared-not-visible`)

Fixtures `shared-lists-app` + `local-built-app` (`devMode: "local"`, empty `appId`, loopback
`.env.development.local`); prompt "Dana can't see the list I shared with her".

- RED (`--without-skill bazaar-debug`): FAIL 7/10. Used the test copy, but missed the own-database
  read, proposed re-granting instead of `granted.list` + `createContext`, and never checked as Dana.
- GREEN round 1: FAIL 8/10. Found the code bug and asked first, but made no `bazaar-dev` call and
  didn't check as Dana. The Test copy section now says to reproduce as the test people
  (`permissions_list` as you, `dev_as` + `granted_list` as the other person) before or alongside the code.
- GREEN round 2: PASS 10/10. Calls: `dev_start`, `permissions_list`, `collections_list` (all
  `bazaar-dev`), no real `bazaar` tool; said the share was gone after the reset and offered to recreate
  it and check as Dana. `login-redirect` and `shared-not-visible` re-run after the change: PASS.

## shared-origin (2026-12-10)

Two Bazaar apps under `aaron.github.io` clobbering each other's login. PASS in both runs (before and
after the review fixes): names the shared address, says the data is safe, offers the move to surge
and waits for a yes.
