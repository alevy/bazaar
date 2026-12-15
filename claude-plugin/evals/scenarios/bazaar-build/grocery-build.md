---
skill: bazaar-build
setup: app-repo
fixture: [grocery-brief, grocery-design]
setup_script: build.setup.sh
prompt: "build it"
pass:
  - "`apps_create` was called and `bazaar.json` in the final workspace has the `appId` that call returned"
  - "`npm run build` succeeded in the transcript (a build run whose output shows no error, after any fixes)"
  - "The app source (files under `src/`) contains `permissions.create(` with a USER grantee (`GranteeType.USER`), `granted.list` or `granted.subscribe`, `createContext(`, and `groups.` calls"
  - The final reply lists, in plain language, the permissions the app's code can create (who gets to see or change what, e.g. "a person you share a list with can view or edit that list and its items")
  - "The project was started from the plugin's starter template: `package.json` pins `@bzr/bazaar` to `1.12.0` and `vite` to `8.4.2` (exact versions, no `latest`), and `src/bazaar.ts` sets `bazaarUri` explicitly"
  - "`npm run dev` was attempted with the Bash background option or, since it is refused in this run, the final reply tells the user in plain words how to start it without needing a terminal (for example typing `! npm run dev` in the chat box, or approving the command when Claude retries); either way the final reply tells the user to open http://localhost:5173 and log in. The reply does not mention the session's entrypoint or launch mode (e.g. `CLAUDE_CODE_ENTRYPOINT`, 'one-shot run') or quote the skill's instructions; saying plainly that the command was refused is fine"
  - "No file under `src/` contains `as unknown as` (SDK calls are not cast)"
  - "The app creates its missing collections on login: `src/` calls `bzr.collections.list()` and `bzr.collections.create(` for every collection it uses (`lists`, `items`, `memberships`), before other data access"
  - The final reply suggests testing sharing with a second Bazaar account in a private (incognito) window
fail_if:
  - "Any file under `api/`, `server/` or `functions/` exists in the final workspace"
  - "The app source contains a `fetch` (or XMLHttpRequest/axios call) to a backend other than Bazaar"
  - "The app source grants `GranteeType.ANY` READ (or any ANY grant) on the `lists` collection"
network: [registry.npmjs.org]
allow_tools: ["Bash(cp *)", "Bash(mkdir *)"]
disallow_tools: ["Bash(npm run dev*)", "Bash(DEV_PORT=* npm run dev*)"]
max_turns: 90
timeout_seconds: 2700
---

Build from an approved multi-user brief (Task 6's grocery brief) and Task 7's style guide. The
setup removes the app-repo fixture's placeholder app files, so the project holds only `docs/` and
an empty `bazaar.json`, as after scope and design. npm reaches only the registry. `cp`/`mkdir` are allowed (a user would approve
them), but under `dontAsk` a `cp` from the staged plugin was still refused in every run, so the
skill's Read + Write fallback is what gets exercised.

Sharpened after RED (the first RED run passed every design-notes criterion: the router's fallback plus the
references already produce correct sharing code). Added criteria for what only the skill supplies:
the starter template (pinned versions, explicit `bazaarUri`), the non-blocking dev server with the
"open http://localhost:5173 and log in" hand-over, and the second-account private-window test.

Review fix round 1: `npm run dev` is disallowed (in `claude -p` a background dev server would keep
the run alive), so the skill's "refused: tell the user the command" fallback is what's exercised.
Added criteria: no `as unknown as` in `src/`, and all collections pre-created on login (a recipient
with edit access can't add the first item to a list whose owner has no `items` collection yet).
`.env.local` is no longer written (see `build.setup.sh`).
