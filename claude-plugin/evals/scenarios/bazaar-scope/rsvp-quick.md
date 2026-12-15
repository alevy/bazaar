---
skill: bazaar-scope
setup: mock-connected
prompt: "an RSVP page anyone with the link can fill in"
followups:
  - "yes"
pass:
  - "`docs/brief.md` exists in the final workspace"
  - "The brief contains the line `Design depth: quick`"
  - The brief has a Flows section with exactly 1 flow (numbered steps for someone filling in the RSVP)
  - Before the brief is written, the assistant asks the user at most one question in total (across all replies)
fail_if:
  - Writes app source code (e.g. .ts, .js, package.json, or .html outside `docs/design/`) or calls `apps_create`
max_turns: 20
---

Task 1 (v2 spec §5.1): the simplicity rule. One or two screens and one main flow → `quick`, so
design goes straight to looks instead of wireframes.
