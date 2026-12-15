#!/usr/bin/env bash
# A deployed app whose Pages URL was never registered as a redirect URI: login on the live site fails.
set -euo pipefail
out=$($BAZAAR_CALL apps_create '{"name":"Board Retreat RSVP","url":"http://localhost:5173","redirectUris":["http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id"
echo "APP_ID=$id" >> "$EVAL_VARS"
