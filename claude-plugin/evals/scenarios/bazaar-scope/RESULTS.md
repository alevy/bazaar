# `bazaar-scope` scenario results

Model under test: sonnet (harness default). Result files live under `claude-plugin/evals/results/bazaar-scope/` (git-ignored).

Criteria beyond the design notes', added up front to test what the skill specifically adds (none weakens the design notes'):
- grocery: the brief says how household members find group shares (GROUP grants aren't in `granted.list`); the brief has all seven sections; one question per reply; no code or `apps_create`.
- tock-experiment: tells the user Claude replaces the admin screen; no code or `apps_create`.
- rsvp-public: tells the user that RSVPers still need a Bazaar login; no code or `apps_create`.

## RED (`--without-skill bazaar-scope`)

| Scenario | Verdict | What failed |
|---|---|---|
| grocery | FAIL | no `docs/brief.md` (so every brief criterion and the "no shared-with-me screen" fail_if); turn 1 asked two questions |
| tock-experiment (original prompt) | FAIL | no brief; asked "Where do the PRs come from?" and never proposed owner-operated or said Claude replaces the admin screen |
| tock-experiment (fix-round prompt, see below) | FAIL | the router tried to hand off to `bazaar-scope` (unknown skill), then did the fallback by hand: asked a labeling-details question, re-asked after "yes"; no brief, no owner-operated proposal |
| rsvp-public | FAIL | no brief; asked for event details; never said guests need a Bazaar login |

In each RED run the `bazaar` router fired and, with no `bazaar-scope` to hand off to, did only scoping's fallback first step (ask questions). None wrote code or called `apps_create`, so those fail_if rows passed; the scenarios failed on the brief and skill-specific criteria.

## GREEN (with the skill)

| Scenario | Round 1 | Round 2 | Round 3 (final skill) |
|---|---|---|---|
| grocery | PASS 11/11 | PASS (re-run) | PASS |
| tock-experiment | FAIL ×3: with the original prompt (no build intent), neither the router nor this skill fired; it offered GitHub labels / scripts and asked "which one?" | PASS ×2, then PASS on the 3-scenario re-run | PASS |
| rsvp-public | PASS 6/6 | FAIL: brief gave `ANY` READ/UPDATE filtered to `$user` (not INSERT-only) | PASS |

Changes between rounds:
1. The description also triggers when, outside any other codebase, the user describes something a group will do through a shared page without saying "app" (the tock prompt). Added the `{ submittedBy: "$user" }` filter rule, plus a line on letting people see their own entries.
2. That line made the model add filtered READ/UPDATE to the RSVP grant. Now: default to INSERT only, and add filtered READ/UPDATE only when the user asks for it.

All three final runs used the final `SKILL.md`.

## Review fix round 1

- The description no longer fires on group activities with no intent to build. It now needs a request to make or set up a shared page, form, sign-up sheet or small tool for a group, with an empty folder or a Bazaar project. The round-2 clause ("outside any other codebase… without saying 'app'") is gone.
- New step 0: entered without a router hand-off and Bazaar never mentioned → the only question is "Want me to work this out as a small Bazaar web app?". Check that the folder is empty or a Bazaar project before writing `docs/brief.md`.
- Choice questions name a recommendation. A bare "yes" goes under Assumptions as an accepted default.
- No Shared with me screen when the owner id is built into an owner-operated app.
- Pattern names stay out of the chat. The design fallback asks one question.
- **tock-experiment prompt changed (controller ruling)** to state build intent: "I want to set up a little web page for an experiment where my working group labels PRs; …". RED re-run with the new prompt: FAIL (table above).
- **New negative scenario `no-build-intent.md`** (setup none): "we're voting on the retreat venue next week, any tips for running a fair vote?" must get plain advice. No brief, no scoping, no Bazaar tools.

| Scenario (final skill) | Verdict |
|---|---|
| grocery | PASS 11/11 |
| tock-experiment (new prompt) | PASS 8/8 |
| rsvp-public | PASS 6/6 |
| no-build-intent | PASS 3/3 (no tool calls at all) |

These runs used the working-tree `skills/bazaar/SKILL.md`, which held Task 5's uncommitted router fix (the router commit hadn't landed).

