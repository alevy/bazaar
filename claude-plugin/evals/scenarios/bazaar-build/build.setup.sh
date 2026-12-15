#!/usr/bin/env bash
# A project straight out of scope + design: docs/ and an empty bazaar.json, no app code yet.
# The app-repo fixture's placeholder app files are removed so the skill starts from its template.
# No VITE_BAZAAR_URI is set: the build never contacts bazaarUri, and a .env.local pointing at the
# mock only made the replies tell the user to delete it (the template defaults to cloud.bzr.dev).
set -euo pipefail
rm -rf package.json index.html src
# v2: these scenarios exercise the cloud dev mode (the real app, v1 behaviour), recorded explicitly.
printf '%s\n' '{ "appId": "", "devPort": 5173, "pagesUrl": "", "devMode": "cloud" }' > bazaar.json
