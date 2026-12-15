# Family Grocery Lists: brief

Status: approved 2026-12-09
Patterns used: 1 Private, 2 Specific people, 4 Group, 5 Shared with me

## Purpose

A grocery list app for family and friends. Everyone keeps their own lists and can share a list with specific people or with their household, who can then view or edit it.

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Anyone invited (family, friends) | Make their own lists, add and tick off items, share lists, see lists shared with them | yes |

## Screens

- **Signed out**: what the app is, and a Log in button (a free Bazaar login is needed).
- **My lists**: all my lists, a New list button, and a list opens to its items.
- **List**: items with a tick box; add, edit and remove items; a Share button.
- **Share**: pick a person (view or edit) or my household (view or edit); shows who has access today in plain words ("Sam can edit Groceries") with a Remove button.
- **Household**: my household members, add or remove a person, and the lists shared with the household.
- **Shared with me**: lists other people shared with me or my household, showing who from and whether I can view or edit. A Leave button hides one.

## Data

| Collection | Fields | Whose database (owner) | Who else can reach it |
|---|---|---|---|
| `lists` | `id`, `name`, `createdAt` | each user's own | nobody until shared; then only the shared list |
| `items` | `id`, `listId`, `text`, `done`, `createdAt` | each user's own | nobody until shared; then only items with the shared `listId` |
| `memberships` | `id`, `ownerId`, `householdName` | each user's own | each household member gets READ on their own pointer doc (so they can find the household's lists) |

## Sharing actions → mechanism

| User action | Pattern | Mechanism | Undo |
|---|---|---|---|
| Share a list with a person (view or edit) | 2 Specific people | `permissions.create`, `GranteeType.USER`, `filter: { id }` on `lists` and `filter: { listId }` on `items`; view = READ, edit = READ + UPDATE + INSERT + DELETE (items) | `permissions.delete` for both grants; stored ids kept in the app |
| Create my household and add or remove people | 4 Group | `permissions.groups.create` (needs at least one member), `groups.addMember`, `groups.removeMember` | `removeMember`; the last member can't be removed, so delete the group instead |
| Share a list with my household (view or edit) | 4 Group | `GranteeType.GROUP` grants on `lists` and `items` with the same filters as above | `permissions.delete` on both grants |
| Household members find the shared lists | 4 Group + 5 | Group grants don't appear in `granted.list`, so each member gets a USER READ grant on a small `memberships` doc holding my owner id; it is deleted when they are removed | delete the pointer grant and doc with `removeMember` |
| See lists shared with me | 5 Shared with me | `permissions.granted.list` (+ `granted.subscribe`), then `createContext({ ownerId })`; read and write items through that context | `granted.delete` (leave; hides my copy only) |

## Owner tasks handled in Claude

None.

## Out of scope

- Invite links (people are added by finding them in Bazaar; can be added later).
- Public or no-login access: everyone needs a free Bazaar login.
- Emails, reminders, push notifications, prices, stores, or barcode scanning.
- Using it as a native phone app (it's a website).

## Assumptions

- Each person can have one household (their own group); a person can be in several households.
- Sharing offers view or edit; the sharer picks. Default is edit for the household, view for a person. Recommended and accepted.
- Shared lists are never public: nothing is granted to everyone.
- Items have text and a done tick only; no quantities or categories in v1.
- App name "Family Grocery Lists" is a placeholder.
