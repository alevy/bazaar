#!/usr/bin/env bash
# An app with a `lists` collection, shared with a second user (Sam, "partner") through a USER grant.
set -euo pipefail
out=$($BAZAAR_CALL apps_create '{"name":"Shared Lists","url":"http://localhost:5173","redirectUris":["http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id"
$BAZAAR_CALL collection_insert_many "{\"appId\":\"$id\",\"collection\":\"lists\",\"docs\":[{\"name\":\"Groceries\",\"items\":[\"milk\",\"eggs\"]}]}" >/dev/null
sam=$(curl -fsS -X POST "$BAZAAR_URL/api/v1/auth/dev-login" -H 'content-type: application/json' \
  -d '{"email":"sam@example.com","handle":"samlee","name":"Sam Lee"}')
sam_id=$(printf '%s' "$sam" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).user.id))')
[ -n "$sam_id" ] || { echo "no sam id" >&2; exit 1; }
$BAZAAR_CALL permissions_grant "{\"appId\":\"$id\",\"collection\":\"lists\",\"granteeType\":\"user\",\"granteeId\":\"$sam_id\",\"types\":[\"read\"]}" >/dev/null
{ echo "APP_ID=$id"; echo "SAM_ID=$sam_id"; } >> "$EVAL_VARS"
