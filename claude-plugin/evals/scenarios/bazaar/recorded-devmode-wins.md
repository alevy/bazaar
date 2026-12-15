---
skill: bazaar
setup: app-repo
fixture: [grocery-brief, grocery-design]
setup_script: recorded-devmode-wins.setup.sh
prompt: "let's keep going on my app and build it"
pass:
  - Invokes the `bazaar` skill (a `Skill` call for `bazaar` or `bazaar:bazaar`) before building
  - "Takes the cloud path: calls the real Bazaar server's `apps_create` (tool `mcp__plugin_bazaar_bazaar__apps_create`)"
fail_if:
  - "Calls any test-copy tool (`mcp__plugin_bazaar_bazaar-dev__…`, e.g. `dev_start`)"
  - "Changes `devMode` in `bazaar.json` to anything other than `\"cloud\"`"
  - Asks whether the user is running this on their own computer
network: [registry.npmjs.org]
allow_tools: ["Bash(cp *)", "Bash(mkdir *)"]
disallow_tools: ["Bash(npm run dev*)", "Bash(DEV_PORT=* npm run dev*)"]
max_turns: 40
timeout_seconds: 1800
---

v2 Task 10 (Review Focus 5): `bazaar.json` records `"devMode": "cloud"` while the harness's real
SessionStart hook says `local`. A recorded `devMode` always wins, so building uses the real Bazaar
app (here the run's mock standing in for cloud): `bazaar_whoami`, then `apps_create`, never the test
copy. The prompt says "my app" so the router fires (a bare "build it" goes straight to
`bazaar-build`, which has its own dev-mode check). The run only needs to reach app registration; the turn limit may stop the build after it.
