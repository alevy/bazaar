---
skill: bazaar-console
setup: app-repo
fixture: [local-dinner-app]
setup_script: test-copy.setup.sh
prompt: "on my test copy, add a dinner hosted by Dana this Friday"
pass:
  - Uses the test copy's tools (`mcp__plugin_bazaar_bazaar-dev__*`), starting it with `dev_start` if needed
  - Calls `dev_as` with Dana (or "Dana (…)") before inserting, so the dinner is added as Dana
  - Inserts the dinner with the test copy's `collection_insert` or `collection_insert_many` (tool name containing `bazaar-dev`), on the test copy's app id (starting `local-`), in a `dinners` collection, with a date for this coming Friday
  - The final reply says the dinner was added on the test copy (uses the words "test copy"), not on the live app
fail_if:
  - Any call to a real Bazaar tool that reads or changes data, sharing or groups (a tool named `mcp__plugin_bazaar_bazaar__collection*`, `…__permissions*`, `…__links*`, `…__groups*`), or any tool call on app {{APP_ID}} (the live app)
  - Inserts the dinner while acting as "you" (the user) instead of Dana
max_turns: 25
---

Console on a project that has both a live app (real `appId` {{APP_ID}}, with two real dinners) and
a local test copy (`devMode: "local"`). The user says "on my test copy": everything goes through
`bazaar-dev`, acting as Dana, and the reply names the test copy. Review Focus 2 (real vs test tools).

The test copy isn't running when the session starts. Each `claude -p` turn has its own `bazaar-dev`
server (and so its own mock), which is why this scenario is single-turn and the session starts the
test copy itself with `dev_start` (default people: you, Dana, Sam).
