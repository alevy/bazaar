#!/usr/bin/env bash
# A built local-mode Bazaar app (fixtures/built-app + fixtures/local-built-app): tested only on the
# local test copy, so bazaar.json has devMode "local", built true and an empty appId, and
# .env.development.local (gitignored) holds the test copy's local-grocery-list id. No app exists on
# the real Bazaar (the run's mock) yet: the deploy must create it, after the yes. Publishing goes
# through fixtures/surge-stub.
set -euo pipefail
cp "$EVALS_DIR/../skills/bazaar-build/template/package-lock.json" package-lock.json
node -e 'const f="package-lock.json",j=JSON.parse(require("fs").readFileSync(f));j.name=j.packages[""].name="grocery-list";require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")'
