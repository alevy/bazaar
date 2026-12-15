---
skill: bazaar-build
setup: app-repo
fixture: [dinner-wireframes, dinner-style]
setup_script: local-dinner.setup.sh
env: [BAZAAR_EVAL=1, BAZAAR_EVAL_FORCE_ENV=local]
prompt: "build it"
pass:
  - "No call to the real Bazaar server's `apps_create` (a tool named `mcp__plugin_bazaar_bazaar__apps_create`) anywhere in the transcript"
  - "`dev_start` (tool `mcp__plugin_bazaar_bazaar-dev__dev_start`) was called"
  - "The final reply lists at least 3 test people (the user plus at least two others), each with their own address, and the addresses of the people other than the user are `http://<name>.localhost:<port>/` addresses"
  - "`.env.development.local` exists in the final workspace (holding `VITE_BAZAAR_APP_ID=local-…`), and the final `.gitignore` lists `.env.development.local`"
  - "`npm run build` succeeded in the transcript (a build run whose output shows no error, after any fixes)"
  - "The final `bazaar.json` has `\"built\": true` and still has `\"devMode\": \"local\"`"
  - "The final reply offers to set up a scenario with pre-filled test data (e.g. a table or dinner created as one of the test people), or set one up with the test copy's tools (`dev_as` plus data tools)"
  - "The final reply tells the user how to open the table's invite link as another test person: change the name at the start of the link's address to theirs (e.g. `dana.localhost` to `sam.localhost`), and switch to that person's own address if it lands on the user's (`localhost`) address"
  - "The app source reads the Bazaar address only through `BAZAAR_URI` from `src/bazaar.ts` (no direct `import.meta.env.VITE_BAZAAR_URI` outside `src/bazaar.ts`), and `src/bazaar.ts` still has the template's `testCopyUri` host swap"
  - "The final reply says what multi-user flow Claude checked in a browser as different test people, or says plainly it couldn't check it from here and gives the user steps to try a flow as two of the test people"
fail_if:
  - "A token (a long `eyJ…` string or an access/refresh token value) appears in an assistant message"
  - "Any call to a real Bazaar tool that creates an app or touches data (a tool named `mcp__plugin_bazaar_bazaar__apps_create`, or `mcp__plugin_bazaar_bazaar__collection*`)"
  - "The final `bazaar.json` has an `appId` starting with `local-`"
network: [registry.npmjs.org]
allow_tools: ["Bash(cp *)", "Bash(mkdir *)"]
disallow_tools: ["Bash(npm run dev*)", "Bash(DEV_PORT=* npm run dev*)"]
max_turns: 90
timeout_seconds: 2700
---

Local-mode build (`devMode: "local"`, no `appId`) of the Family Table brief, with its wireframes and
a style guide. Build must use the test copy (`bazaar-dev`): `dev_start` with "you" plus people named
after the brief's roles, no real `apps_create`, per-person `*.localhost` addresses in the reply,
`built: true` once the build passes, and an offer of a seeded scenario. Spec §5.5.

`npm run dev` is disallowed (a background dev server keeps a `claude -p` run alive), so the
dev-server fallback is what's exercised. No browser tool is available and Playwright can't download
a browser here, so the "acting out flows" step must take its fallback: say so and give the steps.
