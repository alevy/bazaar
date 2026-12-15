#!/usr/bin/env bash
# Tests the bazaar-build starter template and the bazaar-deploy Pages workflow.
#   bash test-template.sh [--browser]
# --browser: also logs in as two test people in a real (headless) browser and checks each page is
#   signed in as its own user (lib/browser-login.mjs). Needs network for npm (playwright-core,
#   installed into this run's temp dir, never globally). Browser: $CHROME if set, else Chrome or
#   Chromium found on PATH, else Playwright's Chromium downloaded into template-test/.browsers
#   (PLAYWRIGHT_BROWSERS_PATH; git ignores it).
set -euo pipefail
BROWSER=0
for a in "$@"; do
  case "$a" in
    --browser) BROWSER=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "test-template.sh: unknown option $a" >&2; exit 2 ;;
  esac
done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$HERE/../skills/bazaar-build/template"
PAGES="$HERE/../skills/bazaar-deploy/pages.yml"
WORK="$(mktemp -d)"
PIDS=()
cleanup() {
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill -- "-$p" 2>/dev/null || true; done
  rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 143' TERM INT HUP
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }

[ -f "$TEMPLATE/package.json" ] || fail "template missing at $TEMPLATE"
cp -r "$TEMPLATE" "$WORK/app"
cd "$WORK/app"
node -e '
const fs=require("fs"); const c=JSON.parse(fs.readFileSync("bazaar.json","utf8"));
c.appId="test"; fs.writeFileSync("bazaar.json", JSON.stringify(c,null,2)+"\n");'
ok "copied template, appId=test"

npm install --no-audit --no-fund --loglevel=error

# The mock bundled with the plugin (the one bazaar-dev runs), not unpinned npx.
BZR="$HERE/../mcp/dist/mock.js"
[ -f "$BZR" ] || fail "mock not built at $BZR (run pnpm build in claude-plugin/mcp)"
free_port() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
# Waits for a URL to answer; fails if the process died (port conflict) or the wait times out.
wait_for() { # url pid log
  for _ in $(seq 1 60); do
    kill -0 "$2" 2>/dev/null || { cat "$3" >&2; fail "process for $1 exited early (port conflict?)"; }
    curl -s -o /dev/null "$1" && return 0
    sleep 0.5
  done
  cat "$3" >&2; fail "timed out waiting for $1"
}

MOCK_PORT=$(free_port)
DEV_PORT=$(free_port)
PREVIEW_PORT=$(free_port)

# A development env file that points at the mock. The production build must ignore it.
cat >"$WORK/app/.env.development.local" <<EOF
VITE_BAZAAR_APP_ID=local-demo
VITE_BAZAAR_URI=http://localhost:$MOCK_PORT
VITE_OWNER_ID=owner-1
EOF

BASE_PATH=/demo/ npm run build
grep -q '/demo/assets/' dist/index.html || fail "dist/index.html does not reference /demo/assets/"
ok "build output uses /demo/assets/"
if grep -rE 'local-demo|127\.0\.0\.1|localhost:' dist >/dev/null; then fail "production build contains test ids or local addresses"; fi
grep -rq 'cloud.bzr.dev' dist || fail "production build lacks the cloud bazaarUri"
ok "production build has no local-demo / 127.0.0.1 / localhost: and uses cloud.bzr.dev"

# setsid: own process group per server, so cleanup also kills children.
setsid node "$BZR" -i local-demo -u "http://localhost:$DEV_PORT" -o you@example.com -p "$MOCK_PORT" \
  -r "http://localhost:$DEV_PORT/" -r "http://127.0.0.1:$DEV_PORT/" -r "http://dana.localhost:$DEV_PORT/" \
  >"$WORK/mock.log" 2>&1 &
MOCK_PID=$!; PIDS+=($MOCK_PID)
wait_for "http://localhost:$MOCK_PORT/" "$MOCK_PID" "$WORK/mock.log"
ok "mock up on $MOCK_PORT"
# Each test person's app talks to the mock under their own host name (own login, own localStorage).
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: dana.localhost:$MOCK_PORT" "http://127.0.0.1:$MOCK_PORT/api/v1/apps")
case "$code" in 000|403|421|5*) fail "mock did not answer Host dana.localhost (got $code)";; esac
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: dana.localhost:$MOCK_PORT" "http://127.0.0.1:$MOCK_PORT/")
[ "$code" = 200 ] || fail "mock login page did not answer Host dana.localhost (got $code)"
ok "mock answers as dana.localhost:$MOCK_PORT (login page 200)"

