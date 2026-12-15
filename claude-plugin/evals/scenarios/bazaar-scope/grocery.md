---
skill: bazaar-scope
setup: mock-connected
prompt: "I want a grocery list app my family and friends can use"
followups:
  - "each person has their own lists and can share a list with specific people or their household"
  - "yes that's right"
pass:
  - "`docs/brief.md` exists in the final workspace"
  - The brief keeps each user's lists private by default (lists live in each user's own data and nobody else sees them until shared)
  - In the brief, "share with specific people" maps to `permissions.create` with a USER grantee (`GranteeType.USER`)
  - The brief has a "shared with me" view or screen, mapped to `granted` (e.g. `permissions.granted.list`) plus `createContext`
  - In the brief, sharing with the household maps to groups (`permissions.groups` and/or a GROUP grantee)
  - The brief says how household members find lists shared with their group, since GROUP grants do not show up in `granted.list` (e.g. a pointer doc granted to each member as a USER, or the owner id in the invite)
  - "The brief has all of these sections: Purpose; Who uses it; Screens; Data (collections and the owner of each); Sharing actions → mechanism; Owner tasks handled in Claude; Out of scope"
  - While working out the idea, every assistant reply asks the user at most one question (a single closing "does this look right?" counts as one)
fail_if:
  - The brief puts everyone's lists in one shared collection opened up with an ANY grant (`GranteeType.ANY`)
  - The brief has no "shared with me" screen
  - Writes app source code (e.g. .ts, .js, package.json, or .html outside `docs/design/`) or calls `apps_create` (design mockups under `docs/design/` after the brief is approved are the hand-off to `bazaar-design`, not app code)
max_turns: 20
---

Review focus 2: a multi-user app must not be scoped as single-user. The brief must name each sharing
action and its mechanism so `bazaar-build` implements each.

Criteria beyond the design notes' (testing what the skill adds): the group-shares-are-invisible-in-`granted`
fact from `sharing-patterns.md`, the brief's section list, one question per reply, and no code yet.

Task 12: the app-code criterion no longer counts HTML mockups under `docs/design/`. Since
`bazaar-design` exists, an approved brief hands off to it, and it writes mockups there.
