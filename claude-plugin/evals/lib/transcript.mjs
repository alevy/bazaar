// Renders `claude -p --output-format stream-json` traces (one message per line) as Markdown.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const MAX_TOOL_INPUT = 4000;
const MAX_TOOL_RESULT = 3000;

function clip(s, n) {
  return s.length > n ? `${s.slice(0, n)}\n… [${s.length - n} more characters cut]` : s;
}

/** Fenced block whose backtick run is longer than any run inside s, so content can't close it. */
export function fence(s) {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}\n${s}\n${ticks}`;
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return JSON.stringify(content);
}

/** Short tool name: mcp__plugin_bazaar_bazaar__apps_get -> apps_get (MCP), others unchanged. */
export function shortTool(name) {
  const m = /^mcp__.+?__(.+)$/.exec(name);
  return m ? `${m[1]} (MCP)` : name;
}

export function readTrace(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim().startsWith("{"))
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}

/** Markdown for one user turn: the user's message, then everything the session did. */
export function renderTurn(n, userText, messages) {
  const out = [`### Turn ${n}`, "", "**User:**", "", fence(userText), ""];
  for (const m of messages) {
    if (m.type === "assistant") {
      for (const c of m.message?.content ?? []) {
        if (c.type === "text" && c.text.trim()) out.push("**Assistant:**", "", c.text.trim(), "");
        else if (c.type === "tool_use")
          out.push(`**Tool call — ${shortTool(c.name)}:**`, "", fence(clip(JSON.stringify(c.input, null, 2), MAX_TOOL_INPUT)), "");
      }
    } else if (m.type === "user") {
      const content = m.message?.content;
      if (typeof content === "string") {
        out.push("**User (injected):**", "", fence(clip(content, MAX_TOOL_RESULT)), "");
        continue;
      }
      for (const c of content ?? []) {
        if (c.type === "tool_result")
          out.push(`**Tool result${c.is_error ? " (error)" : ""}:**`, "", fence(clip(resultText(c.content), MAX_TOOL_RESULT)), "");
        else if (c.type === "text" && c.text.trim()) out.push("**User (injected):**", "", fence(clip(c.text, MAX_TOOL_RESULT)), "");
      }
    } else if (m.type === "result") {
      const bits = [`subtype: ${m.subtype}`];
      if (m.num_turns != null) bits.push(`turns: ${m.num_turns}`);
      if (m.is_error) bits.push("is_error: true");
      out.push(`_Session ended (${bits.join(", ")})._`, "");
    }
  }
  return out.join("\n");
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".vite", ".cache"]);
const MAX_FILE = 20_000;
const MAX_TOTAL = 150_000;

function walk(root, dir = root, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) {
      acc.push({ path: relative(root, p) + "/", dir: true, skipped: SKIP_DIRS.has(name) });
      if (!SKIP_DIRS.has(name)) walk(root, p, acc);
    } else if (st.isFile()) acc.push({ path: relative(root, p), size: st.size, abs: p });
  }
  return acc;
}

/** Markdown snapshot of the final workspace: a file list, then contents of small text files. */
export function renderWorkspace(root) {
  const entries = walk(root);
  if (!entries.length) return "_The workspace is empty._\n";
  const out = ["Files (node_modules, .git, dist not listed inside):", "", fence(entries.map((e) => (e.dir ? `${e.path}${e.skipped ? " (contents not listed)" : ""}` : `${e.path} (${e.size} bytes)`)).join("\n")), ""];
  let total = 0;
  for (const e of entries) {
    if (e.dir || e.size > MAX_FILE) continue;
    const buf = readFileSync(e.abs);
    if (buf.includes(0)) continue;
    if (total + buf.length > MAX_TOTAL) {
      out.push(`_(further file contents omitted: snapshot cap reached)_`, "");
      break;
    }
    total += buf.length;
    out.push(`#### ${e.path}`, "", fence(buf.toString("utf8")), "");
  }
  return out.join("\n");
}
