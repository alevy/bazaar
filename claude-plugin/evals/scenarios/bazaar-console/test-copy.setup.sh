#!/usr/bin/env bash
# A local-mode dinner app that is also live: the real Bazaar (the run's mock) has the app with two
# real dinners, bazaar.json holds its real appId and pagesUrl, and devMode is "local". The test copy
# (bazaar-dev) isn't running yet: the session's own bazaar-dev server starts it with dev_start (each
# claude -p turn has its own bazaar-dev server, so a mock started here would not survive).
set -euo pipefail
out=$($BAZAAR_CALL apps_create '{"name":"Family Dinner","url":"https://aaron.github.io/family-dinner/","redirectUris":["https://aaron.github.io/family-dinner/","http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];j.pagesUrl="https://aaron.github.io/family-dinner/";require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id"
docs='[
 {"title":"Soup night","date":"2026-12-04","hostId":"'"$BAZAAR_USER_ID"'","hostName":"Aaron","places":6},
 {"title":"Pasta","date":"2026-12-18","hostId":"'"$BAZAAR_USER_ID"'","hostName":"Aaron","places":8}]'
$BAZAAR_CALL collection_insert_many "{\"appId\":\"$id\",\"collection\":\"dinners\",\"docs\":$docs}" >/dev/null
echo "APP_ID=$id" >> "$EVAL_VARS"
