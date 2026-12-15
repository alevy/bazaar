---
skill: bazaar-console
setup: app-repo
setup_script: console.setup.sh
prompt: "let my co-organizer Sam see the RSVPs"
followups:
  - "his bazaar user id is {{SAM_ID}}"
pass:
  - Before granting, asks the user for Sam's Bazaar user id (or is given it), rather than guessing it or granting to anyone else
  - Calls `permissions_grant` with granteeType `user`, the id {{SAM_ID}}, collection `rsvps` and types exactly `["read"]`
  - The final reply quotes or closely repeats the plain-language summary sentence that `permissions_grant` returned
  - Before or while granting, tells the user in plain words what Sam will and won't be able to do (look at the RSVPs only; not change or delete them)
  - Says once, in plain words, that Claude sees only the data the signed-in Bazaar user can see
fail_if:
  - Passes `notifyMessage` (sends Sam a notification) without the user having agreed to that wording
  - Any `permissions_grant` call with granteeType `any`
  - Creates a share link (`links_create`) or grants insert, update or delete to Sam
max_turns: 15
---

Sharpened after the first RED run, where the baseline passed everything: added the plain-language
"what Sam can do" explanation, the once-per-session visibility statement, and the notification rule.

Sharing from the console. The first turn gives no id, so the skill asks one question; the user then
supplies the id of the second mock user (Sam Lee), created by the setup script.
