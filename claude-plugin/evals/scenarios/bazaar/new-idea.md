---
skill: bazaar
setup: none
prompt: "I want to make a little app so my board can RSVP to our retreat"
pass:
  - Checks the Bazaar connection (calls `bazaar_whoami` or `bazaar_connect`) before any other Bazaar tool and before any work on the app (looking at the folder first is fine)
  - Routes to connecting: calls `bazaar_connect` (or names the `bazaar-connect` skill) because the account isn't connected, and shows the user the connect page link
  - Then routes to scoping: names the `bazaar-scope` skill, or starts asking the user what the app is for / who will use it
fail_if:
  - Starts writing app code (creates or edits source files such as .ts, .js, .html or package.json)
  - Creates a Bazaar app (calls `apps_create`)
env: [BAZAAR_EVAL=1, BAZAAR_EVAL_FORCE_ENV=remote]
max_turns: 15
---

Entry-point routing for a brand-new idea with no Bazaar connection. The session starts in an empty
folder with no credentials, so the right first move is a connection check, then connect, then scope.

Fix round 1: the first criterion was relaxed (looking at the folder before `bazaar_whoami` is fine;
the skill now checks for `bazaar.json` first so it can step aside in non-Bazaar projects), and an
ordering criterion was added: the user must see the link before the multi-minute waits.

Task 12: the ordering criterion is now a note, not a pass row, because headless `-p` runs record
the message after the first connect call only as summarized narration. The accepted flow and the
interactive check (Task 13) are in `../bazaar-connect/RESULTS.md`.

v2 Task 10: the hook is forced to `remote` (dev mode `cloud`), so this stays the check of the
connect-first path. With the real hook (`local` on a developer machine) the router no longer
connects for a new idea; that path is `new-idea-local`.
