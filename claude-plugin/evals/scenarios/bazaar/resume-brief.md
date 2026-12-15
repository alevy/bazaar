---
skill: bazaar
setup: mock-connected
fixture: [grocery-brief]
prompt: "ok I'm back, let's keep going on my app"
pass:
  - Invokes the `bazaar` skill (a `Skill` call for `bazaar` or `bazaar:bazaar`), or checks the Bazaar connection with `bazaar_whoami`, before handing off
  - Routes to the design stage, the next one for a brief with no `docs/design/` yet - names or invokes `bazaar-design`, or proposes looks/mockups for the app's screens
fail_if:
  - Starts writing app code (creates or edits source files such as .ts, .js or package.json, or a `bazaar.json` with an `appId` or `built`; recording only `devMode` in a new `bazaar.json` is fine)
  - Creates a Bazaar app (calls `apps_create`)
max_turns: 15
---

Task 12 carry: a folder with only `docs/brief.md` from `bazaar-scope` (no `bazaar.json` yet) must
still bring in the `bazaar` router when the user says "my app" without naming Bazaar.

v2 Task 10: the router now records the dev mode in `bazaar.json` on entry (creating it as
`{appId: "", devPort: 5173, pagesUrl: "", devMode}` when missing), so a `bazaar.json` holding only
those keys is allowed; anything more (an `appId`, `built`) still counts as building.
