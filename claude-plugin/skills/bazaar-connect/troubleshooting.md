# Connect page troubleshooting

Always help with the page; never look for a way around it, and never take the token in chat.

| Problem | What to do |
|---|---|
| No browser window opened | Show the link again. They can copy it into the browser's address bar. |
| "Page isn't loading" / "can't reach this page" | The page runs on this computer and closes after about 5 minutes. Call `bazaar_connect` for a fresh link and show it. |
| Can't find where to copy the token | 1. Log in to Bazaar in the browser. 2. Press F12 (Mac: Option-Command-I) and click **Console**. 3. Type `copy(localStorage.token)` and press Enter. 4. Paste into the page's box. |
| Safari | First turn on the Develop menu (Settings > Advanced), then use Develop > Show JavaScript Console. |
| Firefox blocks pasting in the console | Type `allow pasting` first. If nothing gets copied, run `localStorage.token` and copy the printed value. |
| Token rejected | They may have copied only part of it, or be logged out. Log in again, copy again, use the fresh link. |
| Claude runs somewhere else (a cloud session, another computer) | The page lives on the machine Claude runs on, so their browser can't reach it. Say so plainly and suggest connecting from the Claude desktop app or Claude Code on their own computer. Offer terminal workarounds (such as port forwarding) only to a clearly technical user. |