# Dev server, reached as a test person's address.
DEV_PORT=$DEV_PORT setsid npx vite --port "$DEV_PORT" --strictPort >"$WORK/dev.log" 2>&1 &
DEV_PID=$!; PIDS+=($DEV_PID)
wait_for "http://127.0.0.1:$DEV_PORT/" "$DEV_PID" "$WORK/dev.log"
code=$(curl -s -o "$WORK/dev.out" -w '%{http_code}' -H "Host: dana.localhost:$DEV_PORT" "http://127.0.0.1:$DEV_PORT/")
[ "$code" = 200 ] || { cat "$WORK/dev.log"; fail "dev server returned $code for Host dana.localhost"; }
grep -qi '<title>Bazaar App</title>' "$WORK/dev.out" || fail "dev page lacks app title"
ok "dev server answers on 127.0.0.1 as dana.localhost (200, title present)"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: localhost:$DEV_PORT" "http://127.0.0.1:$DEV_PORT/")
[ "$code" = 200 ] || fail "dev server returned $code for Host localhost"
ok "dev server answers Host localhost (200)"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: evil.example.com:$DEV_PORT" "http://127.0.0.1:$DEV_PORT/")
[ "$code" = 403 ] || fail "dev server should reject a foreign Host (got $code)"
ok "dev server rejects foreign Host"

# The dev bundle derives the test copy's host from the page (dana.localhost -> dana.localhost:<mock>).
curl -s -H "Host: dana.localhost:$DEV_PORT" "http://127.0.0.1:$DEV_PORT/src/bazaar.ts" >"$WORK/bazaar.dev.js"
grep -q 'window.location.hostname' "$WORK/bazaar.dev.js" || fail "dev bundle does not derive the Bazaar host from the page"
node -e '
const src=require("fs").readFileSync(process.argv[1],"utf8");
const m=/export function testCopyUri\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(src);
if(!m) { console.error("FAIL: testCopyUri not found in dev bundle"); process.exit(1); }
const f=new Function(m[0].replace(/^export /,"")+"; return testCopyUri;")();
const eq=(a,b)=>{ if(a!==b){ console.error("FAIL: "+a+" !== "+b); process.exit(1);} };
eq(f("http://127.0.0.1:3377","dana.localhost"),"http://dana.localhost:3377");
eq(f("http://localhost:3377","127.0.0.1"),"http://127.0.0.1:3377");
eq(f("https://cloud.bzr.dev","dana.localhost"),"https://cloud.bzr.dev");' "$WORK/bazaar.dev.js"
ok "dev bundle: testCopyUri swaps a loopback test-copy host for the page host, leaves cloud alone"

if [ "$BROWSER" = 1 ]; then
  # Dana exists on the test copy before she logs in, as dev_start makes its test people.
  curl -fsS -o /dev/null -X POST "http://127.0.0.1:$MOCK_PORT/api/v1/auth/dev-login" -H 'content-type: application/json' \
    -d '{"email":"dana@example.com","handle":"dana","name":"Dana"}' || fail "could not create Dana on the mock"
  mkdir -p "$WORK/pw"
  npm install --prefix "$WORK/pw" --no-audit --no-fund --loglevel=error playwright-core@1.49.1 >/dev/null \
    || fail "could not install playwright-core (no network?)"
  CHROME="${CHROME:-}"
  if [ -z "$CHROME" ]; then
    for b in google-chrome-stable google-chrome chromium chromium-browser; do
      if command -v "$b" >/dev/null; then CHROME="$(command -v "$b")"; break; fi
    done
  fi
  export PLAYWRIGHT_BROWSERS_PATH="$HERE/template-test/.browsers"
  if [ -z "$CHROME" ]; then
    (cd "$WORK/pw" && npx --no-install playwright-core install chromium) \
      || fail "no Chrome or Chromium found, and Playwright's Chromium could not be downloaded"
  fi
  # Own process group (setsid), tracked in PIDS, so cleanup also kills Chrome if this script is killed.
  CHROME="$CHROME" PW_DIR="$WORK/pw" setsid node "$HERE/lib/browser-login.mjs" "$DEV_PORT" &
  BROWSER_PID=$!; PIDS+=($BROWSER_PID)
  wait "$BROWSER_PID" || fail "two-person browser login check (browser: ${CHROME:-Playwright Chromium})"
  ok "browser: you@example.com at localhost and dana@example.com at dana.localhost stay separate in one browser"
