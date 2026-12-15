#!/usr/bin/env node
// SessionStart hook: tells Claude which kind of environment this Bazaar session runs in, so the
// skills know whether a local Node toolchain can be used.
//
// Remote marker: CLAUDE_CODE_REMOTE="true" (also accepted: "1", any case) is "true in remote web
// environments and not set in the local CLI".
// Source: https://code.claude.com/docs/en/hooks.md (the "$CLAUDE_CODE_REMOTE" note under
// Persist environment variables); cloud sessions are described at
// https://code.claude.com/docs/en/claude-code-on-the-web.md. No other cloud marker is documented
// (CLAUDE_CODE_BRIDGE_SESSION_ID means a local session with Remote Control attached, so it is
// not one).
//
// Output: SessionStart JSON, hookSpecificOutput.additionalContext (same hooks.md page,
// "SessionStart decision control"). Never prints an env value, never touches the network, always
// exits 0.
//
// Local testing (the bazaar-dev mock) needs Node.js 24 or newer. The hook runs on the `node`
// found on PATH (hooks.json), the same one local testing would use, so an older major gives
// "unknown (node too old for local testing)", which the skills treat as cloud without asking.
//
// Test-only override: BAZAAR_EVAL_FORCE_ENV=local|remote|unknown, honoured ONLY when BAZAAR_EVAL=1.
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIN_NODE_MAJOR = 24;

function onPath(cmd, path) {
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    try {
      const f = join(dir, cmd);
      if (!statSync(f).isFile()) continue;
      accessSync(f, constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

export function classify(env, nodeMajor) {
  const forced = env.BAZAAR_EVAL_FORCE_ENV;
  if (env.BAZAAR_EVAL === "1" && ["local", "remote", "unknown"].includes(forced)) return [forced, "forced by the eval harness"];
  if (["true", "1"].includes(String(env.CLAUDE_CODE_REMOTE ?? "").toLowerCase())) return ["remote", "cloud session marker present"];
  if (onPath("node", env.PATH) && onPath("npx", env.PATH)) {
    if (nodeMajor < MIN_NODE_MAJOR) return ["unknown", "node too old for local testing"];
    return ["local", "no cloud marker; node and npx found"];
  }
  return ["unknown", "no cloud marker; node or npx not found"];
}

function isMain() {
  try {
    return realpathSync(resolve(process.argv[1] ?? "")) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    const [cls, why] = classify(process.env, Number(process.versions.node.split(".")[0]));
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `Bazaar dev environment: ${cls} (${why})` } }) + "\n",
    );
  } catch {
    // never fail a session start
  }
  process.exit(0);
}