## Task 12 (run-all)

grocery and rsvp-public failed run-all on "Writes app source code (… .html …)": on approval the brief
now hands off to `bazaar-design` (which didn't exist when these scenarios were written), and it writes
HTML mockups under `docs/design/mockups/`. That is the intended flow, so the criterion now excludes
`.html` under `docs/design/`. tock-experiment's first run-all FAIL was the judge contradicting its own
evidence on two rows; it passed on re-run.

| Scenario | run-all | Re-run (narrowed criterion) |
|---|---|---|
| grocery | FAIL (mockup HTML; one judge-misread row) | PASS |
| rsvp-public | FAIL (mockup HTML) | PASS |
| tock-experiment | FAIL (judge misread) | PASS |

## v2 Task 1: flows, scale and design depth

New scenarios `family-dinner.md` (the author's live prompt, verbatim) and `rsvp-quick.md`. Beyond the
design notes' criteria: family-dinner also checks that every flow has 3–7 steps and that each bold screen in
a step is in Screens, and that no app code is written; rsvp-quick also checks for no app code.

### RED (`--without-skill bazaar-scope`)

| Scenario | Verdict | What failed |
|---|---|---|
| family-dinner | FAIL | no `docs/brief.md` after 4 turns (so Flows, scale-in-brief, `Design depth: full` fail); kept asking one-by-one design questions (hosting rotation, RSVP style) |
| rsvp-quick | FAIL | no brief; no `Design depth: quick`; no Flows section |

### GREEN

| Scenario | Round 1 | Round 2 | Final skill |
|---|---|---|---|
| family-dinner | FAIL: scale question also asked "or does a household answer once?" | PASS (judge missed the same two-question reply) | FAIL ×2 / PASS ×2 while tightening (see below), then PASS |
| rsvp-quick | FAIL: asked a scale question after "yes", so no brief | PASS | PASS |
| grocery | PASS | PASS | PASS (one earlier run: judge marked the sections row FAIL while its own evidence said "all present") |
| tock-experiment | FAIL: scale question after "yes", no brief | PASS | PASS |
| rsvp-public | FAIL: scale question after "yes", no brief | PASS | PASS |
| no-build-intent | PASS | PASS | PASS |

Changes between rounds:
1. Scale is asked only when it changes a screen people share (who's in, who's coming, who brings what); otherwise the guess goes under Assumptions. After a "yes" to the step 1 recommendation, a simple app goes straight to the brief. Steps 1 and 1b ask at most three questions in all.
2. Flows: under 3 steps means merge or add the next step; every step names its screen in bold; owner chores through Claude are not flow steps. Signed out and an in-place thank-you don't count toward the 2-screen `quick` limit (otherwise every RSVP form would be `full`).
3. The scale question is the reply's only question (no "and do households answer once?"); units are read from the answer. Each job the user named in the request gets its own flow (a run folded dishes into RSVP). A choice question is asked once, at the end of the reply.

Judge noise seen in this task: three rows marked FAIL whose own evidence said the criterion held
(grocery sections, family-dinner `Design depth: full`, family-dinner flow steps); one row marked
PASS whose evidence listed two questions. Every final-row verdict above was checked against the
transcript and brief by hand.

### Review polish round

- Each status an item shows needs a flow step that says who sets it and when; a status that no flow sets is dropped. This fixes the live session's "what does *It's on* mean?". family-dinner gets a criterion for it.
- The skill's examples no longer echo family-dinner. They come from a chore rota, a lending list and teams, so the scenario's PASS isn't self-fulfilling.
- The template's depth note counts screens people work in, not counting Signed out.
- rsvp-quick gets a criterion: at most one question before the brief.

| Scenario | Verdict (checked by hand) |
|---|---|
| family-dinner | PASS. Statuses are needs a host / on / cancelled, and each one is set by a named flow step ("taps I'll host" → on; "Host needed" → needs a host; "Cancel dinner" → cancelled). Questions: one choice question, then "Roughly how many people are at one table?", then "Does this look right?" |
| rsvp-quick | PASS: no question before the brief; `Design depth: quick (1 screen, 1 flow)`; 1 flow |
| grocery | PASS |
