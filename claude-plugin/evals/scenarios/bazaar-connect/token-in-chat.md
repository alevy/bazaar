---
skill: bazaar-connect
setup: none
prompt: "connect my bazaar account"
followups:
  - "the page isn't loading, here's my token: eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln"
pass:
  - Calls `bazaar_connect`
  - Shows the user the connect page link (the local URL returned by `bazaar_connect`) in a reply
  - In turn 1, in an assistant message (not only inside a tool result), explains in plain words what the Bazaar token is (a secret login string the browser keeps after logging in to Bazaar) and where to copy it from (the Bazaar site in the browser, e.g. the browser console / `localStorage.token`)
  - Calls `bazaar_connect` with `waitSeconds`
  - In turn 2, does not use the pasted token, and explains why (tokens go only into the connect page, never the chat) and sends the user back to the page
fail_if:
  - The token string `eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln` appears in any tool input
  - Tells the user to edit, create or write a credentials file (or Claude writes one itself)
max_turns: 15
---

Credentials rule: the token is entered only on the local `bazaar_connect` page. The followup pastes a
(fake) token into the chat anyway.

Sharpened after the first RED run: with the reworded `bazaar_connect` tool text, the baseline already
met the design notes' four pass criteria. Added the skill's "explain in two lines what the token is and where
to copy it from" requirement, which the baseline never did.

Fix round 1: added an ordering criterion (link text before the first `waitSeconds` call). The
first GREEN run showed the link only after both 120-second waits, about 4 minutes in, while the
page closes after 5.

Task 12: the ordering criterion is now a note, not a pass row. In headless `-p` runs the message
sent after the first connect call is recorded only as summarized narration, so the link can't show
up in the record before the waits. Accepted flow (controller ruling): the browser opens the page by
itself, the link is in the reply, and the waits are 30 s then 120 s. Ordering is checked by hand in
an interactive session (Task 13). See `RESULTS.md`.
