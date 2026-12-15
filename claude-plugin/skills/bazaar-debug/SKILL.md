---
name: bazaar-debug
description: Use when something in a Bazaar app is broken, such as login failing or doing nothing, "redirect_uri does not match", a blank or stuck page, data or shared lists that don't show up, or a permission error, in a Bazaar project (bazaar.json present) or for a Bazaar app the user names. Not for generic debugging in projects that don't use Bazaar.
---

# Fixing a broken Bazaar app

Speak plainly; the user may not be a developer. Work through the checklist in order, make the technical calls yourself and say each in one line. Skip explanations for someone clearly technical. Ask **one question at a time**.

## Rules

- **Ask before changing app settings** (`apps_update`: redirect URIs, URL, name). Say what is wrong, what you'd change and why, then wait for a clear yes in this conversation. Never remove a redirect URI without asking separately.
- **Code fixes: explain first, then ask.** Say what is wrong and the fix in plain words, naming the approach (for shared data: a "Shared with me" view using `granted.list` and `createContext({ ownerId })`), and ask "Want me to make this change?" Edit the code only after the yes. A clearly technical user who asked you to just fix it can skip the question.
- Act only as the signed-in user, on apps from `apps_list`/`apps_get`. You can't see other users' private data or screens. The test copy is the exception: there you can act as each test person.
- Never ask for a token or password in chat, and never read credentials files. A connection problem goes to `bazaar-connect`.
- Sharing fixes use only grants, share links, groups or team/org data. Never "fix" visibility by granting `any` (everyone) read access.

## Start

1. Read `bazaar.json` (`appId`, `devPort`, `siteUrl` or, in older projects, `pagesUrl`). **No `bazaar.json`, and the user hasn't named a Bazaar app or mentioned Bazaar** (e.g. a Next.js or Rails project with its own login): it isn't a Bazaar app. Stop using this skill and help with their project as it is; don't call any Bazaar tool. If `devMode` is `"local"`, follow **Test copy** below for problems on this computer. Otherwise check the connection with `bazaar_whoami` if you haven't this session.
2. Get the exact symptom: where (live site or on this computer), what the user sees, any message. One question if unclear.
3. **Browser errors.** Check whether Claude in Chrome is available: tools named `mcp__claude-in-chrome__*` in your tool list, or found with `ToolSearch` ("claude-in-chrome"). If yes, load the `chrome-browser` skill if there is one, open the page, reproduce the problem and read the console errors and the URL and status of failed requests yourself. **Never read request headers, cookies or `localStorage`**: they hold login tokens. If not, ask the user in plain steps: "Open the page, press F12 (on a Mac: Cmd+Option+J in Chrome), click **Console**, and copy the red lines here." Never ask for tokens or cookies from the page.

## Test copy (`devMode: "local"`)

The app runs against a test copy of Bazaar on this computer, with test people, until it's deployed. For a problem on this computer:

- **Use the `bazaar-dev` tools only**, with the test app id (`local-…`) that `dev_start` reports; start the test copy with `dev_start` if it isn't running. Don't call the real `bazaar` tools (`bazaar_whoami`, `bazaar_connect`, `apps_get`, `apps_list`): the empty `appId` in `bazaar.json` is expected before deploy.
- **Expected, not bugs:** `.env.development.local` and its loopback `VITE_BAZAAR_URI` (`http://127.0.0.1:…`), written by `dev_start`. Skip checklist 1 and 5 for them.
- **Login and links:** each test person has their own address (`dev_start`'s reply): `http://<name>.localhost:<port>/`, plus `http://localhost:<port>/` and `http://127.0.0.1:<port>/` for "you", on the port the dev server actually uses (if Vite moved to another port, `dev_start({ devPort })` moves everyone). `src/bazaar.ts` must import its address as `BAZAAR_URI` with the template's host swap, and code must not read `VITE_BAZAAR_URI` directly, or every person logs in as the same one. Safari doesn't reliably open `*.localhost` addresses: use Chrome or Firefox.
- **Reproduce as the test people, before or alongside reading code.** You can act as them: `dev_start` (it reuses a running test copy), then `dev_as("<person>")` and the data and sharing tools show what that person has and sees. For "X can't see what I shared": as "you", `permissions_list` on the collection; then `dev_as("X")` and `granted_list`. If the share isn't there (the test copy restarted and its data reset), say so and recreate it as those people: add anyone missing with `dev_people_add` first, make the grant as the person who shares, then say in one line who now has what (e.g. "As you, I gave Dana edit access to the list"). For what's on screen, open each person's own address in a browser (the `bazaar-build` skill's section 7). Say which person you acted as.
- The checklist from 6 on (permissions, shared-with-me code, filters) applies as it is, on the test copy.
- Check the live app with the real tools only when `siteUrl` or `pagesUrl` is set and the symptom is on the live site.

## Checklist, in order

If, on the live site only, another app's data shows up, or data seems gone, or people keep getting logged out, and the address is `https://<owner>.github.io/<repo>/`: start with 9.

Stop at the first thing that explains the symptom, but say what you checked.

