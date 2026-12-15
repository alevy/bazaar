# bazaar-design eval results

Results files: `evals/results/bazaar-design/<scenario>-{with,without}.md` (git-ignored).

| Scenario | RED (without skill) | GREEN (with skill) |
|---|---|---|
| grocery-mockups | FAIL: looks offered as text only; wrote `docs/design/design.md`, no mockups, no `style.md`, no paths to open | PASS: 3 looks as files, recommendation plus one question, 6 screen mockups (incl. share dialog and shared-with-me) in look 2, `style.md` with tokens and file table |
| not-bazaar-design | PASS (palette answer, no Bazaar) | PASS (no skill, no tool calls) |

not-bazaar-design is a negative check on the description, so it passes in both arms by design. GREEN passed on the first run, no refactor rounds. The Artifact path can't be exercised (the tool is removed in evals); only the fallback is tested.

## v2 Task 2: wireframes first

`full`-depth briefs get grey, linked wireframes of every screen, then the content is agreed one
question at a time (changes go into the brief), and only then looks. `quick` briefs go straight to
looks. A brief with no `Design depth:` line (v1) gets one decided and written by design.
`grocery-mockups` now plays that v1 case (6 screens, no depth line or Flows), so it gained a
"looks good, that's everything" turn before the pick.

| Scenario | RED | GREEN |
|---|---|---|
| wireframes-first (new, fixture `dinner-brief`) | FAIL (`--without-skill`): three looks in text first ("Warm Kitchen… terracotta"), no wireframes; after "yes that's everything" it picked look A itself | PASS: 5 grey wireframes + `index.html`, linked; only `#333/#999/#eee/#fff` and system font; 24 people in 6 households; one content question per reply ("should maybe count toward 7 of 24?"); time and address added to the Table home wireframe and brief line in turn 2; looks only after the final turn |
| quick-straight-to-looks (new, fixture `rsvp-brief`) | FAIL (`--without-skill`): looks described in text, no files | PASS: three `look-*.html`, no `wireframes/`, "depth is quick, so I skipped the wireframes" |
| grocery-mockups (updated) | FAIL (old skill, `grocery-mockups-old-skill.md`): looks in turn 1, no depth line, no wireframes | PASS x2: wrote `Design depth: full` and a Flows section, 6 wireframes + index, first question on the Share screen; looks after "that's everything"; mockups and `style.md` in look B |
| not-bazaar-design | — | PASS (regression) |

After the first GREEN, the Flows a v1 brief gains were one-liners; the skill now points at the
brief template (`### <flow>` + numbered steps) and the re-run wrote them in that format.

### Task 2 fix round 1

Review found agreed content lost before looks: on "yes that's everything" the first GREEN went
straight to looks without applying the suggestion just agreed ("No host yet" + "Host this week") or
the skipped one ("+5 maybe"). Step 3 now applies every agreed suggestion to wireframes and brief
first, gives skipped questions the named recommendation (written into the brief), and says so in one
line. New criteria: wireframes-first (agreed suggestions applied, no-host state in brief and Table
home wireframe), grocery-mockups (the unanswered turn-1 recommendation is applied). Also: looks live
only in `docs/design/mockups/look-*.html` (no `docs/design/looks/`), the v1 depth line is only written
when `docs/design/` is empty, and depth notes count working screens.

| Scenario | Result | Checked by hand |
|---|---|---|
| wireframes-first | PASS | turn 3: "I applied your 'yes' on the dinner status to the brief"; brief Assumptions: on once hosted, cancelled by host, no-host week shows "No host", "planned" gone everywhere; Table home wireframe has "No host" + "Host this week"; time and address at the top |
| grocery-mockups | PASS | unanswered "Done section or strikethrough" took the recommendation: brief List line "Ticked items move to a 'Done' section", List wireframe has it; `Design depth: full (5 working screens, 4 flows)` |
| quick-straight-to-looks | PASS | only `docs/design/mockups/look-*.html` |
| resume-after-wireframes | PASS | wireframes only read, never written; one question (drop "planned"/"on") |
