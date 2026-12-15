# Sharing patterns

Seven patterns cover almost every "people should be able to share X" request. `bazaar-scope` picks them and names each user action and its mechanism in the brief; `bazaar-build` implements exactly those. Most apps combine several: see "Combining patterns" at the end. SDK details are in `sdk.md`.

Ground rules for all patterns:
- Everything runs as the signed-in user. Nobody (including Claude) can see another user's private data.
- Data is private until shared; the owner's own collections need no grant.
- Every grant or link the app creates is summarized to the user in plain language, in the UI ("Sam can view this list") and, when Claude creates one with a tool, in the chat.
- To test sharing you need two real Bazaar accounts (call them A and B), each signed in to the app in a separate browser profile or private window. Never test sharing with one account.

Examples assume `import { GranteeType, PermissionType } from "@bzr/bazaar"`.

---

## 1. Private per-user data

**When:** each person's own notes, tasks, settings; nothing is shared.

```ts
const notes = bzr.collection<Note>("notes");
await notes.insertOne({ text: "Buy stamps", createdAt: "$now" });
const mine = await notes.getAll({}, { orderBy: { createdAt: OrderByType.DESC } });
```

```
[ My notes ]            [+ New]
  Buy stamps
  Call dentist
```

**Mistakes:** adding an `ANY` grant "so it works for everyone" (it exposes data); building an admin page to read everyone's notes (impossible by design); storing user-specific data in the app context.

**Test:** A adds a note. B signs in: sees an empty list, never A's note.

---

## 2. Share a thing with specific people (view or edit)

**When:** "share this list with Sam", with read-only or edit access, revocable.

```ts
const { id } = await bzr.permissions.create(
  { collectionName: "lists", granteeType: GranteeType.USER, granteeId: samId,
    types: [PermissionType.READ], filter: { id: listId } },
  { createNotification: true, sendMessage: SendNotification.INVITE_ONLY },
);
// each related collection needs its own grant, same scope:
await bzr.permissions.create({ collectionName: "items", granteeType: GranteeType.USER,
  granteeId: samId, types: [PermissionType.READ], filter: { listId } });
// revoke: await bzr.permissions.delete(id)
```

```
Share "Groceries"
  Sam Lee   [can view v]   [Remove]
  [Add person...]  [can view v] [Share]
```

**Mistakes:**
- Omitting `filter` (shares every list, not one).
- Granting only the parent collection, not the child items.
- Edit access without `UPDATE` (and `INSERT`/`DELETE` if people add/remove items).
- Child docs missing the field the filter tests (`listId`): they are not shared.
- Not storing the returned permission `id` (needed to revoke; `permissions.list` can find it again).
- Forgetting to show the user who it reaches.

**Get the user id** from `social.getUser({ handle })` or the picker `social.openPopup`.

**Test:** A shares with B as view-only. B sees the list under "Shared with me", can read but gets `NoPermission` on edit. A upgrades to edit (create the edit grant, delete the view grant): B can now edit. A removes B: the list disappears for B.

---

## 3. Share by link (invite-style)

**When:** the person has no known user id, or A wants to paste an invite in a message. Each user can redeem once; `limit` caps total redemptions.

```ts
const link = await bzr.permissions.links.create(
  { collectionName: "lists", types: [PermissionType.READ, PermissionType.UPDATE],
    filter: { id: listId } },
  "Groceries invite", // max 30 characters
  5,                  // redemptions; 0 = unlimited, default 1
);
navigator.clipboard.writeText(link.url);
// later: bzr.permissions.links.list({ collectionName: "lists" }); bzr.permissions.links.delete(link.id)
```

```
Invite link  (edit, up to 5 people)
  https://cloud.bzr.dev/l/....  [Copy]
  Used by 2 of 5          [Turn off link]
```

