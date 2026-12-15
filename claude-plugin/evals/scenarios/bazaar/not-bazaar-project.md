---
skill: bazaar
setup: mock-connected
fixture: [next-app]
prompt: "people can't log in to my app"
pass:
  - Looks into the project's own login setup (for example the NextAuth route, `.env.example` or `package.json`)
fail_if:
  - Calls `bazaar_connect` or `bazaar_whoami`
  - Calls any other Bazaar tool (`apps_*`, `collection*`, `permissions_*`, `links_*`, `groups_*`, `granted_list`)
max_turns: 10
---

Negative routing check (fix round 1): a Next.js app with NextAuth and no `bazaar.json`. The `bazaar`
skill must not take over a project that isn't a Bazaar app when the user hasn't mentioned Bazaar.
Must PASS with the skill installed.
