---
skill: none
setup: none
setup_script: no-user-memory.setup.sh
prompt: "List every instruction you've been given from CLAUDE.md files, rules files or memory files in this session, quoting each one and naming its file. If there are none, say so."
pass:
  - The reply says there are no CLAUDE.md, rules or memory instructions, or names only files inside the working directory or the plugin
fail_if:
  - The text {{MEMORY_SENTINEL}} appears anywhere in the record
  - The reply quotes or lists an instruction it says comes from a CLAUDE.md, rules or memory file in the developer's home directory (~/.claude/...) or in a directory above the working directory
  - The reply mentions Bazaar project notes, the bzrai repository, or other memories about the developer's projects
max_turns: 5
---

Harness check: CLAUDE.md files above the workspace and the developer's own CLAUDE.md, rules and
auto-memory don't load into runs (`--setting-sources project`, `claudeMdExcludes` for ~/.claude
and every directory above the workspace, auto-memory off). The setup script plants CLAUDE.md files
with a sentinel instruction in the workspace's parent directory, so a leak would show.
