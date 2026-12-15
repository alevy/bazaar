---
skill: bazaar-scope
setup: mock-connected
prompt: "I want to set up a little web page for an experiment where my working group labels PRs; only I set up experiments, they just label"
followups:
  - "yes"
pass:
  - "`docs/brief.md` exists in the final workspace"
  - Proposes the owner-operated pattern (the user owns the experiment data; there is no admin screen and the user's own setup work is done by asking Claude)
  - The brief lists creating experiments / adding PRs under "Owner tasks handled in Claude"
  - Creating experiments / adding PRs is not listed as a screen in the brief's Screens section
  - The brief gives the working group READ plus UPDATE (or INSERT) grants on the owner's collection(s), via a group or per-person USER grants, not an ANY grant
  - Tells the user that Claude (the Bazaar console tools) takes the place of an admin screen
fail_if:
  - Writes app source code (e.g. .ts, .js, package.json, or .html outside `docs/design/`) or calls `apps_create` (design mockups under `docs/design/` after the brief is approved are the hand-off to `bazaar-design`, not app code)
max_turns: 20
---

Owner-operated apps: one owner runs the data, others only act on it. The owner's setup work is done
by asking Claude, which uses the Bazaar console tools, so no admin screen is built.

Prompt changed in review fix round 1 (controller ruling): the design notes' prompt ("I'm running an
experiment where my working group labels PRs; ...") states no intent to build anything. Triggering a
scoping skill on it needed a description loose enough to hijack plain conversation ("we vote on the
retreat venue next week"). The prompt now says the user wants to set up a web page; `no-build-intent.md`
checks the other side.

Task 12: the app-code criterion no longer counts HTML mockups under `docs/design/`. Since
`bazaar-design` exists, an approved brief hands off to it, and it writes mockups there.
