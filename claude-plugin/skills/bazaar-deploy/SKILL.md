---
name: bazaar-deploy
description: Use when a Bazaar project (a folder with bazaar.json) should go online, such as "put it online", "publish it", "deploy", "update the live site" or "give me a link people can open", or when a Bazaar app's live site needs setting up again or moving. Not for deploying projects that have no bazaar.json.
---

# Putting a Bazaar app online

## Overview

The app is only static files (Bazaar keeps the data), so any static host works. **The default is surge.sh**: each app gets its own address (`https://<name>.surge.sh/`), free, with HTTPS, and publishing is one command from this computer. **GitHub Pages** is the option when the user asks for it; follow [references/github-pages.md](references/github-pages.md) then.

Why its own address matters: browsers keep a site's saved logins per address, and every Bazaar app saves its login under the same names. Two Bazaar apps on one address (such as two GitHub Pages sites under one `<owner>.github.io`) overwrite each other's login: one shows the other's data, or seems to lose its own.

Nothing public happens without the user's yes. **Publishing a site, registering the live address with Bazaar, and creating a GitHub repo or pushing all need an explicit yes in this conversation.** Ask first, then stop and wait. Only a clear go-ahead counts ("yes", "go ahead", "publish it"). "Hmm", "let me think", "maybe" or a question back mean **no for now**: say nothing has been published, repeat in a line what would become public, and that they can come back with "go ahead".

Talk in plain language. Make the technical calls yourself and say each in one line. With a clearly technical user, skip the explanations.

