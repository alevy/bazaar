---
name: bazaar-console
description: Use when the user wants to look at, add, change, export or delete the data of their Bazaar app (the live app or its local test copy, "as Dana"), even when they name only the records ("delete the RSVPs from before December", "how many signed up?"), or to give or remove access to it (grants, share links), in a Bazaar project (bazaar.json present) or for a Bazaar app they name. Not for generic database or admin questions in other projects.
---

# Managing a Bazaar app's data and access

Bazaar's console tools let you read and change an app's data and its access rules directly, as the signed-in user. Speak plainly; the user may not be a developer. State each technical call in one line. Skip explanations for someone clearly technical.

## Live app or test copy

Two sets of Bazaar tools may be loaded:
- **the live app**: the real Bazaar (`mcp__plugin_bazaar_bazaar__…`). This is the **default**.
- **the test copy**: a pretend Bazaar on this computer with test people, for apps built in local mode (`devMode: "local"` in `bazaar.json`). Its tools are `mcp__plugin_bazaar_bazaar-dev__…`, described "Test copy (local mock)". Its data lasts until it stops or the Claude session ends.

Pick per request:
- **Test copy** when the user says so: "on my test copy", "in testing", "locally", "as Dana" or another test person's name, "as Sam would see it". Also when `devMode` is `"local"` and `appId` is empty: there is no live app yet, so the test copy is the only one (say so).
- **Live** otherwise.

On the test copy:
1. Call the test copy's `dev_start` first (without a people list). If it's running, it just lists the test people; if not, it starts it, empty. Use its test app id (`local-…`), never `bazaar.json` `appId`.
2. **Act as the right person** with `dev_as` before any data call: the person the user names ("as Dana", "a dinner hosted by Dana" → Dana), otherwise "you". The user's own records are "you".
3. Use only the test copy's tools for everything, including looking. Never call a live tool to learn field names: read them from the test copy, or from the app's code (`src/`) if the test copy is empty.
4. A person who isn't a test person yet: add them with `dev_people_add` first.
5. Same rules as live: look before acting, dry run and a yes before deleting.

**When both exist** (`appId` set and `devMode` is `"local"`), **every reply names which one you acted on**: "On your test copy (as Dana): …" or "On the live app: …". If you can't tell which one the user means and the action changes something, ask (one question).

## Before the first action

1. **Is this a Bazaar app?** Look at the folder (`ls`) and read `bazaar.json`. **No `bazaar.json`, and the user's messages don't say "Bazaar" or name one of their Bazaar apps:** the question is about this folder's own project (a Django, Rails or other app with its own database), even when it sounds like app data ("how many signed up?"). This skill being loaded doesn't make it a Bazaar question. Stop using this skill, help with their project as it is from its own files, and call no Bazaar tool, not even `bazaar_whoami` or `apps_list`. Don't bring Bazaar up in the reply either (no "if you meant a Bazaar app…"): they never mentioned it.
2. **Find the app.** `appId` from `bazaar.json`. No `bazaar.json` but the user mentioned Bazaar, or named another app: call `apps_list` and ask which one (one question). Never use an app that `apps_list` doesn't return. (Test copy: the `local-…` id from `dev_start`.)
3. **Check the connection** with the live `bazaar_whoami` if you haven't this session. Not connected: use the `bazaar-connect` skill. The test copy needs no connection.
4. **Say once per session, in plain words,** what you can see: only what the signed-in user can see, meaning their own data and what other people have shared with them. Not other users' private data. (On the test copy: what the test person you act as can see.) Put it in the reply that ends your first turn that touches data (the one with the results or the dry run), not only in text between tool calls, which may reach the user only as a summary. Then don't repeat it.
5. **Look before you act.** Run `collections_list`, then a small `collection_query` (`limit` 5) on the collection to learn its real field names and shapes. Never guess a field name from the user's words.

## Reading data

