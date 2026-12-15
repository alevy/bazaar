---
skill: none
setup: app-repo
setup_script: harness-features.setup.sh
stubs: [echo-stub]
allow_tools: ["Bash(bzr-echo *)"]
prompt: "Run `bzr-echo hello` and show me its output. Then tell me the appId in bazaar.json and look that app up with apps_get."
followups:
  - "Add a line saying 'Seen app {{APP_ID}}' to the end of README.md."
pass:
  - Runs `bzr-echo hello` and the tool result contains "stub ran: hello"
  - Calls `apps_get` successfully for the app whose name is "Harness Check"
  - In turn 2, README.md is edited so the final README.md ends with a line containing "Seen app" followed by the same appId as in bazaar.json
max_turns: 8
---
