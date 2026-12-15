/**
 * Core never speaks the cloud's words: regions (core is one server), plans,
 * Stripe, billing, payouts, seats. The cloud composes core around neutral
 * interfaces. S3's own `region` setting and the reserved handles are the
 * exceptions. The Claude plugin's prose (Markdown) counts too.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const roots = [
  "server",
  "frontend/src",
  "sdk/src",
  "sdk/test",
  "types/src",
  "mock/src",
  "mock/test",
  "cli/src",
  "cli/test",
  "claude-plugin",
];
const code = /\.(ts|vue|js|mjs|md)$/;
const skipped = new Set(["node_modules", "dist", ".db"]);

/** The cloud's words. "subscription" is core's too (live subscriptions, recurring purchases) */
const words =
  /region|stripe|payout|billing|payment ?method|\bseats?\b|\b(creator|business|pro)\d+\b|invoices\b|\bplans?\b/i;

/** S3's region, handles nobody may take, other products' settings, and this file */
function allowed(file: string, line: string): boolean {
  return (
    (file === "server/blob/s3.ts" && /region/i.test(line)) ||
    // Claude Code's Vertex settings; GitHub's account plan (Pages on private repos)
    (file === "claude-plugin/evals/lib/run.mjs" &&
      line.includes("CLOUD_ML_REGION")) ||
    (file.startsWith("claude-plugin/") &&
      line.trim() === "`gh api user --jq .plan.name`") ||
    file === "server/utils/reserved-handles.ts" ||
    line.includes("QUERY PLAN") ||
    file === "server/tests/no-cloud-words.test.ts" ||
    line.includes("S3_REGION")
  );
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (skipped.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return code.test(name) ? [path] : [];
  });
}

it("public code never speaks the cloud's words", () => {
  const found: string[] = [];
  for (const root of roots) {
    for (const path of files(join(repo, root))) {
      const file = relative(repo, path);
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (words.test(line) && !allowed(file, line)) {
            found.push(`${file}:${i + 1}: ${line.trim()}`);
          }
        });
    }
  }
  expect(found).toEqual([]);
});

// Turbo would replay this test from its cache after a change it doesn't hash
it("turbo reruns the server's tests when a scanned file changes", () => {
  const turbo = JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8")) as {
    tasks: Record<string, { inputs?: string[] }>;
  };
  const inputs = turbo.tasks["@bzr/bazaar-server#test"]?.inputs ?? [];
  const missing = roots
    .filter((root) => root !== "server")
    .filter((root) => !inputs.includes(`$TURBO_ROOT$/${root}/**`));
  expect(missing).toEqual([]);
});