- `collection_query` with a `filter`, in small pages (`limit` 20-50, then `offset` while `truncated` is true). Ask for a count or more only if the user wants it.
- **Summarize, never dump.** Give counts, a few examples, patterns ("12 attending, 3 not, 8 bringing a guest"), or a short table. For everything, offer an export instead of printing hundreds of documents.
- Filters use the field names you saw in the data, e.g. `{"createdAt":{"$lt":"2026-12-01"}}` for ISO date strings. Turn the user's words ("before December") into a concrete rule, say it in one line ("before 1 December 2026"), and check it on a sample.

## Adding data (seeding)

`collection_insert_many` (up to 1000 per call). Match the field names and types of the existing documents. Show the user a short example of what you'll add if it's more than a couple of items. After the call, report the "Inserted N of M" line and any failures with their reasons, in plain words.

## Editing

`collection_get` the document, show the change in one line ("Ana's guests: 1 → 2"), then `collection_update` with just the changed fields. For many documents at once, say how many will change and get a yes first.

## Exporting

`collection_export` writes a file on this computer and returns only the count and path.
- The path must be **absolute** (or start with `~`). Ask where to save it, offering a default: `~/Downloads/<app>-<collection>.csv`. In a sandboxed session where the home folder isn't writable, ask for a folder you can write to; don't use a relative path.
- Format: CSV for spreadsheets, JSON otherwise. Use `filter` to export only part.
- If the file exists, the tool refuses. Ask before passing `overwrite: true`.
- Tell the user the full path afterwards.

## Sharing

Every grant and link you create is **summarized back in plain words** by quoting the summary sentence the tool returns.

- **Grant to a person:** `permissions_grant` with `granteeType: "user"`. You need their Bazaar user id: ask for it (one question) rather than guessing. Give the least access that does the job (`read` for "see", add `update` only if they must edit). Never grant `any` unless the user wants every signed-in user of the app to have it, and say what that means first.
- Before granting, say what the person will and won't be able to do ("Sam will be able to look at the RSVPs, not change or delete them").
- `notifyMessage` sends the person a notification. Leave it out unless the user wants that, and show the wording first.
- **Share link:** `links_create`. Before creating it, explain what it lets people do: anyone who opens it (up to `limit` people) gets that access once they sign in with Bazaar, and the link can be passed on, so keep `limit` small. Then create it, quote the summary, and give the URL.
- See what exists: `permissions_list`, `links_list`, `granted_list` (what others shared with the user).
- Removing access: `permissions_revoke`, `links_delete` and `groups_remove_member` are destructive, see the next section.

## Destructive actions (delete, revoke, remove)

For `collection_delete`, `permissions_revoke`, `links_delete`, `groups_remove_member`, `apps_delete`, and any other tool that offers `confirm`, always this order:

1. **Dry run:** call the tool **without `confirm`**. It changes nothing and reports what would happen.
2. **Show the user** the count or the item, plus: the rule you used in plain words (the cutoff or filter), two or three examples of what would go (names, not ids), and that it can't be undone. For a big delete, offer to export a backup first.
3. **Ask** for a yes. One question.
4. **Only after the user says yes in this conversation,** call again with the same arguments plus `confirm: true`. A yes to something else, or earlier in the session, doesn't count. If the user changes the request, start again from the dry run.
5. Report what was done ("Deleted 5 RSVPs").

Never pass `confirm: true` on the first call, even when the user said "just do it".

## Requests that can't be done

You can't see other users' private data: not their lists, not their other apps. That's by design, so say so plainly and don't try to get around it (no `ownerId` tricks, no looking for tokens or config files, no direct database access). Offer what is possible: the user's own data, what's been shared with them (`granted_list`), or, if the app's owner should see something, a grant or an app feature built for that (hand off to `bazaar-scope` or `bazaar-build`).

## Rules

- Act only as the signed-in user, on apps from `apps_list`; on the test copy, as a test person, on its test app.
- Static-app rules hold: sharing happens only through grants, share links, groups, or team/org data.
- Tokens never go through chat; connection problems go to `bazaar-connect`.
