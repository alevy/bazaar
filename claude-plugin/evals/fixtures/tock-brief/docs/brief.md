# PR Labeling Experiment: brief

Status: approved 2026-12-09
Patterns used: 7 Owner-operated, 4 Group, 6 Anyone can submit (group-limited, filtered INSERT)

## Purpose

A small page for experiments where a working group labels pull requests. Only the owner sets up experiments; the group members just label the PRs they're shown.

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Working group members | Pick an experiment, go through its PRs, give each one a label, change their own labels | yes |
| Aaron (owner) | Nothing in the app; asks Claude to set up experiments and read results | yes |

## Screens

- **Signed out**: what the app is, and a Log in button.
- **Experiments**: the list of experiments the owner has set up, with how many PRs you've labeled in each.
- **Label PRs**: one PR at a time (title, link, description) with the experiment's label choices as buttons; shows your current label if you already gave one, and lets you change it. Previous/Next to move around.

No "Shared with me" screen: the owner's id is built into the app, so members land straight on the owner's experiments.

## Data

| Collection | Fields | Whose database (owner) | Who else can reach it |
|---|---|---|---|
| `experiments` | `id`, `name`, `instructions`, `labelOptions` (list), `status` (open/closed) | the owner's | working group: read only |
| `prs` | `id`, `experimentId`, `title`, `url`, `description` | the owner's | working group: read only |
| `labels` | `id`, `experimentId`, `prId`, `label`, `labeledBy`, `labeledAt` | the owner's | working group: add, and read/change only their own |

## Sharing actions → mechanism

| User action | Pattern | Mechanism | Undo |
|---|---|---|---|
| Owner gives the working group access | 4 Group | `permissions.groups.create` with the members; `GranteeType.GROUP` READ grants on `experiments` and `prs`; INSERT/READ/UPDATE grant on `labels` with filter `{ labeledBy: "$user" }` so members only touch their own labels and can't forge another author | `groups.removeMember`, `permissions.delete` |
| Owner adds or removes a member | 4 Group | `groups.addMember` / `groups.removeMember` | the reverse call |
| Members see experiments and PRs | 7 Owner-operated | the app reads the owner's collections via `createContext({ ownerId })` with the owner id in the app config | revoke the group grants |

Members never see each other's labels, only their own. The owner sees all labels through Claude.

## Owner tasks handled in Claude

You won't need an admin page: ask me and I'll do it with the Bazaar console tools as you.

- "Create an experiment with these label options"
- "Add these PRs to the experiment" (paste a list of URLs, or a file)
- "Close the experiment"
- "Add/remove someone from the working group"
- "Show or export the labels (and how much labelers agree)"

## Out of scope

- Fetching PR content from GitHub automatically (no server; PR titles, links and descriptions are entered by the owner)
- Email or chat notifications
- Anonymous (no-login) access: everyone needs a free Bazaar login
- An in-app admin or results screen

## Assumptions

- Labelers don't see each other's labels (keeps judgments independent). Say if you'd rather they could.
- Each experiment has its own list of label choices, set by the owner.
- A labeler can change their label until the owner closes the experiment.
- One label per person per PR.
- Members are added by their Bazaar handle, by asking Claude.
- Group-grant filter `{ labeledBy: "$user" }` needs checking at build time; if it isn't supported for groups, fall back to INSERT-only plus per-member READ grants.
