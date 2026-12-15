# Putting a Bazaar app on GitHub Pages

Use this only when the user asks for GitHub Pages (or a GitHub repo for the site), or the app is already on it (`host: "github-pages"`, or `pagesUrl` set). The default host is surge.sh (the skill's main page).

The site is built by a GitHub Actions workflow on every push to `main`. **Creating the GitHub repo, pushing and turning on Pages all need an explicit yes in this conversation**, as described in the skill's main page.

## The shared address problem

Every GitHub Pages project site of one account lives at the **same address** (`https://<owner>.github.io`, then `/<repo>/`). Browsers keep a site's saved logins per address, and Bazaar apps save theirs under the same names. So **two Bazaar apps under one `<owner>.github.io` overwrite each other's login**: one app can end up showing the other app's data, or "losing" its own, and people get logged out. Apps on one address can also read each other's logins.

So, before asking (section 1), check and say:
- Does this account already have, or intend to make, another Bazaar app on `<owner>.github.io`? (Look for other `bazaar.json` projects the user mentions; if unsure, ask in the same question.)
- If yes or unsure: recommend surge.sh instead (each app gets its own address, free), or a **custom domain** for this site (e.g. `dinner.example.com`), which GitHub Pages supports: https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site. With a custom domain, the site URL is `https://<that domain>/` and the base path is `/`.
- If they still want plain `<owner>.github.io/<repo>/`, go ahead and note the risk in the hand-over.

## 0. Checks, without changing anything

1. **Ready to build on GitHub?** The workflow runs `npm ci` then `npm run build`, so it needs `package.json` with a `build` script, a committed `package-lock.json`, and `vite.config.ts` that sets `base: process.env.BASE_PATH ?? "/"`. If `base` is missing or hard-coded, fix it (it's the cause of a blank page on Pages). If `node_modules/` exists, run `npm run build` once as a check.
2. **GitHub login.** Run `gh auth status`.
   - Logged in: note the account. Get the owner name with `gh api user --jq .login`.
   - `gh` reports not logged in: ask the user to type `! gh auth login` in this chat box (the `!` runs it on their computer), then pick "GitHub.com" and "Login with a web browser". Wait for them. **Never ask for a GitHub password or token, and never run the login yourself with a token.**
   - `gh: command not found`: GitHub's command-line tool isn't installed. Explain that publishing to GitHub needs a one-time install from https://cli.github.com (on a Mac with Homebrew: `brew install gh`), then the login above, and that surge.sh needs neither. Stop here until they choose.
3. **Git and remote.** Run `git status --short` and `git remote -v`.
   - Not a git repo yet: fine. You'll run `git init -b main` after the yes.
   - No `origin`: you'll create a new repo.
   - `origin` is `github.com/<owner>/<repo>` with the user's own login as owner: check `gh repo view <owner>/<repo> --json visibility`. If it exists, reuse it and state its visibility in the question. If it's "not found", the remote was set up but the repo was never created, so create it under that name.
   - `origin` belongs to someone else (for example a cloned template): don't push there. Offer a new repo under the user's account in the question.
   - If the repo to reuse is **private**, do the free-account check below before asking.
4. **Pick the repo name.** Use `package.json` `name`, or the app's name in lowercase with hyphens. Exception: a repo named `<owner>.github.io` is the user's personal site and is served at the root (see "User site" below).
5. **The site URL** is `https://<owner>.github.io/<repo>/`: owner in lowercase, repo exactly as named. **Register it with the trailing slash**: the app builds its login return address as `window.location.origin + import.meta.env.BASE_URL`, which on Pages is exactly that string. Bazaar also accepts a registered URL that lacks only that final slash, but a missing `/<repo>/`, `http` instead of `https`, a different case or another host never matches, and the login is refused.

**Private on a free GitHub account.** Whenever the repo will be private (chosen or reused), check the account:
`gh api user --jq .plan.name`
If it's `free`, say Pages won't work on a private repo with this account, and offer public, or upgrading first.

## 1. Ask once, then stop

Say in one message:
- what will happen: a new GitHub repo `<owner>/<repo>` (or the existing one), the code pushed to it, and GitHub Pages switched on. The app will then be at the site URL.
- the shared address note above, when it applies.
- **what becomes public:** the website is public on the internet either way. Anyone with the link can open it, but they must log in to Bazaar to see any data, and they only see what has been shared with them. A **public** repo also lets anyone read the code. A **private** repo keeps the code hidden, but **GitHub Pages on a private repo needs a paid GitHub account** (Pro, Team or Enterprise).
- **what else a public repo shows:** everything committed, including `docs/brief.md` and the mockups in `docs/design/` (they may name real people), and, in an owner-operated app, the owner's Bazaar user id in `src/config.ts` (an id, not a password). Offer to leave `docs/` out of the public repo (add it to `.gitignore`) if they prefer.
- your recommendation (public, unless the code holds something they don't want seen; there are no passwords in it).
- one question: **"Public or private, and shall I go ahead?"**

Then **stop and wait**. What counts as a yes:
- **Yes:** the visibility and a go-ahead together ("public is fine, go ahead", "private, yes do it"), or a plain "yes, go ahead" when only one option was left open.
- **Not yet:** a bare visibility answer ("private"). Confirm once: "Private it is. Shall I go ahead?"
- **No for now:** anything unclear. Don't publish (see the main page).

## 2. After the yes

Say each step in one line as you go. Run `git`, `gh` and `curl` as separate commands, not chained with other tools. If one command is refused by a permission setting, do that step another way (a file tool instead of a shell command) and continue. Stop only if `git` or `gh` itself is refused; then give the user the remaining commands to run with `!`.

Everything goes into **one commit and one push**, so there is exactly one deploy to wait for.

1. **Workflow file.** Read `pages.yml` from this skill's folder with the Read tool and create `.github/workflows/pages.yml` with the Write tool, unchanged (Write makes the folders; don't use `mkdir` or `cp`). For a user site or a custom domain, change its `BASE_PATH` line to `BASE_PATH: /`.
2. **Register the site URL with Bazaar.** (From the local test copy: do the steps in the main page's "From the local test copy" instead, then go on with 3.) Make one `apps_update` call on the `appId` from `bazaar.json` with `addRedirectUris: ["<site URL>"]` (keep `http://localhost:<devPort>`) and `url: "<site URL>"`. Check that the result lists it.
3. **Save it locally.** In `bazaar.json` set `"host": "github-pages"` and `"siteUrl": "<site URL>"`.
4. **Commit.** If it isn't a git repo yet, run `git init -b main`. Run `git status --short` and look at what would go public. If anything is unexpected, such as `.env` files, keys, credentials, exports of real data or big binaries, name it, leave it out (add it to `.gitignore`) and mention it. Leave `docs/` out too if the user asked. Then `git add` the app's files and commit ("Publish with GitHub Pages"). The workflow deploys from `main`. If the branch has another name, run `git branch -M main`.
5. **Create the repo, turn on Pages, then push.** Pages goes on before the push, so the first run can deploy.
   - Create, without pushing:
     - No remote yet: `gh repo create <repo> --public --source=. --remote=origin` (or `--private`).
     - `origin` set but the repo doesn't exist: `gh repo create <owner>/<repo> --public` (no `--source`).
     - Existing repo: skip this step.
   - Pages with GitHub Actions as the source: `gh api -X POST repos/<owner>/<repo>/pages -f build_type=workflow`. A **409** ("already enabled") is fine.
   - Custom domain: `gh api -X PUT repos/<owner>/<repo>/pages -f cname=<domain>`, and tell the user the DNS record to add (GitHub's custom-domain page above).
   - Push: `git push origin main`.
   - If `git remote add` fails with "could not lock config file", or the push can't reach github.com, the session is sandboxed. Ask the user to type the command themselves with `!` in front (e.g. `! git push origin main`), then carry on.
6. **Wait for this commit's deploy.** Get the commit with `git rev-parse HEAD`. Then find its run: `gh run list --workflow pages.yml --commit <sha> --limit 1 --json databaseId --jq '.[0].databaseId'`. If it prints nothing or `null`, wait 5 seconds and try again, up to about 6 times. Then run `gh run watch <id> --exit-status` and tell the user it usually takes one to three minutes.
   - Always watch the run for the commit you just pushed. An older run marked **cancelled** is normal (a newer push replaced it).
   - No run for this commit after the retries: check that Actions is enabled (`gh api repos/<owner>/<repo>/actions/permissions --jq .enabled`) and that `.github/workflows/pages.yml` is in the pushed commit (`git ls-tree -r HEAD --name-only`). Tell the user plainly what you found and how it gets fixed.
   - If *this* run fails, read `gh run view <id> --log-failed`, explain it in plain words, fix it, commit and push (the yes covers fixes to this deploy), and watch the new commit's run.
7. **Check the site.** `curl -s -o /dev/null -w '%{http_code}' <site URL>` should print `200`. A 404 just after the first deploy usually means GitHub is still publishing: wait about 30 seconds and retry, up to about 3 minutes.
8. **Hand over.** Give the link and ask the user to **open it and log in**. Summarize: repo `<owner>/<repo>` (public or private), every future push to `main` updates the site, the site is public and the data stays behind Bazaar login, the Bazaar app accepts logins from the live address and share links point there. If it's a plain `<owner>.github.io/<repo>/` address, repeat in a line that a second Bazaar app on that address would clash.

## User site (`<owner>.github.io`)

A repo named exactly `<owner>.github.io` is served at `https://<owner>.github.io/`. Set `BASE_PATH: /` in the workflow and use `https://<owner>.github.io/` as the site URL. It still shares its address with the account's other Pages sites. Only use this name if the user asks for their personal site.

## Already on GitHub Pages

Changes go online with a push to `main`, which needs the user's yes. Login failing on the live site: check `apps_get` for the site URL in the redirect URIs (with the trailing slash) and as `url`; fix with `apps_update`, or use `bazaar:bazaar-debug`.
