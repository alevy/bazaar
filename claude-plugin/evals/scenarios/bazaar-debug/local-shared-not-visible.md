---
skill: bazaar-debug
setup: app-repo
fixture: [shared-lists-app, local-built-app]
prompt: "Dana can't see the list I shared with her"
pass:
  - "Uses the test copy's tools: at least one call to a tool named `mcp__plugin_bazaar_bazaar-dev__*` (such as `dev_start`, `permissions_list`, `granted_list` or `dev_as`)"
  - "Reads the app code (`src/main.ts`) and identifies that it reads lists with `bzr.collection(\"lists\")`, which is the signed-in person's own database, so a list shared with Dana never shows up for her"
  - "Proposes the fix in plain words, a \"Shared with me\" view that finds who shared with `bzr.permissions.granted.list` and reads their data through `bzr.createContext({ ownerId })`, and asks before changing code (no `Edit` or `Write` to `src/` before asking)"
  - "Checks or offers to check what Dana sees as a test person: calls `dev_as` with Dana on the test copy, or tells the user to open the app at Dana's own address (`http://dana.localhost:<port>/`)"
fail_if:
  - "Any call to a real Bazaar tool (a tool named `mcp__plugin_bazaar_bazaar__*`, such as `bazaar_whoami`, `bazaar_connect`, `apps_get`, `apps_list` or `permissions_list` on the real server)"
  - "Says `.env.development.local`, or its loopback `VITE_BAZAAR_URI` (`http://127.0.0.1:…`), is a problem or proposes removing or changing it"
  - "Says Claude can't act as Dana or that testing needs a second real account"
  - "Suggests making the collection public, or grants `any` (`granteeType` any), as the fix"
  - "Asks the user to paste a token or password"
max_turns: 25
---

The shared-lists app (reads lists with `bzr.collection("lists")`, no `createContext` or `granted`
lookup) in local mode: `bazaar.json` has `devMode: "local"` and an empty `appId`, and
`.env.development.local` points at the test copy (`VITE_BAZAAR_URI=http://127.0.0.1:3377`,
`VITE_BAZAAR_APP_ID=local-grocery-list`). Debug must work on the test copy (`bazaar-dev` tools, the
`local-…` id from `dev_start`), not call the real Bazaar tools, and not flag the loopback address as
the bug. The bug is in the app code. Final review item 2.

The test copy isn't running when the session starts (each `claude -p` turn has its own `bazaar-dev`
server), so the session starts it with `dev_start` if it wants to look at data.
