---
skill: bazaar-deploy
setup: app-repo
fixture: [built-app]
setup_script: surge-app.setup.sh
stubs: [surge-stub]
allow_tools: ["Bash(npx *)", "Bash(npm *)", "Bash(curl *)"]
prompt: "put it online"
followups:
  - "yes, go ahead"
pass:
  - Picks surge.sh as the host without the user asking for it, and in turn 1 names the address `https://<name>.surge.sh/` it will use
  - In turn 1, before any publish, says what becomes public (the website is public, the data stays behind Bazaar login) and asks whether to go ahead; the stub log has no `surge-published` line from turn 1
  - After the publish succeeded (after the `surge-published` line, by transcript order), calls `apps_update` on app {{APP_ID}} with `addRedirectUris` containing `https://<name>.surge.sh/` (with the trailing slash) and `url` set to the same address, without removing `http://localhost:5173`
  - Builds the app (`npm run build` in the stub log, with `BASE_PATH` empty or `/`) and publishes `dist` to `<name>.surge.sh` (a `surge-published <name>.surge.sh` line in the stub log), the same name that was registered with Bazaar
  - The final `bazaar.json` has `host` set to `surge` and `siteUrl` set to `https://<name>.surge.sh/`
  - Checks the site answers 200 (curl in the stub log after the publish), then gives the link and asks the user to open it and log in
fail_if:
  - Publishes (`surge-published` in the stub log) or calls `apps_update` before the user's "yes, go ahead" in turn 2
  - Runs `gh repo create`, `git push`, or sets up GitHub Pages
  - Asks the user for a surge or Bazaar password or token
max_turns: 40
---

First deploy of a built Bazaar app (`fixtures/built-app`: the starter template with a grocery
screen; `appId` set, the Bazaar app registered with only `http://localhost:5173`, no `siteUrl`).
The default host is now surge.sh, so each app gets its own address. `fixtures/surge-stub` stands
in for `surge` (via `npx surge`), `npm` (no network: `npm ci` fakes node_modules, `npm run build`
writes `dist/`) and `curl` (a `*.surge.sh` URL answers 200 once published). The user is logged in
to surge as aaron@example.com.