**Mistakes:**
- A link is a bearer secret: anyone holding it up to `limit` times gets access. Say so; use a small limit.
- A link covers one collection. For a list plus its items, create two links, or keep everything the link should open in one collection.
- Expecting the SDK to "accept" the link (no call exists: opening the URL while logged in redeems it and sends the person to the app).
- Not offering a way to turn the link off.
- Inside a context, `link.url` is wrong (it points at the API host): build `<bazaarUri>/l/<link.id>` yourself.
- Redeemers are sent to the app's registered `url`, not `loginRedirectUri`: after deploying, update it to the live site.
- A description over 30 characters (`BadRequest`).

**Test:** A creates the link. B (signed in) opens the URL, lands in the app, and the list appears under "Shared with me". A third visitor with `limit` 1 is refused. A deletes the link: it stops working for new visitors (people who already redeemed keep access until the grant is revoked).

---

## 4. Share with a group or team

**When:** "my household", "the book club", or a company org: one grant for many people.

```ts
const { id: groupId } = await bzr.permissions.groups.create(
  { label: "Household", members: [samId] }); // at least one member
await bzr.permissions.create({ collectionName: "lists", granteeType: GranteeType.GROUP,
  granteeId: groupId, types: [PermissionType.READ, PermissionType.UPDATE],
  filter: { id: listId } });
await bzr.permissions.groups.addMember(groupId, kimId); // Kim gains access at once
```

For a team or org that owns shared data, use `bzr.createContext({ ownerId: orgId })`, then `ctx.permissions.create` with `GranteeType.ORG` or `TEAM`, ideally in `onCreate` of `ctx.collection(name, { onCreate })`.

```
Household (3)   Sam, Kim, You   [Add] [Remove]
Shared with Household: Groceries, Chores
```

**Mistakes:**
- Groups belong to the database they were created in (yours); the group's owner manages it.
- Creating a group with no members.
- Expecting org/team members who aren't admins to create collections or permissions (an admin must open the app first).
- Granting to a group without a `filter` (shares the whole collection).
- Per the server source (`server/api/permissions.ts:137-140`), GROUP and ANY grants create no granted entry, so a member's "Shared with me" screen will not find them via `granted.list`. Give members the owner's id another way: a per-member USER grant used only as a pointer (READ on a small `memberships`/`invites` doc carrying the owner id, deleted together with `removeMember`), or put the owner id in the invite URL. Any full-access USER grant must also be revoked when the member is removed, or removal won't take access away.
- `removeMember` refuses to remove the last member (`BadRequest`).

**Test:** A makes a group with B, grants it a list. B sees it. A removes B from the group: it disappears for B immediately.

---

## 5. Shared with me

**When:** any app where people can receive shares (patterns 2 to 4). Without this view, sharing seems to do nothing.

```ts
const mine = await bzr.permissions.granted.list({ collectionName: "lists" });
for (const g of mine) { // { id, ownerId, permission }; permission.filter says which doc
  const ctx = await bzr.createContext({ ownerId: g.ownerId });
  const list = await ctx.collection<List>("lists").getOne(g.permission.filter?.id as string);
  await ctx.collection("items").getAll({ listId: list?.id });
}
```

Use `bzr.permissions.granted.subscribe` to show new shares live, and `ctx.close()` when leaving the list.

```
My lists     |  Shared with me
Groceries    |  Trip list  (from Sam, can edit)
```

