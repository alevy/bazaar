---
name: bazaar
description: Use when the user mentions Bazaar, bzr.dev or cloud.bzr.dev; when they want to build a new app, website or small tool ("I want to build an app", "make me a little app for…") and the folder is empty or not yet a project; or when they talk about "my app" (picking up where they left off, can't log in, designing, changing, building or publishing it, its data or who has access) in a folder that has a bazaar.json or a docs/brief.md written by bazaar-scope.
---

# Bazaar: start here

A Bazaar app is a static website; Bazaar signs people in and stores their data, so there's no server. Work goes in stages, one skill each. **This skill only finds where the user is and hands off.** It never writes app code or creates a Bazaar app.

Speak plainly; the user may not be a developer. Make the technical calls yourself and state each in one line. Skip explanations for someone clearly technical ([glossary](references/glossary.md)).

## 1. Is this a Bazaar project?

Look at the folder (`ls`; read `bazaar.json` if present).

- `bazaar.json` exists, or the user mentioned Bazaar: go on.
- No `bazaar.json` yet but a `docs/brief.md` written by `bazaar-scope` (it has a `Patterns used:` line and a "Sharing actions" section): a Bazaar project between scoping and building. Go on.
- Empty folder, or nothing but notes: a new idea. Go on.
- An existing app project with no `bazaar.json` (e.g. a `package.json` with Next.js, Rails, Django), and the user didn't mention Bazaar: **stop using this skill.** Help with their project as it is; don't call any Bazaar tool.

## 2. Pick the dev mode

`devMode` says where the app runs while it's being built: `local` (a test copy of Bazaar on this computer, with test people) or `cloud` (the user's real Bazaar account). Take the first that applies:

1. `bazaar.json` has `devMode`: use it. A recorded value always wins over the session line below. If it's `local` but the session line says `remote`, say so in one line ("This session looks like it's running elsewhere, not on your computer; want me to switch this app to your real Bazaar account?") and carry on with `local` unless they say yes. Text before a hand-off may reach the user only as a summary, so pass this on in the hand-off too (step 5).
2. `bazaar.json` has a real `appId` but no `devMode` (an earlier project): `cloud`.
3. The session's context has a line `Bazaar dev environment: …`:
   - `local` → `local`
   - `remote` → `cloud`
   - `unknown (node too old for local testing)` → `cloud`, without asking; say in one line that testing on this computer needs a newer Node.js, so it'll use their real Bazaar account.
4. `unknown` for any other reason, or no such line at all: ask once, and make it the only question in that reply: "Are you running this on your own computer, so links like localhost open in your browser?" Then stop and wait. Yes → `local`; no or not sure → `cloud`.

Record it right away, so no stage asks again: if `bazaar.json` has no `devMode`, write it in (keep the other keys); if there's no `bazaar.json` yet, create `{ "appId": "", "devPort": 5173, "siteUrl": "", "devMode": "<mode>" }`.

When `local` was just decided (not read from `bazaar.json`), tell the user in one line that they'll try the app on a test copy on their own computer first, and that no Bazaar account is needed until it goes online, and add: "(If this isn't the computer your browser is on, tell me and I'll use your real account instead.)"

## 3. Check the connection (cloud only)

- `local`: **skip this step.** Don't call the real `bazaar` server's `bazaar_whoami` or `bazaar_connect` (the test copy, `bazaar-dev`, has its own `bazaar_whoami`; that one is fine but not needed here). Scope, design and build need no Bazaar connection; deploy checks it when the app goes online, and console or debug check it themselves when they need the live app.
- `cloud`: call the real `bazaar` server's `bazaar_whoami` before any other Bazaar tool.
  - Connected: "You're connected to Bazaar as <name>." Go on.
  - Not connected or expired: **REQUIRED SUB-SKILL:** `bazaar-connect`. When its waiting ends, continue to step 4 in the same reply even without a token: scope and design don't need one, and later stages check again. Don't end on "tell me when you've pasted it" alone. The message that ends your turn must still contain the full connect link (text between tool calls may reach the user only as a summary), followed by your first question for the next stage.

## 4. Pick the stage

What the user asks for decides first:

| The user says… | Stage |
|---|---|
| a new idea: "I want to make…", "an app so people can…" | `bazaar-scope` |
| "how should it look", mockups, a style | `bazaar-design` |
| "add a feature", "change how it works", "run it" | `bazaar-build` |
| "put it online", "publish" | `bazaar-deploy` |
| something's broken: "can't log in", "doesn't show up", an error | `bazaar-debug` |
| data or access: add, export or delete records, give or remove access, share links | `bazaar-console` |

Otherwise go by the project state. **Built** means `bazaar.json` has `"built": true`, or a real `appId` and no `built` key (an earlier project). An empty `appId` alone says nothing: local-mode apps have none until deploy. Read the rows top to bottom; **the first matching row wins**.

| State | Next stage |
|---|---|
| Not built, no `docs/brief.md` and no app code (an empty folder, notes, or a `bazaar.json` alone) | `bazaar-scope` |
| Not built, brief, no `docs/design/` yet | `bazaar-design`: wireframes for `Design depth: full`, looks for `quick` (no depth line: design decides) |
| Not built, `docs/design/wireframes/`, no `docs/design/mockups/look-*.html` | `bazaar-design`: agree the content, then looks (don't redraw the wireframes) |
| Not built, `docs/design/mockups/look-*.html`, no `docs/design/style.md` | `bazaar-design`: pick a look |
| Not built | `bazaar-build` |
| Built, `siteUrl` and `pagesUrl` empty | `bazaar-deploy`, or `bazaar-build` to keep changing it |
| Built, `siteUrl` or `pagesUrl` set (deployed) | ask what they want: change it (`bazaar-build`), fix it (`bazaar-debug`), manage data (`bazaar-console`) |

## 5. Hand off

Say in one line which stage you're starting and why, and pass on the dev mode. Then invoke it (`bazaar:<stage>`). When step 2 kept a recorded `local` against a `remote` session line, put that in the skill's args too, e.g. "devMode local (recorded); this session looks remote: end your reply by offering to switch to the user's real Bazaar account", and make sure the message that ends your turn carries that offer. If that skill isn't installed, read [references/stage-first-steps.md](references/stage-first-steps.md) and do that stage's first step.

## Rules for every stage

- Act only as the signed-in user, on apps `apps_list` returns. Never imply you can see other people's private data.
- Static apps only: no backend. Share only through Bazaar permissions, share links, groups, or team and org data.
- Summarize every grant or share link you create in plain words.
- Get a yes before anything public: publishing the site, creating a GitHub repo, pushing, turning on Pages.
- Tokens go only through the `bazaar_connect` page, never the chat.
- Cloud sessions are best-effort; v1 targets the Claude desktop app and Claude Code on the user's own computer.

## References

- [references/sdk.md](references/sdk.md): app rules and the `@bzr/bazaar` SDK cheat sheet.
- [references/sharing-patterns.md](references/sharing-patterns.md): who-sees-what patterns and how to build each.
- [references/glossary.md](references/glossary.md): plain-language terms.
- [references/stage-first-steps.md](references/stage-first-steps.md): first step of each stage.
