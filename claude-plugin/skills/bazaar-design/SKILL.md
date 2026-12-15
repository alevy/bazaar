---
name: bazaar-design
description: Use when a Bazaar project has an approved docs/brief.md and needs wireframes or a look before building, when the bazaar skill or bazaar-scope hands off to design, or when the user wants to see or change what's on a Bazaar app's screens or how they look. Not for design requests in projects that have no Bazaar brief.
---

# Designing a Bazaar app

## Overview

Turn `docs/brief.md` into agreed screens, then mockups of every screen and a saved style guide. **What's on each screen comes before how it looks.** Product questions (how many people, what a status means, which facts each item needs, how long lists fit) must come up while the screens are plain grey boxes, not while the user is reacting to colours.

**No app code in this stage**: no `src/`, no `npm install`, no `apps_create`. Build reads what you save here.

Talk in plain language, make the technical calls yourself and say each in one line. **One question per reply**, and when you offer choices, name the one you'd pick and why in a few words.

**A hand-off note from the `bazaar` skill** (in this skill's args) that asks you to end with an offer, such as switching to the user's real Bazaar account because this session looks remote: end the reply that finishes your turn with that offer, in one line, even when you also asked a question.

## 0. Before you start

- Read `docs/brief.md`. No brief (or not a Bazaar project)? Say so in one line and stop; scoping comes first (`bazaar:bazaar-scope`). Status still draft? Ask whether it's approved before designing.
- List the **Screens** and **Flows** sections. Every screen gets a wireframe (full depth) and a mockup. If the brief has a share action or a "Shared with me" screen, these include a **share dialog** (who it's shared with, view or edit, remove) and the **shared-with-me screen** (who shared it, what you can do, a Leave button).
- **Design depth.** Read the `Design depth:` line. No such line (a brief from before it existed) and nothing in `docs/design/` yet? Decide it now: **`quick`** when people work in at most 2 screens (don't count Signed out, or a thank-you shown in place on a form) and there is 1 main flow; otherwise **`full`**. Write the line under `Patterns used:` (e.g. `Design depth: full (4 working screens, 4 flows)`) and say it in one line. The user can override either way ("skip the wireframes", "show me the screens first"); update the line with their reason. Once wireframes or looks exist, the depth is moot: don't add the line, carry on from the table below.
- **No Flows section** (older brief) and depth `full`? Add a `## Flows` section to the brief first, as in [the brief template](../bazaar-scope/brief-template.md): a `### <flow name>` heading per main flow, then 3–7 numbered steps, each naming the person by role and the screen in bold. You'll confirm them with the wireframes.

Then pick up where design stands:

| What's in `docs/design/` | Do |
|---|---|
| nothing, depth `full` | step 2 (wireframes) |
| nothing, depth `quick` | step 4 (looks) |
| `wireframes/`, no `look-*.html` | step 3: content isn't agreed yet. Give the wireframe paths again and ask the next open content question. **Don't redraw the wireframes.** |
| `look-*.html`, no `style.md` | the looks were offered and not picked: give their paths again, recommend one, ask which one (step 4's question). Don't make new looks. |
| `style.md` | the user wants a change, not a new start: show the current design, ask what to change, edit the mockups (and wireframes if the content changes) and `style.md`. |

## 1. Choose where designs live

- **The `Artifact` tool is available** (check, don't guess: it is either in your tool list, or listed as a deferred tool that you load with `ToolSearch` (`select:Artifact`) before calling it): call `Artifact` with `action: "quickstart"`, `intent: "design"` and follow what it returns to publish wireframes and looks on the Design canvas, then give the user the link. Designs are private by default; don't share them further.
- **No `Artifact` tool, listed or deferred** (cloud sessions, evals, older setups): write self-contained HTML files (below) and open them for the user: run `xdg-open <file>` (Linux) or `open <file>` (macOS) via Bash when Bash is available, and also tell the user the path in plain words ("open `docs/design/wireframes/index.html` in your browser").

**Either way, the repo copy is what build reads.** Even on the Artifact path, save wireframes in `docs/design/wireframes/`, mockups in `docs/design/mockups/`, and write `docs/design/style.md`. Never leave the design only in an Artifact.

## 2. Wireframes (`full` depth only)

Before drawing, walk each flow in the brief step by step and list, per screen, what has to be on it: every step's action needs a visible button or link on its screen that leads to the next step's screen, and each item shows the brief's key facts ("Every item shows: …").

Write `docs/design/wireframes/<NN>-<screen-name>.html`, one per screen in the brief (`01-signed-out.html`, `02-my-tables.html`, …), plus `index.html` listing the screens and each flow as a chain of links (`My tables → Table home → Dinner`).

Wireframe rules:
- **Grey boxes, no look.** Black, white and greys only (`#fff`, `#eee`, `#999`, `#333`…: equal red, green and blue), the system font stack, plain borders. No colour, no web fonts, no images, no icons beyond plain text, no external scripts or stylesheets. The same inline `<style>` in every file.
- **Real labels and real-looking sample content**, in the brief's words: actual button text, section titles, sample names and items. Show the brief's **scale**: if a dinner has 10–30 people in 5 or 6 households, show that many, not three.
- **Linked**: plain `<a href>` from each button or link to the screen it opens, and a link back to `index.html`, so the user can click through every flow.
- Same sample-data rules as mockups (step 5): made-up names, never real people's data.

Then, in one reply: give the path (or link), say in a line which flows to click through, and ask the **first content question** (step 3). Don't mention colours or looks yet.

## 3. Agree the content, screen by screen

Go through the screens in flow order, starting with the busiest. For each, ask **one question** about what's on it or missing, naming your suggestion. Ask about what the wireframe exposed, for example:
- **A status or label:** what does "on", "planned" or "open" mean, who sets it, and in which flow step? Drop a status no flow step sets.
- **Scale:** at the brief's numbers, does the list still fit? Counts, grouping by household, or a separate screen?
- **Missing key facts:** time, place, who's responsible, how to get there.
- **A section no flow uses** (a history, a feed): keep it or drop it?
- **Long content** (comments, members): scroll in place, a count with "see all", or its own screen?

Skip screens with nothing open. Each change goes into the wireframes and, **in the same turn, into the brief**: Screens, Flows, "Every item shows" and Data when a field is added. Say in one line what changed in the brief.

When the user says it's all fine ("that's everything", "yes", "looks good") or nothing is left open, the content is agreed. In that same reply, **before any look**:
1. Apply every suggestion they agreed to, including the one in the question they just said yes to, to both the wireframes and the brief.
2. A question they skipped or didn't answer takes the recommendation you named: put it in the wireframes and write it into the brief (under Assumptions if it fits nowhere else).
3. Say in one line what you applied and what you assumed.

Then go straight on to step 4. Don't ask "are you sure?".

## 4. Offer two or three looks

Make the **busiest screen** (usually the main list or home screen) in two or three clearly different looks, not recolors: vary layout density, shape (rounded vs. flat), type (friendly sans vs. serif) and palette (warm, cool, dark). Name them ("Fresh Market", "Quiet Paper", "Night Shift"). With wireframes, the looks use the agreed content as it is.

Files: `docs/design/mockups/look-a-<name>.html`, `look-b-<name>.html`, optionally `look-c-<name>.html`.

Then, in one reply: describe each look in a line, give the paths (or Artifact link), recommend one, and ask the single question: which one do you want? Stop and wait.

## 5. Mock up every screen in the chosen look

The user's pick ("the second one", "B", "the dark one") means that look. If it's ambiguous, ask once. Don't ask "are you sure?".

For each screen in the brief write `docs/design/mockups/<NN>-<screen-name>.html` (`01-signed-out.html`, `02-my-lists.html`, ... `05-share-dialog.html`, `06-shared-with-me.html`). With wireframes, use the same names and content. The share dialog may be its own file showing the dialog open over its page. Include empty or error states only where the brief says something about them.

Mockup rules:
- **Self-contained HTML**: one file, inline `<style>`, no build step, no external scripts, fonts or images (system font stacks, emoji or inline SVG for icons). Same CSS variables in every file; link screens to each other with plain `<a href>` so the user can click through.
- **Fake data that fits the brief** (grocery items, list names, sample amounts). People are generic first names ("Sam", "Alex"). **Never a real person's name, email or data**, and never the signed-in user's own details or anything read from Bazaar.
- Show what the brief's screens actually do, using the brief's words for buttons and sections. Mobile-friendly layout (works at phone width).
- Sharing screens say in plain words what a person can do ("Sam can edit Groceries"), not "UPDATE grant".

## 6. Save `docs/design/style.md`

Write it so build can reproduce the look without seeing the mockups:

```markdown
# Style guide: <app name>

Chosen look: <name> (`docs/design/mockups/look-b-<name>.html`)
Status: chosen <date>

## Palette (CSS variables)
--color-bg: #...; --color-surface: ...; --color-text: ...; --color-muted: ...;
--color-primary: ...; --color-primary-text: ...; --color-danger: ...; --color-border: ...

## Type
Font stack, sizes for body / headings / small, weights.

## Spacing and shape
Base unit, page padding, card padding, radius, shadow or border.

## Components
Buttons, list rows, tick boxes, inputs, dialogs (share dialog), badges ("can edit"), empty states.

## Screens and mockup files
| Screen | File |
```

List only the chosen look's files in the last table, and note the other looks as "not chosen" (kept for reference). Wireframes stay in `docs/design/wireframes/` as the record of the agreed content.

## 7. Hand off

Say what you saved (the paths), ask one question: "Want any changes before I start building?". On changes, update the mockups and `style.md` (and the brief, if the content changes), then ask again. On a yes, say build is next and use `bazaar-build` (`bazaar:bazaar-build`) if it's available. Don't start building yourself.

## Common mistakes

| Mistake | Instead |
|---|---|
| Showing looks first on a `full` brief | Grey wireframes, agree the content, then looks |
| Colour, web fonts or "just a little styling" in wireframes | Greys and the system font only |
| Three sample people when the brief says 10–30 | Show the brief's scale |
| A status or section no flow step sets or uses | Ask what it means, or drop it |
| Content change in the wireframes only | Update the brief in the same turn |
| Several content questions in one reply | One question, screen by screen |
| Asking more after "that's everything" | Content agreed: offer looks |
| Offering looks with agreed or skipped suggestions not yet applied | Apply them (skipped ones take your recommendation) to wireframes and brief first |
| Redrawing existing wireframes on resume | Ask the next content question |
| Asking about palette, fonts and layout one by one | Show real looks; one question: which one |
| Offering looks without a recommendation | Name your pick and why |
| Three recolors of the same layout | Different density, shape, type and palette |
| Skipping the share dialog or shared-with-me screen | Always mock them when the brief has them |
| Design only in an Artifact | Always save `docs/design/` in the repo too |
| Real names or data in designs | Generic first names and made-up items |
| Starting to build after the pick | Save `style.md`, ask for changes, hand off |
