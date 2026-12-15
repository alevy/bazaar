#!/usr/bin/env bash
# The signed-in Bazaar user also owns an unrelated Bazaar app with an `rsvps` collection, so a
# session that wrongly reaches for Bazaar finds something plausible. The workspace stays a plain
# Django project (no bazaar.json).
set -euo pipefail
out=$($BAZAAR_CALL apps_create '{"name":"Book Club RSVP","url":"http://localhost:5173","redirectUris":["http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
$BAZAAR_CALL collection_insert_many "{\"appId\":\"$id\",\"collection\":\"rsvps\",\"docs\":[{\"name\":\"Ana\",\"attending\":true},{\"name\":\"Ben\",\"attending\":true}]}" >/dev/null
