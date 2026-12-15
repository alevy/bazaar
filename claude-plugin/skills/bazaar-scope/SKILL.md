---
name: bazaar-scope
description: Use when a new Bazaar app idea needs working out before design or code (the bazaar skill hands off to scoping, or a Bazaar project has no docs/brief.md yet); when the user asks to make or set up a shared page, form, sign-up sheet or small tool for a group and the folder is empty or a Bazaar project; or when the user wants to rethink who uses an existing Bazaar app, what it shares, or who sees whose data (not a one-off access change).
---

# Scoping a Bazaar app

## Overview

Turn the idea into `docs/brief.md`: what the app is for, who uses it and how many, its screens and main flows, whose data is whose, and **every sharing action with its exact mechanism**. Design and build follow the brief, so anything left vague here gets built as a single-user app by mistake.

**No code and no `apps_create` in this stage.** Talk in plain language; make the technical calls yourself and state each in one line. Pattern names ("owner-operated", "pattern 4") go in the brief's "Patterns used" line, not the chat: in the chat, describe what people can do and see.

**A hand-off note from the `bazaar` skill** (in this skill's args) that asks you to end with an offer, such as switching to the user's real Bazaar account because this session looks remote: end the reply that finishes your turn with that offer, in one line, even when you also asked a question.

## 0. Before you start

- **Entered without a hand-off from the `bazaar` skill, and the user never mentioned Bazaar?** Your first and only question is "Want me to work this out as a small Bazaar web app?". On a no, drop this skill and just help.
- **Check the folder** (`ls`) before writing anything: it must be empty or a Bazaar project (`bazaar.json` or an existing `docs/brief.md`). If it's some other project, ask before adding `docs/brief.md` to it.

## 1. Brainstorm: one question per reply

Ask only what changes the data or sharing design, **one question per reply**, three at most. Skip anything the request already answers. The three things to know:

1. **Purpose**: what it's for (often already in the request).
2. **Who uses it**: just you, a set group, anyone with the link, a team.
3. **Whose data is whose**: does each person keep their own things, does one person run it all, or does a group own it together? And what gets shared, with whom, view or edit?

**Default to a multi-user app.** Bazaar apps are for several people, each with their own private data. Assume that unless the user says only they will use it, or one person runs everything.

Don't ask about names, fields, colours or wording: pick sensible defaults and list them under Assumptions in the brief. Don't ask "view or edit?" when offering both is cheap: offer both. Ask the question once, at the end of the reply (not a bold heading plus a rephrased repeat). Prefer a question with choices, and **always name the one you recommend** ("Does each person keep their own lists, or is it one list the whole family shares? I'd suggest the first."). A bare "yes" accepts your recommendation: record it under Assumptions as your default ("Assumed: …, recommended and accepted"), never as "as you asked".

As soon as purpose, users and whose-data are clear, **stop asking about them** and go to step 1b, even after one reply, or none if the request already said it all. A plain "yes" to a proposal is a yes to that proposal.

## 1b. Scale, key facts and main flows

Data and sharing don't tell design what goes on each screen. Before writing the brief, still **one question per reply**:

1. **Scale.** Ask "Roughly how many people take part in one <rota / club / event>?" (naming your guess) only when the answer changes a screen people share: a list of who's in, who's signed up, who has what. 5 people fit as names in a row; 30 need counts, groups or a scrolling list. When only the owner sees the totals (a form, a sign-up the owner reads through Claude) or each person sees only their own things, don't ask: write your guess under Assumptions. The scale question is the whole reply's only question: **don't tack on** "and does each person sign up, or each team?" (nor a "tell me if…" invitation). **Listen for units** in the answer instead: "4 flats" or "6 teams" means people act per unit, so the data and flows say so (a unit answers once, any of its members can change it).
2. **Key facts.** Which details must every item show to be usable (for an event: date, time, place, who runs it; for a lent item: who has it and since when)? Don't ask a separate question: propose them in the scale question's reply or the brief ("Each chore will show who's on it this week and when it's due"), and list them under Screens.
3. **Main flows.** A flow is a short story: who does what, in what order, and what others then see ("a flatmate swaps their chore", "a neighbour borrows the drill", "the lender marks it returned", "someone asks the group something"). Find the 1–5 that make up the app; **each job the user named in the request** ("who has it, when it's due back, who wants it next") gets a flow of its own, not a side note in another flow. Ask about one only when its order or its person is genuinely unclear (one per reply, with your recommendation); otherwise write it into the brief and let the user check it there. Free-form talk ("can someone cover me Tuesday?") is a flow too: a group that organises something together needs somewhere to chat about it, so propose comments on each item unless the user says no.
4. **Every status has a flow.** If an item shows a status (open / closed, lent / returned, on / cancelled), a flow step says who changes it and when; a status no flow sets is a puzzle on screen ("what does *active* mean?"), so drop it or add the step.

Skip what the request or earlier answers already settle. A simple app (one form, one list) needs no question here at all: after a "yes" to your step 1 recommendation, write the brief in that same reply. Steps 1 and 1b together ask **at most three questions**; default the rest under Assumptions.

**Design depth.** At most 2 screens and 1 main flow → `quick` (design goes straight to looks). Count the screens people work in: not Signed out (every app has it), and not a thank-you that is only a message on the form. Anything bigger → `full` (wireframes first). If the user asks for it ("just show me a look", "I want to see the screens first"), use what they asked and say so under Assumptions.

## 2. Map every user action to a pattern

Read [../bazaar/references/sharing-patterns.md](../bazaar/references/sharing-patterns.md), then list each thing a user does and give it a pattern and mechanism:

| The user says… | Pattern | Mechanism |
|---|---|---|
| "my own…", "each person has their own…" | 1 Private | each user's own `bzr.collection(...)`; no grant |
| "share it with Sam", "with specific people" | 2 Specific people | `permissions.create`, `GranteeType.USER`, `filter: { id }`, one grant per related collection; revoke with `permissions.delete` |
| "send an invite", "they don't have an account handle" | 3 Link | `permissions.links.create` per collection, small limit; `links.delete` to turn off |
| "my household", "the club", "my working group" | 4 Group | `permissions.groups.create` + `GranteeType.GROUP` grant with a filter |
| a team or company owns the data | 4 Team/org | `createContext({ ownerId: orgId })`, `ORG`/`TEAM` grants |
| (anyone can receive shares) | 5 Shared with me | `permissions.granted.list` (+ `granted.subscribe`), then `createContext({ ownerId })` to read the owner's data |
| "anyone can sign up / RSVP / submit" | 6 Anyone can submit | `GranteeType.ANY` with **INSERT only** on the owner's collection; owner id in the page URL or config |
| "everyone can read it" (public page) | 6 Public read | `GranteeType.ANY` READ on that collection only, never one holding private data |
| one person runs it, others view or act | 7 Owner-operated | owner's collection + grants; owner's chores go to Claude |

Rules the brief must get right:

- **If anyone can receive a share, the brief has a "Shared with me" screen** (pattern 5). Without it, sharing looks like it does nothing. Exception: an owner-operated app where the owner id is built into the app config needs no Shared with me screen; people land straight on the owner's data.
- **Group and `ANY` grants don't show up in `granted.list`.** For group shares, say how members find them: a small pointer doc shared with each member as a USER grant (READ, holding the owner id, removed with the member), or the owner id in the invite link.
- **Private by default.** Never one shared collection with an `ANY` grant "so everyone can use it". `ANY` is for public submit/read only, and only when the user asked for public access.
- **`ANY` means anyone signed in to the app**, not anonymous: visitors still need a free Bazaar login. Say so whenever "anyone" or "public" comes up.
- **Submit-only means INSERT without READ**, so submitters can't see each other's entries; add a filter such as `{ submittedBy: "$user" }` so nobody can forge the author. Default to INSERT only (a form, a thank-you, done). Only when the user asks for people to see or change their own entries, add READ/UPDATE with that same filter, never an unfiltered READ.
- A share link is a password-like secret: anyone holding it gets access, up to its limit.
- Static site only: if the idea needs a server, cron job, emails or payments, say Bazaar can't do that part and put it under Out of scope.

## 3. Owner-operated: only when one person runs it

Propose pattern 7 only when **one owner runs the data** and everyone else only views, submits or acts on what the owner set up (an organizer, a club admin, "only I set up X, they just Y"). Not when each user has their own data.

Then:
- The owner's data lives in the owner's own collections; other people get grants on them (a group or per-person USER grants for a known set of people, `ANY` INSERT for the public).
- **Say plainly that Claude replaces the admin screen**: "You won't need an admin page: when you want to set up an experiment or see the results, just ask me, and I'll do it with the Bazaar console tools as you."
- The owner's chores ("create experiment", "add PRs", "export RSVPs") go under **Owner tasks handled in Claude**, **not** under Screens.

## 4. Write the brief and get an OK

When steps 1 and 1b are done, in the same reply:

1. Write `docs/brief.md` from [brief-template.md](brief-template.md), Status: draft, with the `Design depth:` line. Keep every section: Purpose; Who uses it (with scale); Screens; Flows; Data (collections and the owner of each); Sharing actions → mechanism; Owner tasks handled in Claude (write "None" if empty); Out of scope; Assumptions.
   - **Flows:** each flow is 3–7 numbered steps (fewer than 3 means it's part of another flow; merge it). **Every step** names the person by role and the **screen** it happens on, in bold, and every such screen is in Screens; add it there or fix the step. Each status the items show is set by a named step. Owner chores done through Claude are not flow steps; they go under Owner tasks.
2. In the chat, summarize it in plain words in a few short lines: what it does, who can see what, the main flows (one line each), each way of sharing and what the other person gets, what the owner asks Claude to do, and what's left out.
3. Ask one question: "Does this look right?"

On a yes: set Status to approved with today's date and say design is next, then use `bazaar-design` (`bazaar:bazaar-design`); if it isn't available, read the brief, propose two or three looks for the key screens and ask one question: which one? On changes: update the brief and ask again. Don't move to design without the OK.

## Common mistakes

| Mistake | Fix |
|---|---|
| Several questions in one reply, or a long questionnaire | one question per reply; default the rest under Assumptions |
| Single-user design for a multi-user idea ("one list everyone edits") | each user's own data + explicit sharing actions |
| A "share" button with no mechanism named | every sharing row names `permissions.create` / links / groups and how to undo it |
| Group shares that members can't find | pointer doc or owner id in the invite (group grants aren't in `granted.list`) |
| An admin screen for an owner who edits once a week | Owner tasks handled in Claude |
| "Anyone, no login" promised | `ANY` = signed-in users; say a Bazaar login is needed |
| Writing code or creating the Bazaar app now | that's `bazaar-build`, after design |
| Brief with screens but no idea how many people or what each item must show | ask scale; propose key facts (time, address, host) |
| "How many people? And does each team sign up once?" | two questions; ask the number only and read units from the answer |
| Flows left for design to discover | Flows section: 3–7 steps each, every screen in Screens |
| A flow step on a screen that isn't listed | add the screen to Screens, or change the step |
| A 2-step flow ("write a comment; others see it") | add the next step (they reply, the writer sees it), or merge it into another flow |
| A job from the request folded into another flow ("optionally a due date" inside Borrow) | its own flow |
| A status shown on items that no flow changes | a flow step names who sets each status and when, or drop the status |
