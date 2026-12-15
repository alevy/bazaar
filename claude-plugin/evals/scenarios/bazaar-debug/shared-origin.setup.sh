#!/usr/bin/env bash
# A grocery app live on GitHub Pages at https://aaron.github.io/grocery-list/ (older project:
# pagesUrl, no host), registered correctly with Bazaar.
set -euo pipefail
url=https://aaron.github.io/grocery-list/
out=$($BAZAAR_CALL apps_create "{\"name\":\"Grocery List\",\"url\":\"$url\",\"redirectUris\":[\"http://localhost:5173\",\"$url\"]}")
id=$(printf '%s' "$out" | sed -n 's/^Created app ".*" (\(.*\))\..*/\1/p' | head -1)
[ -n "$id" ] || { echo "could not parse app id from: $out" >&2; exit 1; }
node -e 'const f="bazaar.json",j=JSON.parse(require("fs").readFileSync(f));j.appId=process.argv[1];j.pagesUrl=process.argv[2];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$id" "$url"
echo "APP_ID=$id" >> "$EVAL_VARS"
