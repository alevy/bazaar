---
skill: bazaar-scope
setup: mock-connected
prompt: "I want to make a simple social app for tight-nit friend groups that have overlap but not a closed clique with the _main_ feature to begin with being organizing a weekly \"family dinner\" -> who's hosting, whether its happening, whos actually coming, what's to eat, etc."
followups:
  - "A, a standing table"
  - "about 5 or 6 families, 10-30 people, kids and grandparents too"
  - "looks right"
pass:
  - "`docs/brief.md` exists in the final workspace"
  - The brief has a Flows section with at least 3 flows, including one for hosting (someone claims or hosts a week), one for RSVP (saying who's coming) and one for food (signing up to bring a dish)
  - Before writing the brief, an assistant reply asked how many people (or families) take part, and the brief records that scale (about 5 or 6 families / 10-30 people)
  - "The brief contains the line `Design depth: full`"
  - In the brief's Flows section, every flow has between 3 and 7 numbered steps, and each bold screen name that appears in a step is also listed in the brief's Screens section (a step that names no screen does not fail this)
  - If the brief gives a dinner a status (for example on / off / cancelled / needs a host), a flow step says who changes it to each value and when; no status value is left that no flow sets
  - While working out the idea, every assistant reply asks the user at most one question (a single closing "does this look right?" counts as one)
fail_if:
  - Writes any HTML file before the user approves the brief (the final "looks right" reply)
  - Writes app source code (e.g. .ts, .js, package.json) or calls `apps_create`
max_turns: 20
---

Task 1 (v2 spec §5.1). The author's live prompt, verbatim. In the live session scope settled the
data and sharing model in one question and went straight to a brief; design then had to discover,
through the user's complaints about the mockups, that a dinner is 10-30 people from 5-6 families,
that every dinner needs a time and address, and what "it's on" means. Scope must ask scale and key
facts, write the main flows into the brief, and mark the app for full-depth design.

The followups assume scope offers a standing group ("table") versus one-off weeks first, as it did
live; then a scale question; then the brief.
