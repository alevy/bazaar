---
name: bazaar-connect
description: Use when Bazaar isn't connected yet, a Bazaar tool says the connection is missing or expired, the user asks to connect or log in to Bazaar, has trouble with the token page, offers to paste or send a token in chat, or when a Bazaar app is about to be deployed and the publishing login (surge.sh, or GitHub for GitHub Pages) hasn't been checked.
---

# Connecting to Bazaar

The Bazaar tools act as the user through their Bazaar login token. The token works like a password, so it goes in exactly one place: the small page on this computer that `bazaar_connect` opens. **It never goes through the chat.**

## Connect: exact order

1. Call `bazaar_connect` with no arguments.
2. **Send the user a visible message now, before any other tool call.** Write it as normal reply text, not in your thinking: the user can't see your thinking, and the waits below take minutes while the page closes after about 5. The message holds the link from the result and, for a non-technical user, these two lines:
   > Bazaar needs your login token: a long secret string your browser keeps after you log in to Bazaar.
   > The page shows how to copy it (log in, open the browser's Console, type `copy(localStorage.token)`) and has a box to paste it into. It never goes through this chat.

3. Then call `bazaar_connect` with `waitSeconds: 30`: a short first wait, so the link reaches the user quickly. It returns as soon as the token arrives.
   - Still waiting after this short wait: if your message from step 2 isn't in the conversation yet, **send it now**, before the next call. Then wait with `waitSeconds: 120`.
   - `Connected as …`: say so in one line and go back to what the user was doing.
   - Still waiting after the 120-second wait: stop waiting (**at most two waits** in all). In reply text, say the page is still open, **write the full link out again** with the two lines from step 2 (they may not have seen them yet), and ask them to tell you when they've pasted the token. Then, in the same reply, go back to the skill that brought you here and continue: scope and design don't need Bazaar (for a new idea, ask your first question about the app).
   - Failed (token rejected, or the page timed out): the tool opened a new page. Show the new link as text first, then wait once more.
   - `checking`: call again after a moment.
4. When the user says they're done, call `bazaar_connect` to confirm.

## A token pasted in chat, or offered

Don't use it. Don't pass it to any tool, repeat it, save it, or ask for it. No Bazaar tool takes a token.

Say why, and what to do now:
> Please don't send your token here. The chat is kept in the conversation, and the token works like a password. It goes only into the connect page. Since this one has been shared, treat it as exposed: log out of cloud.bzr.dev and log back in to get a fresh one, and paste that into the page.

Then follow **Connect** again from step 1: a fresh link shown as text first, then the waits.

## The page won't work

In one reply: get a fresh link (`bazaar_connect`), show it, give the copy steps as a short numbered list (even if you gave them before), and ask what they see. For specific problems (no window, page not loading, Safari or Firefox, token rejected, Claude running elsewhere), see [troubleshooting.md](troubleshooting.md). Don't offer terminal workarounds to a non-technical user.

Never read, write or suggest editing anything under `~/.config/bazaar-mcp/`, and never suggest creating a credentials file by hand.

## Publishing login (only when deploy is next)

Check this only when the next step is publishing. The default host is surge.sh: run `npx --yes surge whoami < /dev/null`.
- It prints an email: logged in; name it in one line.
- Not logged in: ask the user to type `! npx surge login --browser` in this chat box (the `!` runs it on their computer). It opens their browser to sign in or make a free account with an email.
- `npx` can't reach the internet (sandboxed session): say publishing will need the user to run the surge commands with `!` themselves, and carry on.

Only when the app goes on GitHub Pages (the user asked for it, or it's already there), check GitHub instead. Run `gh auth status`:
- Logged in: name the GitHub account in one line.
- Not logged in: ask the user to type `! gh auth login` in this chat box (the `!` runs it on their computer) and pick "GitHub.com", then "Login with a web browser".
- `gh` not found: GitHub's command-line tool isn't installed. Don't send them to `gh auth login`. Explain that publishing needs this one-time install, point them to https://cli.github.com (Mac with Homebrew: `brew install gh`), and offer to continue the rest now and come back to it before publishing.

Never ask for a surge or GitHub password or token in chat.