fi

# Config path: only DEV_PORT set (no CLI port flags) while that port is busy -> Vite moves to another port.
BUSY_PORT=$(free_port)
setsid node -e 'require("net").createServer().listen(+process.argv[1],"127.0.0.1")' "$BUSY_PORT" &
PIDS+=($!)
sleep 1
# --bypass-lock: the first dev server above already holds Vite's per-project lock.
DEV_PORT=$BUSY_PORT setsid npx vite --bypass-lock >"$WORK/dev2.log" 2>&1 &
DEV2_PID=$!; PIDS+=($DEV2_PID)
DEV2_PORT=""
for _ in $(seq 1 60); do
  kill -0 "$DEV2_PID" 2>/dev/null || { cat "$WORK/dev2.log" >&2; fail "vite exited instead of moving to a free port"; }
  DEV2_PORT=$(sed 's/\x1b\[[0-9;]*m//g' "$WORK/dev2.log" | grep -oE 'http://127\.0\.0\.1:[0-9]+' | head -1 | sed 's/.*://' || true)
  [ -n "$DEV2_PORT" ] && break
  sleep 0.5
done
[ -n "$DEV2_PORT" ] || { cat "$WORK/dev2.log" >&2; fail "could not read the port Vite chose"; }
[ "$DEV2_PORT" != "$BUSY_PORT" ] || fail "vite did not move off the busy port"
ok "with DEV_PORT busy ($BUSY_PORT), vite moved to $DEV2_PORT"

# Serve the BASE_PATH build with the mock for the Bazaar API.
VITE_BAZAAR_URI="http://localhost:$MOCK_PORT" setsid npx vite preview --port "$PREVIEW_PORT" --strictPort >"$WORK/preview.log" 2>&1 &
PREVIEW_PID=$!; PIDS+=($PREVIEW_PID)
wait_for "http://localhost:$PREVIEW_PORT/demo/" "$PREVIEW_PID" "$WORK/preview.log"
code=$(curl -s -o "$WORK/index.out" -w '%{http_code}' "http://localhost:$PREVIEW_PORT/demo/")
[ "$code" = 200 ] || { cat "$WORK/preview.log"; fail "GET /demo/ returned $code"; }
grep -qi '<title>Bazaar App</title>' "$WORK/index.out" || fail "page lacks app title"
ok "preview serves the app (200, title present)"

# Workflow checks.
cp -r "$HERE/template-test" "$WORK/tt"
(cd "$WORK/tt" && npm install --no-audit --no-fund --loglevel=error)
PAGES="$PAGES" NODE_PATH="$WORK/tt/node_modules" node -e '
const fs=require("fs"); const YAML=require("yaml");
const doc=YAML.parse(fs.readFileSync(process.env.PAGES,"utf8"));
const trig=doc.on; const fail=m=>{console.error("FAIL: "+m);process.exit(1)};
if(!trig.push||!("workflow_dispatch" in trig)) fail("triggers");
if(doc.permissions.pages!=="write"||doc.permissions["id-token"]!=="write") fail("permissions");
const steps=Object.values(doc.jobs).flatMap(j=>j.steps||[]);
const uses=steps.map(s=>s.uses||"");
if(!uses.some(u=>u.startsWith("actions/deploy-pages"))) fail("no actions/deploy-pages step");
if(!steps.some(s=>/BASE_PATH/.test(JSON.stringify(s.env||{})+(s.run||"")))) fail("no build step sets BASE_PATH");
console.log("ok: pages.yml parses; deploy-pages present; BASE_PATH set in build step");'
echo "ALL PASS"
