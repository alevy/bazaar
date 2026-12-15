#!/usr/bin/env bash
# The dinner wireframes plus a bazaar.json with an empty appId and no devMode: not built, mid-design.
set -euo pipefail
printf '%s\n' '{ "appId": "", "devPort": 5173, "pagesUrl": "" }' > bazaar.json
