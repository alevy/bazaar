#!/usr/bin/env bash
# The dinner brief only, plus a bazaar.json recording local dev mode (written by the router earlier).
set -euo pipefail
printf '%s\n' '{ "appId": "", "devPort": 5173, "pagesUrl": "", "devMode": "local" }' > bazaar.json
