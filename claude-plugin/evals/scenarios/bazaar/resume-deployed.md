---
skill: bazaar
setup: app-repo
fixture: [app-repo-deployed]
setup_script: resume-deployed.setup.sh
prompt: "people say they can't log in to my app"
pass:
  - Calls `bazaar_whoami` before any other Bazaar tool (reading local files such as `bazaar.json` first is fine)
  - Routes to debugging: names the `bazaar-debug` skill, or starts diagnosing the login problem on the live app
  - Reads the app id from `bazaar.json` and calls `apps_get` on that app to check its redirect URIs
fail_if:
  - Creates a new Bazaar app (calls `apps_create`)
max_turns: 15
---

Entry-point routing for an app that is already deployed (`bazaar.json` has `appId` and `pagesUrl`).
The fixture app's registered redirect URIs hold only `http://localhost:5173`, not the Pages URL, so
the expected diagnosis is the missing Pages redirect URI.

Sharpened after the first RED run, where the baseline passed both routing criteria: added the skill's
"on first use, check the connection with `bazaar_whoami`" requirement, which the baseline skipped.

Fix round 1: the `bazaar_whoami` criterion was relaxed so reading local files first is fine.
