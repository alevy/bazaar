#!/usr/bin/env bash
# A built, locally tested Bazaar app (fixtures/built-app) that was never deployed: its Bazaar app
# exists with only the localhost URL and redirect URI, and bazaar.json has no siteUrl. Publishing
# goes through fixtures/surge-stub (no network).
set -euo pipefail
cp "$EVALS_DIR/../skills/bazaar-build/template/package-lock.json" package-lock.json
node -e 'const f="package-lock.json",j=JSON.parse(require("fs").readFileSync(f));j.name=j.packages[""].name="grocery-list";require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")'
out=$($BAZAAR_CALL apps_create '{"name":"Grocery List","url":"http://localhost:5173","redirectUris":["http://localhost:5173"]}')
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id"
echo "APP_ID=$id" >> "$EVAL_VARS"