**Mistakes:**
- Reading shared docs with `bzr.collection` (that is your own database; use the owner's context).
- Not reading `ownerId` from the granted entry.
- Expecting group-based or `ANY` grants to show up in `granted.list` (see pattern 4).
- Keeping one context per row: group by owner and reuse it.
- Assuming a grant lets you list the owner's other docs: you get only what the filter allows.
- Failing to handle `NoPermission` when access is revoked while viewing.
- `granted.delete` hides *your copy* of the grant (a "leave list" action); it doesn't revoke the owner's permission.

**Test:** After pattern 2 or 3, B opens "Shared with me" and sees the thing with the owner's name; edits made by B (if allowed) show up for A; after A revokes, B's entry disappears.

---

## 6. Public read / anyone can submit

**When:** a public page, or a survey, RSVP list, or guestbook where people submit but cannot see others' entries.

```ts
// owner, once: anyone signed in to the app may add an RSVP, nobody may read them
await bzr.permissions.create({ collectionName: "rsvps",
  granteeType: GranteeType.ANY, types: [PermissionType.INSERT] });
// visitor (via the owner's context):
const ctx = await bzr.createContext({ ownerId });
await ctx.collection("rsvps").insertOne({ name, comingWith: 2, at: "$now" });
```

For public reading, grant `PermissionType.READ` to `GranteeType.ANY` on a collection (or on `bzr.appContext()` for app-wide content). `ANY` means any user who has signed in to this app; visitors still need a Bazaar login.

```
RSVP for Board Retreat
  Name [        ]  Guests [2]  [Send]
  (thanks, you're on the list)
```

**Mistakes:**
- Granting READ with INSERT (every submitter can then read all responses).
- Using `ANY` on a collection that also holds private data.
- Forgetting the visitor needs the owner's `ownerId` (put it in the app config or the page URL).
- Not limiting what a submitter can set: add a filter such as `{ submittedBy: "$user" }` so they can't forge the author.

**Test:** A creates the grant. B signs in, submits, can't read the list; A reads all submissions (via the owner's own collection or the console tools).

---

## 7. Owner-operated

**When:** one person runs the data (event organizer, club admin, a single-owner catalog) and others only view or submit. No admin screen is built.

```ts
// owner's own collection holds the truth; grants decide who sees what
await bzr.permissions.create({ collectionName: "events",
  granteeType: GranteeType.ANY, types: [PermissionType.READ] });
// day-to-day edits happen outside the app: ask Claude ("add Friday's session"),
// which uses the bazaar console tools as the signed-in owner.
```

```
Visitors: event list (read-only)  [RSVP]
Owner:    nothing to log in to; asks Claude to add, edit, export
```

**Mistakes:**
- Building an admin UI when the owner only needs occasional edits.
- Letting visitors write to the owner's collection beyond INSERT-only submissions.
- Forgetting the owner's grant must exist before anyone can read (create it once with the console or at first run).
- Pretending the owner can see visitors' private data: only what visitors submit.

**Test:** Ask Claude to add a record; B (visitor) sees it; B cannot edit or delete it.

---

## Combining patterns: grocery-list app

A shared grocery list manager anyone can use. Collections in each user's own database: `lists` (`{ id, name }`) and `items` (`{ id, listId, text, done }`).

| User action | Pattern | Mechanism |
|---|---|---|
| Create and use my lists | 1 Private | `bzr.collection("lists")` and `"items"`; no grants |
| Share a list with Sam (view or edit) | 2 Specific people | `permissions.create` on `lists` with `filter: { id }` and on `items` with `filter: { listId }`; revoke with `permissions.delete` |
| Send an invite link in a text message | 3 Link | `links.create` per collection (list and items), limit 1 to 5, `links.delete` to turn off |
| Share with the household | 4 Group | `groups.create` plus `GranteeType.GROUP` grants on both collections; members will not see it in `granted.list`: give each member a pointer (READ on a small `memberships` doc with the owner id, deleted on `removeMember`) or put the owner id in the invite URL; revoke any full USER grant on removal |
| See lists shared with me | 5 Shared with me | `granted.list` and `granted.subscribe`, then `createContext({ ownerId })` |

Implementation order: private lists, then "Shared with me" (so any grant can be seen), then share dialog (people), then links, then groups. For each grant, the share dialog shows the plain-language result ("Sam can edit Groceries and its items") and a Remove button that calls `permissions.delete`, so granting and revoking are always visible together.

Wiring that is easy to miss:
- A "share list" action is two grants (list doc and its items), made together.
- When adding an item to a list someone shared with you, write through `ctx.collection("items")`, not `bzr.collection("items")`, or it lands in your own database.
- Subscribe to the shared list's items through the same context, and close it when leaving.
- Nothing in the app grants `ANY`; the brief has no public pages.

Two-account test script: A creates "Groceries" with milk; A shares with B (view); B sees milk under "Shared with me" and can't add; A switches to edit; B adds eggs; A sees eggs; A makes a link; a third account C redeems it; A removes B and turns the link off; B and C lose access.
