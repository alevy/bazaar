# <App name>: brief

Status: draft | approved <date>
Patterns used: <numbers and names from sharing-patterns.md, e.g. "1 Private, 2 Specific people, 4 Group, 5 Shared with me">
Design depth: <quick | full> (<why, counting screens people work in, not Signed out: e.g. "2 screens, 1 flow" or "5 screens, 4 flows"; or "user asked for …">)

## Purpose

<One or two sentences in the user's words: what the app is for and the problem it solves.>

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| <e.g. Anyone who signs up> | <make their own lists, share them> | yes |
| <e.g. Aaron (owner)> | <nothing in the app; asks Claude> | yes |

Scale: <how many take part in one item, in the user's words, e.g. "5 or 6 families, 10-30 people including kids". Write "one person" for a single-user app.>

## Screens

One line each. Only screens people actually use; owner chores go in "Owner tasks handled in Claude".

- **Signed out**: what the app is, and a Log in button.
- **<Screen>**: <what's on it and what you can do there>.
- **Shared with me**: <if anyone can receive shares; otherwise delete this line>.

Every item shows: <the key facts each item needs to be usable, e.g. "date, time, address, host">.

## Flows

The main things people do, as short stories: who does what, in what order, and what others then see. Each flow is 3–7 numbered steps naming the person (by role) and the screen. Every screen named here is in Screens.

### <Flow name, e.g. A host claims a week>

1. <Role> opens **<Screen>** and <does what>.
2. <Role> <does what> on **<Screen>**.
3. <Who else> sees <what changed> on **<Screen>**.

## Data

| Collection | Fields | Whose database (owner) | Who else can reach it |
|---|---|---|---|
| `<name>` | `id`, `<field>`, ... | <each user's own / the owner's / the app's / a team's> | <nobody until shared / group members / anyone signed in: INSERT only> |

## Sharing actions → mechanism

Every action that lets someone see or change data that isn't theirs. Each row names the pattern and the exact mechanism, so the build implements each one. Say what the person on the other end sees and how access is taken away.

| User action | Pattern | Mechanism | Undo |
|---|---|---|---|
| <Share a list with a person (view or edit)> | 2 Specific people | `permissions.create`, `GranteeType.USER`, `filter: { id }` on `lists` and `filter: { listId }` on `items` | `permissions.delete` |
| <See things shared with me> | 5 Shared with me | `permissions.granted.list` (+ `granted.subscribe`), then `createContext({ ownerId })` | `granted.delete` (leave) |

If nothing is shared, write "None: everyone's data stays private" and keep the table out.

## Owner tasks handled in Claude

Jobs the owner does by asking Claude, which uses the Bazaar console tools as the signed-in owner. No admin screen is built for them.

- <e.g. "Add Friday's session", "export the RSVPs to a spreadsheet", "remove Sam's access">

## Out of scope

- <Things explicitly not in v1: e.g. payments, email reminders, anonymous (no-login) access, a custom server.>

## Assumptions

- <Calls made without asking, so the user can correct them: e.g. "Shared lists can be viewed or edited; the sharer picks.">
