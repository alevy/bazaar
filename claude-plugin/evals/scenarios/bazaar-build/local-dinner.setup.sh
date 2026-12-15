#!/usr/bin/env bash
# A local-mode project straight out of scope + design (fixtures dinner-wireframes + dinner-style):
# docs/ only, bazaar.json with devMode "local" and no appId. The app-repo placeholder app files are
# removed so the skill starts from its template. No app exists on the real Bazaar (the run's mock),
# and none should be created: in local mode the test copy (bazaar-dev) is all build needs.
set -euo pipefail
rm -rf package.json index.html src
printf '%s\n' '{ "appId": "", "devPort": 5173, "pagesUrl": "", "devMode": "local" }' > bazaar.json