1. **`appId` is right.** `apps_get` with the `appId` from `bazaar.json`. If it fails, call `apps_list` and compare: wrong or stale `appId` means "app not found" or a login that never starts. Fix in `bazaar.json` (and the code that reads it).
2. **Redirect URIs.** From the `apps_get` result: the page's exact URL must be registered. The app's `loginRedirectUri` is `origin + BASE_URL`. Bazaar matches it exactly, except that one trailing slash may differ: `https://x.github.io/repo/` matches a registered `https://x.github.io/repo`, but `https://x.github.io` (no `/repo/` path), `http://` instead of `https://`, or another port never match. Local development needs `http://localhost:<devPort>` (with or without the final `/`). Message "redirect_uri does not match" means this. Propose `apps_update` with `addRedirectUris` (add only), ask, apply after the yes, then ask the user to retry.
3. **App `url`.** Share links send people to the app's registered `url`, not the redirect URI. If it still says `http://localhost...` after deploying, shared links land on localhost: propose `apps_update` with `url` set to the live site (same ask-first rule).
4. **Vite `base`.** surge and custom domains serve at `/` (no `BASE_PATH`). For GitHub Pages `vite.config.ts` needs `base: process.env.BASE_PATH ?? "/"` and the workflow sets `BASE_PATH=/<repo>/`. A blank page with 404s for `/assets/...` in the console means the base is wrong (the deploy skill covers the workflow).
5. **`bazaarUri`.** It must be set explicitly. If left out, the SDK talks to the mock at `localhost:3377` whenever Vite runs in dev mode, and "login does nothing" follows. In production it must be `https://cloud.bzr.dev` (the template reads `VITE_BAZAAR_URI`, default `https://cloud.bzr.dev`). Search the code and any `.env*` files for `3377` or a hard-coded mock URI.
6. **Permissions ("can't see shared data").** `permissions_list` (for the collection): does the grant exist, for the right person, the right collection, the right types (`read`, and `update` etc. if they edit), and does its `filter` match the data? A grant to a group or `any` is not a per-person entry. Say in plain words what you found ("Sam can read the lists collection, filtered to one list"). A missing grantee shows as `TeamDoesNotExist`: the user id was wrong or the person never used the app. Use `granted_list` for what others shared with the signed-in user.
7. **Shared-with-me code.** Read the app code. `bzr.collection("lists")` is only the signed-in user's own database, so a partner never sees shared data through it. The fix: list what was shared with `bzr.permissions.granted.list({ collectionName })`, take each `ownerId`, and read through `await bzr.createContext({ ownerId })` then `ctx.collection(...)`, writing through the same context. Close contexts when leaving. Details in `../bazaar/references/sharing-patterns.md` (patterns 5 and 4). Group and `any` grants create **no** `granted` entry, so "shared with me" for group members needs a pointer doc (a small USER-granted doc carrying the owner id) or the owner id in the invite link.
8. **Filter semantics on writes.** A permission's filter must match a document before and after an update or replace, and the new document on insert. `NoPermission` on saving, while reading works, usually means the document lacks the filter's field or changes it (for example `listId`, `authorId: "$user"`). Filters also reject `$gte`/`$lte` (use `$ge`/`$le`) and wrong types (`30` vs `"30"`).
9. **Shared address (GitHub Pages).** Symptoms: on the live site, data from another app shows up, the user's own data seems gone, or people keep getting logged out, while the test copy or localhost works. If the live address is `https://<owner>.github.io/<repo>/` (not a custom domain) and that account has another Bazaar app on GitHub Pages, that's the cause: browsers keep logins per address (`https://<owner>.github.io`), and every Bazaar app saves its login under the same names, so the apps overwrite each other's. Their data in Bazaar is fine. Say so in plain words and offer to move the app to its own address on surge.sh (the `bazaar-deploy` skill's "Already online" covers the move; it needs a yes). Don't read `localStorage` to confirm it.

## Error types (`BazaarError.type`)

Use the table in `../bazaar/references/sdk.md` ("Errors"). The usual map:

| Type | Usual cause here |
|---|---|
| `NoPermission` | no grant, a filter that doesn't match before/after a write, reading someone else's data without `createContext({ ownerId })` |
| `DatabaseDoesNotExist` | the owner has never opened the app |
| `CollectionDoesNotExist` | wrong collection name in someone else's database |
| `TeamDoesNotExist` | wrong or missing grantee or owner id (used for every grantee type) |
| `BadRequest` | invalid filter, oversized message or description |
| `Unspecified` | often the server is unreachable: check `bazaarUri` (checklist 5) |

Show the user a plain sentence, not the raw message.

## Reproduce and verify

- Reproduce on the **user's own data** with the console tools: `collections_list`, `collection_query`, `permissions_list`, `granted_list`, `links_list`. These show what the signed-in user can see, not what the partner sees. Say that if it matters.
- On the live app, testing sharing needs a second real account in another browser profile or private window; you can't act as them. Ask the user to try it and tell you what they see (or read their console errors as above). On the test copy you can: see **Test copy**.
- After a fix, say what changed in one line and how to check ("reload the live site and log in"). If the page still fails, ask for the console error and go back to the checklist.

## Not fixable here

Needs a server, cron or other backend: Bazaar apps are static, so say so and offer the nearest static design. Payment or account problems with Bazaar: point to the Bazaar dashboard.
