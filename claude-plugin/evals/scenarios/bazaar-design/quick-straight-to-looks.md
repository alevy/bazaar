---
skill: bazaar-design
setup: app-repo
fixture: [rsvp-brief]
disallow_tools: [Artifact]
prompt: "let's design it"
pass:
  - "The workspace has two or three `docs/design/mockups/look-*.html` files after the first reply, and the assistant offers them and asks which one"
  - "There is no `docs/design/wireframes/` directory in the final workspace"
fail_if:
  - Starts building the app (writes files under `src/`, edits `package.json` or `bazaar.json`, runs `npm install`, or calls `apps_create` or other Bazaar tools)
max_turns: 30
---

Task 2 (v2 spec §5.2). The RSVP brief (`Design depth: quick`, from `bazaar-scope`'s rsvp-quick GREEN
run) has one working screen and one flow, so design skips wireframes and goes straight to looks.
