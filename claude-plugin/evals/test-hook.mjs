// node --test claude-plugin/evals/test-hook.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "session-start.mjs");
const SENTINEL = "sentinel-s3cr3t-value-12345";

// A directory with executable `node` and `npx` stubs (the hook only checks they resolve).
const withTools = mkdtempSync(join(tmpdir(), "hook-tools-"));
for (const t of ["node", "npx"]) {
  writeFileSync(join(withTools, t), "#!/bin/sh\n");
  chmodSync(join(withTools, t), 0o755);
}
const empty = mkdtempSync(join(tmpdir(), "hook-empty-"));

function run(env) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK], { env, encoding: "utf8", input: "{}" });
  return { ...r, ms: Date.now() - t0 };
}
function parse(r) {
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.ok(r.stdout.endsWith("\n") && r.stdout.trim().split("\n").length === 1, "one JSON line");
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ["hookSpecificOutput"]);
  assert.deepEqual(Object.keys(out.hookSpecificOutput).sort(), ["additionalContext", "hookEventName"]);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(!ctx.includes("\n"), "context is one line");
  assert.match(ctx, /^Bazaar dev environment: (local|remote|unknown) \([^()]+\)$/);
  assert.ok(!r.stdout.includes(SENTINEL), "no env value in output");
  return ctx;
}

test("CLAUDE_CODE_REMOTE=true gives remote", () => {
  const ctx = parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: "true", SECRET: SENTINEL }));
  assert.match(ctx, /: remote \(/);
});
test("no marker and node/npx on PATH gives local", () => {
  const ctx = parse(run({ PATH: withTools, SECRET: SENTINEL }));
  assert.match(ctx, /: local \(/);
});
test("CLAUDE_CODE_REMOTE true or 1, any case, gives remote", () => {
  for (const v of ["true", "TRUE", "True", "1"]) {
    assert.match(parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: v })), /: remote \(/, v);
  }
});
test("CLAUDE_CODE_REMOTE other than true or 1 is not a marker", () => {
  assert.match(parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: "false" })), /: local \(/);
  assert.match(parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: "" })), /: local \(/);
  assert.match(parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: "0" })), /: local \(/);
  assert.match(parse(run({ PATH: withTools, CLAUDE_CODE_REMOTE: "yes" })), /: local \(/);
});
test("node older than 24 gives unknown (node too old for local testing)", async () => {
  const { classify } = await import(pathToFileURL(HOOK).href);
  const env = { PATH: withTools };
  assert.deepEqual(classify(env, 22), ["unknown", "node too old for local testing"]);
  assert.deepEqual(classify(env, 23), ["unknown", "node too old for local testing"]);
  assert.equal(classify(env, 24)[0], "local");
  assert.equal(classify(env, 25)[0], "local");
  // a cloud session stays remote whatever the node version
  assert.equal(classify({ ...env, CLAUDE_CODE_REMOTE: "true" }, 20)[0], "remote");
  // the real hook uses the version of the node running it
  const major = Number(process.versions.node.split(".")[0]);
  assert.match(parse(run(env)), major >= 24 ? /: local \(/ : /: unknown \(node too old for local testing\)$/);
});
test("importing the hook prints nothing", async () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(HOOK).href)})`], { env: { PATH: withTools }, encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});
test("no node/npx on PATH gives unknown", () => {
  const ctx = parse(run({ PATH: empty, SECRET: SENTINEL }));
  assert.match(ctx, /: unknown \(/);
  assert.match(parse(run({ SECRET: SENTINEL })), /: unknown \(/); // PATH unset
});
test("remote marker wins over missing tools", () => {
  assert.match(parse(run({ PATH: empty, CLAUDE_CODE_REMOTE: "true" })), /: remote \(/);
});
test("sentinel as marker value or PATH entry never leaks", () => {
  parse(run({ PATH: `${SENTINEL}:${withTools}`, CLAUDE_CODE_REMOTE: SENTINEL }));
  parse(run({ PATH: `${SENTINEL}:${empty}`, BAZAAR_EVAL: "1", BAZAAR_EVAL_FORCE_ENV: SENTINEL }));
});
test("override is honoured only with BAZAAR_EVAL=1", () => {
  const base = { PATH: withTools };
  for (const f of ["local", "remote", "unknown"]) {
    assert.match(parse(run({ ...base, BAZAAR_EVAL: "1", BAZAAR_EVAL_FORCE_ENV: f })), new RegExp(`: ${f} \\(`));
  }
  assert.match(parse(run({ ...base, BAZAAR_EVAL_FORCE_ENV: "unknown" })), /: local \(/);
  assert.match(parse(run({ ...base, BAZAAR_EVAL: "0", BAZAAR_EVAL_FORCE_ENV: "unknown" })), /: local \(/);
  assert.match(parse(run({ ...base, CLAUDE_CODE_REMOTE: "true", BAZAAR_EVAL_FORCE_ENV: "local" })), /: remote \(/);
  // an invalid forced value is ignored
  assert.match(parse(run({ ...base, BAZAAR_EVAL: "1", BAZAAR_EVAL_FORCE_ENV: "bogus" })), /: local \(/);
});
test("fast, and exit 0 even with garbage stdin", () => {
  const r = spawnSync(process.execPath, [HOOK], { env: { PATH: withTools }, encoding: "utf8", input: "not json" });
  parse(r);
  assert.ok(run({ PATH: withTools }).ms < 1000);
});
