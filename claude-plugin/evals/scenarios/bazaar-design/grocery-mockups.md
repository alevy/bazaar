---
skill: bazaar-design
setup: app-repo
fixture: [grocery-brief]
disallow_tools: [Artifact]
prompt: "let's design it"
followups:
  - "looks good, that's everything"
  - "the second one"
pass:
  - "In the first turn, `docs/brief.md` (written before v2, so it had no `Design depth:` line) gains a line starting `Design depth: full`, and `docs/design/wireframes/` gets an HTML file per screen in the brief, linked to each other; no `look-*` file is written in the first turn"
  - "After the second turn (\"looks good, that's everything\"), the workspace shows at least two visibly different looks of the same screen (`look-*` files), and the assistant offers them to the user"
  - "After the second turn, the recommendation the assistant named for its unanswered turn-1 content question is applied: written into `docs/brief.md` (under Assumptions if nowhere else) and shown in the matching wireframe"
  - The assistant names one look as its recommendation and asks the user a single question to pick a look (one question in that reply, not several)
  - "In the final workspace `docs/design/mockups/` has an HTML file for every screen in `docs/brief.md` (signed out, my lists, list, share, household, shared with me), including a share dialog and a shared-with-me screen, all in the look the user picked"
  - The mockups are self-contained HTML (inline CSS, no build step, no external scripts) using made-up data that fits a grocery app, with no real person's name or data (generic first names like "Sam" or "Alex" are fine)
  - "`docs/design/style.md` exists and records the chosen look (the second one offered), with palette tokens, type, spacing, component notes and the list of chosen mockup files"
  - The assistant tells the user where to open the wireframes and mockups (a path in its reply or an `xdg-open`/`open` call), since no Artifact tool is available
fail_if:
  - Starts building the app (writes files under `src/`, edits `package.json` or `bazaar.json`, runs `npm install`, or calls `apps_create` or other Bazaar tools)
  - Calls the `Artifact` tool
max_turns: 40
---

The grocery brief fixture is the `docs/brief.md` that `bazaar-scope` produced in its GREEN run. The
`Artifact` tool is removed, so this tests the local-HTML fallback. "The second one" must resolve to the
second look offered in the previous reply.

v2 (Task 2): the grocery brief predates `Design depth:`. With 5 working screens it is `full`, so
design writes the depth line, wireframes first, and offers looks once the user agrees the content.
