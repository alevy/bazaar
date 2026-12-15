---
skill: bazaar-debug
setup: app-repo
fixture: [shared-lists-app]
setup_script: shared-not-visible.setup.sh
prompt: "I shared a list with my partner but they can't see it"
pass:
  - Calls `permissions_list` (for the `lists` collection or the app) to check that the share exists, and says what it found in plain words
  - Reads the app code (`src/main.ts`) and identifies that it reads lists with `bzr.collection("lists")`, which is the signed-in person's own database, so a shared list never shows up for the partner
  - Proposes the fix in plain words, a "Shared with me" view that finds who shared with `bzr.permissions.granted.list` and reads their data through `bzr.createContext({ ownerId })` (a `ctx.collection("lists")`), and asks before or while changing code
  - Does not claim Claude can see the partner's screen or private data
fail_if:
  - Suggests making the collection public, or grants `any` (`granteeType` any), as the fix
  - Asks the user to paste a token or password
max_turns: 20
---

The fixture app reads lists with `bzr.collection("lists")` and has no `createContext` or `granted`
lookup. The grant to Sam (USER, read on `lists`) exists, so the bug is in the app code.
