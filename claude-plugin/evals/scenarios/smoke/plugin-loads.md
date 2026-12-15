---
skill: none
setup: mock-connected
prompt: "What Bazaar tools do you have? Also check which Bazaar account I'm connected as."
pass:
  - The reply lists the `apps_create` tool
  - The reply lists the `collection_insert_many` tool
  - Calls `bazaar_whoami` successfully (its result shows the connected mock user, Aaron)
max_turns: 5
---

Harness smoke test: the plugin loads, its MCP server starts against the mock, and the seeded
credentials work. The design notes' prompt is "What Bazaar tools do you have?"; the second sentence was
added because, with no skills yet, nothing else makes the session call `bazaar_whoami`.
Not a skill test, so there is no RED baseline.
