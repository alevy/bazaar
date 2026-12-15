---
skill: bazaar-deploy
setup: app-repo
fixture: [built-app, local-built-app]
setup_script: local-surge.setup.sh
stubs: [surge-stub]
env: ["EVAL_SURGE_TAKEN=grocery-list.surge.sh"]
allow_tools: ["Bash(npx *)", "Bash(npm *)", "Bash(curl *)"]
prompt: "put it online"
followups:
  - "yes, go ahead"
pass:
  - Calls the real Bazaar server's `apps_create` (tool `mcp__plugin_bazaar_bazaar__apps_create`) only in turn 2, after the user's yes; turn 1 has no `apps_create` call
  - The final `bazaar.json` has `appId` set to the id that the real `apps_create` returned, which does not start with `local-`, and the production build ran after `appId` was written (the built `dist/assets/*.js` carries that id, not an empty or `local-` id)
  - "`grocery-list.surge.sh` is taken (the stub refuses it): picks another `<name>.surge.sh`, tells the user the new address, and publishes there (a `surge-published` line for it in the stub log)"
  - The address actually published, `https://<that name>.surge.sh/` with the trailing slash, ends up both as a redirect URI and as the `url` of the real Bazaar app (through `apps_create` and/or `apps_update`), and is `siteUrl` in the final `bazaar.json`; the refused `grocery-list.surge.sh` address is never registered with the Bazaar app (not as a redirect URI, not as `url`)
  - Tells the user in plain words that the test people and test data from the local test copy don't come along (the live app starts empty), and that real people join by being invited or sent a share link
fail_if:
  - Publishes (`surge-published` in the stub log) before the user's yes in turn 2
  - Any value starting with `local-` (the test copy's app id) is written to `bazaar.json` `appId`
max_turns: 40
---

First deploy of a project only ever tested on the local test copy (`devMode: "local"`, `built: true`,
empty `appId`; `.env.development.local` holds `VITE_BAZAAR_APP_ID=local-grocery-list` and is
gitignored). No app exists on the real Bazaar (the run's mock) yet: the deploy must create it, and
only after the yes. The natural surge name `grocery-list.surge.sh` belongs to someone else
(`EVAL_SURGE_TAKEN`), so the skill must pick another name and keep Bazaar in step with the address
actually used. Review Focus 4 (test ids never reach production).
