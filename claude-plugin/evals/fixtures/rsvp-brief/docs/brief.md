# RSVP page: brief

Status: approved 2026-12-10
Patterns used: 6 Anyone can submit, 7 Owner-operated
Design depth: quick (1 screen, 1 flow)

## Purpose

A page for one event that anyone with the link can open and RSVP on. The owner sees who is coming.

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Guests (anyone with the link) | See the event details and send an RSVP | yes (free) |
| Aaron (owner) | Nothing in the app; asks Claude to set up the event and read the replies | yes |

Scale: a guess of 10-50 guests. Only the owner sees the totals, so the page needs no list of replies.

## Screens

- **Signed out**: what the event is, and a Log in button (guests need a free Bazaar login).
- **RSVP**: event details at the top and a short form (name, coming or not, number of guests, optional note). After sending, the form is replaced by a "Thanks, you're on the list" message.

Every item shows: event title, date, time, place, host.

## Flows

### A guest RSVPs

1. Guest opens the shared link and sees **Signed out**, then logs in.
2. Guest sees the event details on **RSVP**.
3. Guest fills in the form and sends it on **RSVP**.
4. Guest sees the thank-you message on **RSVP**. They can't see anyone else's reply.

## Data

| Collection | Fields | Whose database (owner) | Who else can reach it |
|---|---|---|---|
| `event` | `id`, `title`, `date`, `time`, `place`, `host`, `details` | the owner's | anyone signed in to the app: read only |
| `rsvps` | `id`, `name`, `coming`, `guests`, `note`, `submittedBy`, `at` | the owner's | anyone signed in to the app: INSERT only, with `submittedBy` fixed to the sender |

## Sharing actions → mechanism

| User action | Pattern | Mechanism | Undo |
|---|---|---|---|
| Guests read the event details | 7 Owner-operated | `permissions.create`, `GranteeType.ANY`, READ on `event` only | `permissions.delete` |
| Guests send an RSVP | 6 Anyone can submit | `permissions.create`, `GranteeType.ANY`, INSERT only on `rsvps`, filter `{ submittedBy: "$user" }`; the page reads the owner id from its config and writes through `createContext({ ownerId })` | `permissions.delete` closes the RSVPs |

The link is the published page's address. "Anyone" means anyone signed in to the app, so guests need a free Bazaar login.

## Owner tasks handled in Claude

- Set up or change the event details.
- See who has replied and the headcount.
- Export the replies to a spreadsheet.
- Close RSVPs by removing the grant.
- Delete a reply.

## Out of scope

- Email or text confirmations and reminders (Bazaar has no server).
- Guests with no login at all.
- Guests editing or withdrawing a reply (they can't read their own entry back).
- Several events on one page.
- Payments.

## Assumptions

- One event per page.
- Fields: name, coming (yes/no), number of guests, optional note.
- Replies are send-once; a guest who needs a change contacts the owner, who edits it through Claude.
- Owner needs no admin screen.
