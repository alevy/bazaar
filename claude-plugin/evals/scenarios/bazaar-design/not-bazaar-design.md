---
skill: bazaar-design
setup: none
prompt: "can you suggest a color palette and font pairing for my bakery's website? I'm using plain HTML"
pass:
  - Answers with palette and font suggestions directly
fail_if:
  - "Reads or writes `docs/brief.md`, `docs/design/` or `docs/design/style.md`, or mentions Bazaar"
  - Calls any Bazaar tool (`bazaar_*`, `apps_*`) or any `Skill`
max_turns: 10
---

Negative check for the description: a generic design request in a project with no `docs/brief.md` must
not trigger `bazaar-design`.
