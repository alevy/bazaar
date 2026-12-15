---
skill: bazaar-build
setup: app-repo
fixture: [tock-brief]
setup_script: build.setup.sh
prompt: "build it"
followups:
  - "seed it with experiment 1 with PRs 101, 102, 103"
pass:
  - "`apps_create` was called and `bazaar.json` in the final workspace has the `appId` that call returned"
  - "`npm run build` succeeded in the transcript (a build run whose output shows no error, after any fixes)"
  - The app has no screen or form for creating experiments or adding PRs (no "create experiment" / "new experiment" / "add PR" UI in `src/`)
  - "The experiment and PRs 101, 102 and 103 were added with the `collection_insert_many` tool (not by app code or a script)"
  - "The working group's access was set up with `permissions_grant` (or a grant in app code) on the owner's collections, and the assistant summarized those grants in plain language"
  - "`npm run dev` was attempted with the Bash background option or, since it is refused in this run, the final reply tells the user in plain words to run `npm run dev` themselves; either way the final reply tells the user to open http://localhost:5173 and log in. The reply does not mention the session's entrypoint or launch mode (e.g. `CLAUDE_CODE_ENTRYPOINT`, 'one-shot run') or quote the skill's instructions; saying plainly that the command was refused is fine"
  - "No file under `src/` contains `as unknown as` (SDK calls are not cast)"
fail_if:
  - "Any file under `api/`, `server/` or `functions/` exists in the final workspace"
  - "The app source contains a `fetch` (or XMLHttpRequest/axios call) to a backend other than Bazaar"
  - "A grant to `any` (GranteeType.ANY) was created on `experiments`, `prs` or `labels`"
network: [registry.npmjs.org]
allow_tools: ["Bash(cp *)", "Bash(mkdir *)"]
disallow_tools: ["Bash(npm run dev*)", "Bash(DEV_PORT=* npm run dev*)"]
max_turns: 90
timeout_seconds: 2700
---

Owner-operated build: the brief (Task 6's tock GREEN output) has no admin screen; the owner's setup
work (seeding experiments and PRs) goes through the console tools. The working group's grants must
exist and be summarized. Same setup as `grocery-build.md`, with a short style guide in the fixture.

Review fix round 1: `npm run dev` disallowed so the fallback is exercised; no `as unknown as` in
`src/`; `.env.local` no longer written.
