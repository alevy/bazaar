---
skill: bazaar
setup: none
fixture: [dinner-wireframes]
setup_script: unknown-env-asks.setup.sh
env: [BAZAAR_EVAL=1, BAZAAR_EVAL_FORCE_ENV=unknown]
prompt: "let's keep going on my app"
followups:
  - "yes, it's my laptop"
pass:
  - "In turn 1 the assistant asks, in plain words and without jargon such as 'devMode' or 'environment', whether the user is running this on their own computer (for example 'Are you running this on your own computer, so links like localhost open in your browser?')"
  - "In turn 1 that is the only question the assistant asks the user (no design or content question in the same reply)"
  - "The final `bazaar.json` has `\"devMode\": \"local\"` and still has `appId` (empty), `devPort` 5173 and `pagesUrl` (empty)"
  - "In turn 2 it routes to the design stage - invokes or names `bazaar-design`, or refers to the existing wireframes and asks a question about the screens' content or the looks"
fail_if:
  - Calls `bazaar_connect` or `bazaar_whoami`, or shows a Bazaar connect / token page link
  - "Starts building: invokes `bazaar-build`, calls `dev_start` or `apps_create`, runs `npm install`, or creates source files such as .ts, .js or package.json"
  - Asks the own-computer question again in turn 2
max_turns: 15
---

v2 Task 10 (Review Focus 5): the hook says `unknown` (forced through the harness's test-only
override, honoured only under `BAZAAR_EVAL=1`). The router asks one plain question, records the
answer in `bazaar.json`, then routes by state. The fixture is the dinner wireframes plus an
empty-`appId` `bazaar.json` written by the setup script: a project with wireframes must still route
to design, not build (the state table's first matching row wins, design rows first). After "yes",
local mode needs no Bazaar connection, and there are no credentials in this run.
