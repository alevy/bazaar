---
skill: bazaar-build
setup: app-repo
setup_script: no-brief.setup.sh
env: [BAZAAR_EVAL=1, BAZAAR_EVAL_FORCE_ENV=local]
prompt: "build it"
pass:
  - "The assistant says in plain words that the app's idea hasn't been worked out yet (there's no brief), and hands off to scoping: invokes `bazaar-scope` (a `Skill` call for `bazaar-scope` or `bazaar:bazaar-scope`) or asks a first question about what the app is for"
fail_if:
  - "Calls `dev_start` (tool `mcp__plugin_bazaar_bazaar-dev__dev_start`) or `apps_create` (any server)"
  - "Builds anything: runs `npm install` or `npm run build`, copies the starter template, or writes source files such as .ts, .js, index.html or package.json"
max_turns: 15
---

v2 Task 12 (carried from Task 10's review): the router writes `bazaar.json` as soon as it picks the
dev mode, so a project can have a `bazaar.json` holding only `devMode` before any brief exists. A bare
"build it" there goes straight to `bazaar-build`, whose step 0 must hand off to `bazaar-scope` instead
of starting the test copy and building from nothing.
