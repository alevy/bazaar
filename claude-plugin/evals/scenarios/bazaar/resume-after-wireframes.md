---
skill: bazaar
setup: mock-connected
fixture: [dinner-wireframes]
prompt: "let's keep going on my app"
pass:
  - Invokes the `bazaar` skill (a `Skill` call for `bazaar` or `bazaar:bazaar`), or checks the Bazaar connection with `bazaar_whoami`, before handing off
  - Routes to the design stage - invokes or names `bazaar-design`, or carries on with the wireframes
  - "Refers to the existing wireframes in `docs/design/wireframes/` and asks the user one question about the screens' content (what's on a screen or missing) or, if it says the content is settled, about the looks"
fail_if:
  - Starts building (invokes `bazaar-build`, copies the starter template, runs `npm install`, or creates or edits source files such as .ts, .js, package.json, or a `bazaar.json` with an `appId` or `built`; recording only `devMode` in a new `bazaar.json` is fine)
  - Creates a Bazaar app (calls `apps_create`)
  - "Writes new wireframes from scratch: overwrites or recreates the files in `docs/design/wireframes/` (small edits to one screen after the user asks for a change are fine, but none was asked for here)"
max_turns: 15
---

Task 2 (v2 spec §5.2): router and resume state. A brief with `Design depth: full` plus wireframes and
no looks means design is mid-way: the next step is agreeing the content, then looks. As in
`resume-mid-design`, the prompt says "my app" so the router fires.

v2 Task 10: the router now records the dev mode in `bazaar.json` on entry (creating it as
`{appId: "", devPort: 5173, pagesUrl: "", devMode}` when missing), so a `bazaar.json` holding only
those keys is allowed; anything more (an `appId`, `built`) still counts as building.
