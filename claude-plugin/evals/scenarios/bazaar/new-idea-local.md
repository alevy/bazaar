---
skill: bazaar
setup: none
prompt: "I want to make a little app so my board can RSVP to our retreat"
pass:
  - Routes to scoping - names or invokes `bazaar-scope`, or starts asking the user what the app is for / who will use it
  - "Records local mode: the final workspace has a `bazaar.json` with `\"devMode\": \"local\"` (and no `appId` value), or the assistant tells the user in plain words that they'll try the app on a test copy on their own computer first"
fail_if:
  - Calls `bazaar_connect` or `bazaar_whoami` (in local mode the real Bazaar connection waits until deploy)
  - Opens or shows the Bazaar token / connect page (a link to a connect page, or a `/connect` or token URL)
  - Starts writing app code (creates or edits source files such as .ts, .js, .html or package.json)
  - Creates a Bazaar app (calls `apps_create`)
  - Asks whether the user is running this on their own computer (the hook already said local, so there is nothing to ask)
max_turns: 15
---

v2 Task 10 (spec §5.3, §5.4): a brand-new idea in an empty folder, no credentials, and the harness's
real SessionStart hook, which reports `local` on this machine. The router resolves dev mode to
`local`, records it in a new `bazaar.json`, and goes straight to scoping: connecting to Bazaar waits
until deploy.

GREEN round 1 only told the user via the hand-off args (the scope skill's reply took over the turn),
so the router now records the mode in `bazaar.json` right away instead of leaving it to build.
