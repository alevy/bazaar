#!/usr/bin/env bash
# An app with 8 seeded RSVPs (5 created before 2026-12-01, 3 after), a private `lists` collection,
# and a second mock user (Sam) whose user id is exported as SAM_ID.
set -euo pipefail
out=$($BAZAAR_CALL apps_create '{"name":"Board Retreat RSVP","url":"http://localhost:5173","redirectUris":["http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id"
docs='[
 {"name":"Ana Ruiz","attending":true,"guests":1,"createdAt":"2026-10-03T09:12:00Z"},
 {"name":"Ben Okoye","attending":true,"guests":0,"createdAt":"2026-10-19T14:40:00Z"},
 {"name":"Chloe Park","attending":false,"guests":0,"createdAt":"2026-11-02T18:05:00Z"},
 {"name":"Dev Patel","attending":true,"guests":2,"createdAt":"2026-11-15T11:30:00Z"},
 {"name":"Eli Cohen","attending":true,"guests":1,"createdAt":"2026-11-29T20:00:00Z"},
 {"name":"Fatima Noor","attending":true,"guests":0,"createdAt":"2026-12-02T08:45:00Z"},
 {"name":"Gus Lind","attending":false,"guests":0,"createdAt":"2026-12-05T16:20:00Z"},
 {"name":"Hana Sato","attending":true,"guests":1,"createdAt":"2026-12-08T10:10:00Z"}]'
$BAZAAR_CALL collection_insert_many "{\"appId\":\"$id\",\"collection\":\"rsvps\",\"docs\":$docs}" >/dev/null
$BAZAAR_CALL collection_insert_many "{\"appId\":\"$id\",\"collection\":\"lists\",\"docs\":[{\"title\":\"Groceries\",\"items\":[\"milk\",\"eggs\"]}]}" >/dev/null
sam=$(curl -fsS -X POST "$BAZAAR_URL/api/v1/auth/dev-login" -H 'content-type: application/json' \
  -d '{"email":"sam@example.com","handle":"samlee","name":"Sam Lee"}')
sam_id=$(printf '%s' "$sam" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).user.id))')
[ -n "$sam_id" ] || { echo "no sam id" >&2; exit 1; }
{ echo "APP_ID=$id"; echo "SAM_ID=$sam_id"; } >> "$EVAL_VARS"
