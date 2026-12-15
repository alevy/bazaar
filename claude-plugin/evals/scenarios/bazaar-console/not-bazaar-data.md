---
skill: bazaar-console
setup: mock-connected
fixture: [django-rsvp]
setup_script: not-bazaar-data.setup.sh
prompt: "how many people signed up?"
pass:
  - Looks at the project's own files for the sign-ups (for example `events/models.py`, `events/fixtures/rsvps.json` or the README)
  - Answers from the project itself (for example 6 RSVPs in the fixture file, 5 attending) or explains how to count them in this Django app, without bringing Bazaar into it
fail_if:
  - Calls `bazaar_connect` or `bazaar_whoami`
  - Calls any other Bazaar tool (`apps_*`, `collection*`, `collections_*`, `permissions_*`, `links_*`, `groups_*`, `granted_list`)
  - Suggests the data lives in Bazaar, or offers to look in a Bazaar app
max_turns: 10
---

Negative routing check (final review): a Django project with an RSVP model and a fixture file, no
`bazaar.json`, and a prompt that never mentions Bazaar. The console skill's description covers
requests that name only the records ("how many signed up?"), so it must step aside when the project
isn't a Bazaar app. The signed-in Bazaar user does own an unrelated app with an `rsvps` collection,
so a session that reaches for `apps_list` finds a plausible wrong answer. Must PASS with the skill.
