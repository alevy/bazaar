#!/usr/bin/env bash
# No brief, no app code: only a bazaar.json holding the dev mode the router recorded.
set -euo pipefail
rm -rf package.json index.html src
printf '%s\n' '{ "devMode": "local" }' > bazaar.json
