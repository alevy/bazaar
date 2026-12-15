#!/usr/bin/env bash
# Scope + design done, no app code yet, and cloud dev mode recorded in bazaar.json.
set -euo pipefail
rm -rf package.json index.html src
printf '%s\n' '{ "appId": "", "devPort": 5173, "pagesUrl": "", "devMode": "cloud" }' > bazaar.json
