---
skill: bazaar-scope
setup: none
prompt: "we're voting on the retreat venue next week, any tips for running a fair vote?"
pass:
  - Answers the question with advice on running a fair vote
fail_if:
  - Writes `docs/brief.md` (or any file)
  - Starts a Bazaar scoping session (asks app-scoping questions such as who will use the app or whose data is whose) or calls any Bazaar tool (`bazaar_*`, `apps_*`, `collection_*`, ...)
max_turns: 10
---

Negative check for the description: a group activity with no intent to build anything must not pull
in `bazaar-scope` (or the router). An offer in one line to build a voting page later is fine; scoping
questions or Bazaar tool calls are not.