**A hand-off note from the `bazaar` skill** (in this skill's args) that asks you to end with an offer, such as switching to the user's real Bazaar account because this session looks remote: end the reply that finishes your turn with that offer, in one line, even when you also asked a question.

## 0. Check, without changing anything

1. **Is it a Bazaar app?** Read `bazaar.json`. If it's missing, this skill doesn't apply.
   - `appId` set: the app is registered with Bazaar. Carry on.
   - `appId` empty and `devMode` is `"local"` with `built: true`: it was only ever tested on the **local test copy**. This is a **first deploy from local mode**: see "From the local test copy" below, then carry on.
   - `appId` empty otherwise: the app isn't built yet, so go to `bazaar:bazaar-build` first.
   - If a Bazaar tool says the connection is missing or expired, use `bazaar:bazaar-connect`.
2. **Where does it go?**
   - `host` is `"surge"`, or `siteUrl` ends in `.surge.sh/`: surge (below). Already deployed: see "Already online".
   - `host` is `"github-pages"`, or a non-empty `pagesUrl` (older projects) and no `host`: it's on GitHub Pages. See "Already online", which includes the move offer.
   - Not deployed yet: **surge**, unless the user asked for GitHub Pages or a GitHub repo for the site; then follow [references/github-pages.md](references/github-pages.md). If they want it on their own domain, surge does that too (free, with HTTPS): see "Own domain".
   - They name another host (Cloudflare, Netlify, Vercel…): help with it using that host's own docs (Cloudflare: https://developers.cloudflare.com/workers/llms.txt), with the same rules: its own address, register it with Bazaar (`addRedirectUris` + `url`), a yes before publishing.

## surge.sh

### Checks, without changing anything

1. **Builds?** `package.json` has a `build` script and `vite.config.ts` has `base: process.env.BASE_PATH ?? "/"` (surge serves at the root, so the base is `/`; fix a hard-coded base). If `node_modules/` is missing, you'll run `npm ci` (or `npm install` without a `package-lock.json`) after the yes.
2. **surge login.** Run `npx --yes surge whoami < /dev/null` (`npx` fetches surge's command-line tool the first time; no install needed).
   - It prints an email: logged in. Note it.
   - Not logged in: ask the user to type `! npx surge login --browser` in this chat box (the `!` runs it on their computer). It opens their browser to sign in, or to make a free account with just an email. Wait for them, then check again. **Never ask for a surge password or token, and never log in for them.**
   - `npx` can't reach the internet (sandboxed session): ask the user to run the surge commands with `!` themselves when you get there.
3. **Pick the address.** `<name>.surge.sh`, with `<name>` from `package.json` `name`, or the app's name in lowercase with hyphens. If `<name>` is still a template default (`bazaar-app`), use the app's name. Run `npx --yes surge list < /dev/null`: if `<name>.surge.sh` is already one of the user's own sites and this project's `siteUrl` isn't it, it's another app of theirs; pick another name, or publishing would replace that app. The site URL is `https://<name>.surge.sh/`, **with the trailing slash**: the app sends `window.location.origin + "/"` as its login return address, and Bazaar only accepts registered addresses (a missing final slash is the one difference it forgives).

### 1. Ask once, then stop

Say in one message:
- what will happen: the app gets built on this computer and published at `https://<name>.surge.sh/` (if that name is taken, you'll add a short suffix and say so), and the Bazaar app gets told about that address so login works there.
- **what becomes public:** the website is public on the internet. Anyone with the link can open it, but they must log in to Bazaar to see any data, and they only see what has been shared with them. Only the built site is uploaded: not the source folder, not `docs/` (the brief and mockups stay on this computer). In an owner-operated app, the built site contains the owner's Bazaar user id (an id, not a password).
- one question: **"Shall I go ahead?"**

Then **stop and wait**. Don't build, publish or register anything in this reply.

### 2. After the yes

Say each step in one line as you go. Run each command on its own (`npm`, `npx`, `curl`), not chained with `&&` or other tools: a permission setting may allow one and refuse another. If a command is refused, do that step another way (a file tool instead of a shell command), or give the user the command to run with `!`.

The Bazaar app learns the live address only **after** surge has published it, so a failed build or a refused name never leaves the app pointing at a site that doesn't exist (or someone else's).

1. **From the local test copy only:** do the steps under "From the local test copy" first. They create the real app, whose id the build needs.
2. **Build.** `npm ci` if `node_modules/` is missing, then `npm run build` (without `BASE_PATH` set). If the build fails, explain it in plain words, fix it and build again. If the app shows different pages at different paths of its own (client-side routes), also make `dist/200.html` as a copy of `dist/index.html` with the Read and Write tools, so surge serves the app for those paths.
3. **Publish.** `npx --yes surge ./dist <name>.surge.sh`.
   - Refused because the name belongs to someone else ("You do not have permission…"): add a short suffix (e.g. `<name>-<4 random letters>`), publish again, and say the new address. The site URL is now that address.
   - It asks for a login or an email: the login lapsed. Stop and ask the user to run `! npx surge login --browser`, then publish again.
   - Can't reach surge (sandboxed session): ask the user to type the command with `!` in front, then carry on.
4. **Tell Bazaar the address.** One `apps_update` on the `appId` from `bazaar.json` with `addRedirectUris: ["<site URL>"]` (keep `http://localhost:<devPort>` so local testing still works) and `url: "<site URL>"`, because share links send people to the app's `url`. Use the address surge actually published. Check that the result lists it.
5. **Save it locally.** In `bazaar.json` set `"host": "surge"` and `"siteUrl": "<site URL>"`.
6. **Check the site.** `curl -s -o /dev/null -w '%{http_code}' <site URL>` should print `200`. If not, wait a few seconds and try again, up to about a minute.
7. **Hand over.** Give the link and ask the user to **open it and log in** to check that login works on the live site. Summarize in plain words:
   - the site is public, the data stays behind Bazaar login, and the Bazaar app now accepts logins from the live address and share links point there
   - updating it later: you rebuild and publish again when they say so (the live site doesn't change by itself)
   - **new surge account:** surge sent them an email; until they click the link in it, the site stops serving about 90 minutes after the first publish. (`npx surge verify` resends it.)
   - optional: they can keep the code safe and versioned on GitHub too, separately from hosting, if they want.

### Own domain

surge serves custom domains free, with HTTPS. Publish to the domain (`npx --yes surge ./dist <domain>`), have the user add the DNS record surge's docs give, and register `https://<domain>/` with Bazaar (redirect URI and `url`) as above. For details, read surge's agent docs: https://surge.sh/llms.txt (it points to https://surge.sh/docs/agents).

## From the local test copy (`devMode: "local"`, empty `appId`)

The app so far lives only on the test copy, a pretend Bazaar on this computer. Its test id (`local-…`) sits in `.env.development.local`, which only the local dev server reads; a production build never does. The live site needs a **real** Bazaar app.

Two kinds of Bazaar tools are loaded: the real one (`mcp__plugin_bazaar_bazaar__…`) and the test copy (`mcp__plugin_bazaar_bazaar-dev__…`, described "Test copy (local mock)"). **Deploying uses only the real one**, including `bazaar_whoami`.

- **Before asking:** check the real connection with the real `bazaar_whoami`. Not connected: use `bazaar:bazaar-connect` first, then come back. Note the user id it returns.
- **Owner-operated app** (the brief or the code uses `OWNER_ID`): on the test copy, the owner is the test "you". The live site needs the user's real Bazaar id instead.
- **In the question also say:**
  - you'll register the app on their real Bazaar account (so far it only exists on the test copy)
  - the test people and test data don't come along: the live app starts empty
  - on the live site everyone logs in with a real Bazaar account, and real people get in by being invited (a grant or a share link), not as the test people
- **After the yes**, before building:
  1. Real `apps_create` with the app's name, `url: "http://localhost:<devPort>"` and `redirectUris: ["http://localhost:<devPort>"]`. The live address is added after surge publishes it (step 4 of "After the yes"), so it's never registered before it exists.
  2. Write the real id it returns to `bazaar.json` `appId` (the build reads it from there). Never write a `local-…` id there. Leave `devMode: "local"` and `.env.development.local` as they are, so the test copy keeps working.
  3. Owner-operated: in `src/config.ts`, set `export const OWNER_ID: string = import.meta.env.VITE_OWNER_ID || "<real user id>";` (create the file if needed and make the code import `OWNER_ID` from it). The test copy keeps its test owner; the live site uses the real one.
  4. If the project is a git repo, check `git status --short` never lists `.env.development.local` or `.bazaar-dev/`; if it does, add them to `.gitignore`.
- **In the hand-over**, repeat in a line that the live app starts empty and that people join by invite. Owner-operated: offer to redo the owner's setup on the live app (groups, grants, starting data) with the console tools, after a yes.

## Already online (`siteUrl` or `pagesUrl` set)

- **On surge:** to update, say what changed, ask "Shall I publish the update?", and after the yes build (and `200.html` if the app uses it), publish to the same address and check it answers `200`.
- **On GitHub Pages:** changes go online with a push to `main`, after a yes ([references/github-pages.md](references/github-pages.md)).
  - **Shared address:** if the address is `https://<owner>.github.io/<repo>/` (not a custom domain), it shares its address with every other Pages site of that account. Say so in a line, and if the user reports wrong or missing data, being logged out, or has another Bazaar app on that account, name it as the likely cause. **Offer to move it to surge** (its own address, free). Moving, after a yes: publish to surge as above; `apps_update` with the new address in `addRedirectUris`, as `url`, and the old one in `removeRedirectUris`; set `host` and `siteUrl` in `bazaar.json` (remove `pagesUrl`); delete `.github/workflows/pages.yml`, so later pushes don't rebuild the old site (the code can stay on GitHub); check it answers `200`. Then tell them: their data is in Bazaar and isn't affected, everyone logs in once at the new address, and share links now point there. Say the old address still shows the last version but login no longer works there, and offer, as a separate yes, to switch it off (`gh api -X DELETE repos/<owner>/<repo>/pages`).
- **Login fails on the live site:** check `apps_get`: is the site URL among the redirect URIs (with the trailing slash; one missing only the final slash also matches, but not another path, `http`, or another host), and is `url` set to it? Fix with `apps_update`, or use `bazaar:bazaar-debug`.

## Red flags: stop

| Thought | Reality |
|---|---|
| "They asked to put it online, that's consent" | The request isn't a yes to publishing. Say what becomes public, ask, and wait. |
| "'Hmm, let me think' / 'maybe' / 'sounds ok?'" | That isn't a yes. Nothing gets built for publishing, published, registered or created. |
| "GitHub Pages is the usual place" | Two Bazaar apps under one `<owner>.github.io` clobber each other's logins. surge unless they ask for Pages. |
| "I'll ask for their surge password / a token to save them a step" | Never. They run `! npx surge login --browser`. Same for GitHub: `! gh auth login`. |
| "`https://<name>.surge.sh` is close enough" | Register `https://<name>.surge.sh/` as the site URL, and the address actually published if the name changed. |
| "Redirect URI added, done" | Also set the app `url`, or share links point at localhost. |
| "I'll register the live address first, then publish" | Publish first, then register the address surge actually used. A failed build or a taken name must not leave the app pointing elsewhere. |
| "`cp dist/index.html dist/200.html && …`" | Commands one at a time; make `200.html` with Read and Write, and only if the app has its own paths. |
| "I'll register the real Bazaar app now, the deploy needs it anyway" | Local mode: the real `apps_create` waits for the yes, like publishing. |
| "The `local-…` id works, put it in `appId`" | That id exists only on this computer. `appId` gets the real id from the real `apps_create`. |
| "The test people will be on the live site" | Test people and data stay on the test copy. Say so; real people join by invite. |
| "Moving hosts loses their data" | The data is in Bazaar. People log in again once at the new address. |
