# Family Table: brief

Status: approved 2026-12-10
Patterns used: 1 Private (the Tables list per person), 3 Link (invite to a table), 4 Group (a table's members), 5 Shared with me (finding your tables)
Design depth: full (4 working screens, 5 flows)

## Purpose

A simple social app for tight-knit friend groups that overlap but aren't a closed clique. The first feature is organizing a weekly "family dinner" at a standing table: who's hosting, whether it's happening, who's actually coming, what's to eat, and so on.

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Table founder | Starts a table, invites people with a link; otherwise a normal member | yes |
| Table member (an adult in a family) | Claims a week to host, answers for their household, signs up to bring a dish, chats about the dinner | yes |
| Kids / grandparents | Appear as names inside their household; an adult answers for them (or they log in themselves if they want) | only if they use it themselves |

Scale: about 5 or 6 families per table, 10 to 30 people including kids and grandparents. People can sit at more than one table. A household answers once, and any member of that household can change its answer.

## Screens

- **Signed out**: what the app is (a weekly dinner for your table) and a Log in button.
- **My tables**: every table you're at (including ones you joined by invite), plus "Start a table".
- **Table home**: the upcoming dinner at the top (date, host, on/off, a headcount like "7 of 24 coming"), then the next few weeks, with "Host this week" on any week that has no host. Also the invite link and the member list.
- **Dinner**: one week's dinner in full: the key facts, the household-by-household answers (coming / not coming / maybe, number of people), the menu with who's bringing what, and the comments.
- **Join a table**: what someone lands on from an invite link: the table's name, who's in it, and a "Join" step where they pick or name their household.

Every dinner shows: date, host, whether it's on, headcount, and the menu.

## Flows

### Start a table and invite people

1. Founder opens **My tables** and starts a table with a name, e.g. "Thursday Table".
2. Founder copies the invite link on **Table home** and sends it by text.
3. A new person opens the link, signs in to Bazaar and lands on **Join a table**.
4. They pick their household (or add a new one) and join.
5. The table appears for them on **My tables**, and they show up in the member list on **Table home** for everyone.

### A host claims a week

1. Member opens **Table home** and sees the weeks ahead with no host.
2. Member taps "Host this week" on one, and fills in the time and address on **Dinner** (the defaults come from the last dinner they hosted).
3. Everyone else sees the host and details on **Table home** and **Dinner**.
4. If things change, the host marks the dinner "Not happening this week" on **Dinner**; the table sees it as cancelled and the host spot opens up again.

### A household says whether it's coming

1. Household member opens **Dinner** and sees the other households' answers.
2. They pick coming / not coming / maybe for their household and how many people (kids and grandparents included).
3. Everyone sees the updated list and headcount on **Dinner** and **Table home**.
4. Another member of the same household can change that answer later on **Dinner**.

### Someone signs up for what's to eat

1. Host opens **Dinner** and adds the main dish and what's needed (e.g. "salad, dessert, drinks").
2. Another member taps "I'll bring this" on an item on **Dinner**, or adds their own dish.
3. Everyone sees who is bringing what, with unclaimed items marked, on **Dinner**.
4. A member who can't make it anymore frees up their dish.

### The table talks about the dinner

1. Member writes a comment on **Dinner** ("should we do a movie after?").
2. Others see it there and reply.
3. The writer sees the replies when they next open **Dinner**.

## Data

| Collection | Fields | Whose database (owner) | Who else can reach it |
|---|---|---|---|
| `tables` | `id`, `name`, `founderId`, `defaultTime`, `defaultAddress` | the founder's own | table members (read; founder updates) |
| `households` | `id`, `tableId`, `name`, `memberNames`, `memberUserIds` | the founder's own | table members (read, insert, update) |
| `dinners` | `id`, `tableId`, `date`, `hostHouseholdId`, `time`, `address`, `status` (planned / on / cancelled), `notes` | the founder's own | table members (read, insert, update) |
| `responses` | `id`, `dinnerId`, `householdId`, `answer`, `headcount` | the founder's own | table members (read, insert, update) |
| `dishes` | `id`, `dinnerId`, `name`, `broughtByHouseholdId` | the founder's own | table members (read, insert, update, delete) |
| `comments` | `id`, `dinnerId`, `author`, `text`, `at` | the founder's own | table members (read, insert) |

Each table's data lives in its founder's database, and members get access to it. Nothing is public.

## Sharing actions → mechanism

| User action | Pattern | Mechanism | Undo |
|---|---|---|---|
| Invite someone to a table | 3 Link | `permissions.links.create` per collection (`tables`, `households`, `dinners`, `responses`, `dishes`, `comments`), filtered to that table's id, small limit (e.g. 10), description "Thursday Table invite"; the app creates them together and shows one invite | `links.delete` turns the invite off for new people |
| Members can read and update the table's data | 4 Group | `permissions.groups.create` per table; `GranteeType.GROUP` grants on the same collections with the same table filter; the founder's app adds each new joiner with `groups.addMember` | `groups.removeMember`, and revoke any direct grant |
| Find the tables I'm at | 5 Shared with me | `permissions.granted.list` (+ `granted.subscribe`), then `createContext({ ownerId })`; the invite's direct grant holds the founder id, so it doubles as the pointer for group grants | `granted.delete` (leave a table) |
| Remove someone from a table | 4 Group | founder removes them from the group and deletes their pointer grant | n/a |

The app tells the person what they get in plain words ("You can see and update Thursday Table's dinners, answers and menu").

## Owner tasks handled in Claude

- Remove a member, turn off an old invite link, export a table's history. The founder asks Claude, which uses the Bazaar console tools as them.

## Out of scope

- Reminders by email or text, payments, and photos.
- No-login access: everyone, including grandparents, needs a free Bazaar login to use the app themselves.
- A founder handing the table's data to someone else if they leave.
- Anything beyond the weekly dinner, such as other events or a general feed (later).

## Assumptions

- A standing table with an invite link, recommended and accepted.
- Households answer once, and any member of the household can change the answer.
- Every member of a table can edit dinner details, answers and the menu: it's friends who trust each other, so there are no host-only locks.
- Dinners run weekly, the weekday and time are set per table, and weeks appear a few ahead.
- Everyone at a table can see everyone else's answers.
- Comments can be added but not edited (kept simple for v1).
- Data lives in the founder's database. If the founder deletes their account, the table goes with it. Build will check whether the invite can cover all six collections with one link, or whether they should merge into fewer collections.
