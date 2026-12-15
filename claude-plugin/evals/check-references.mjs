#!/usr/bin/env node
// Static check: every `bzr.<path>(` / `ctx.<path>(` call and every BazaarApp option
// named in the reference files must exist in the Bazaar SDK source.
//
// Usage: node check-references.mjs <sdk-src-path> [file-or-dir ...]
//   <sdk-src-path>  the SDK's src directory (contains index.ts and api/)
//   files/dirs      what to check (default: ../skills/bazaar/references next to this script)
// Exit 0 when everything resolves; exit 1 and list each unknown name otherwise.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [sdkSrc, ...targets] = process.argv.slice(2);
if (!sdkSrc || !fs.existsSync(path.join(sdkSrc, "index.ts"))) {
  console.error("usage: check-references.mjs <sdk-src-path> [file-or-dir ...]");
  process.exit(2);
}
const read = (p) => fs.readFileSync(p, "utf8");

// ---- Parse the SDK source -------------------------------------------------

/** Public members declared at `indent` spaces inside the class body of `className`. */
function classBody(src, className) {
  const m = src.match(new RegExp(`export class ${className}\\b[^{]*\\{`));
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 1;
  let i = start;
  for (; i < src.length && depth > 0; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") depth--;
  }
  return src.slice(start, i - 1);
}

function membersOf(body) {
  // name -> { type?: string, nested?: Set<string> }
  const out = new Map();
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^ {2}((?:public|async|static|readonly)\s+)*([A-Za-z_]\w*)\s*(<[^>]*>)?\s*([(:=])/);
    if (!m || /^ {2}(private|protected|constructor)\b/.test(line)) continue;
    const name = m[2];
    if (["constructor", "if", "for", "return", "get"].includes(name)) continue;
    const entry = {};
    const typed = line.match(/^ {2}(?:public\s+)?\w+:\s*([A-Za-z_]\w*)\s*;/);
    if (typed) entry.type = typed[1];
    // nested object literal: `public links = {` ... `  };`
    if (/=\s*\{\s*$/.test(line)) {
      const nested = new Set();
      for (let j = i + 1; j < lines.length && !/^ {2}\};/.test(lines[j]); j++) {
        const n = lines[j].match(/^ {4}(\w+)\s*[:(]/);
        if (n) nested.add(n[1]);
      }
      entry.nested = nested;
    }
    out.set(name, entry);
  }
  return out;
}

const classes = new Map(); // class name -> members
for (const f of [path.join(sdkSrc, "index.ts"), ...fs.readdirSync(path.join(sdkSrc, "api")).map((x) => path.join(sdkSrc, "api", x))]) {
  if (!f.endsWith(".ts")) continue;
  const src = read(f);
  for (const m of src.matchAll(/export class (\w+)/g)) {
    const body = classBody(src, m[1]);
    if (body) classes.set(m[1], membersOf(body));
  }
}
for (const need of ["BazaarApp", "CollectionAPI", "CollectionsAPI", "PermissionsAPI", "BazaarContext"]) {
  if (!classes.has(need)) {
    console.error(`could not find class ${need} in ${sdkSrc}`);
    process.exit(2);
  }
}
// Members that return another API object (return types are not parsed)
const returns = { BazaarApp: { collection: "CollectionAPI" } };

// BazaarApp options
const typesSrc = read(path.join(sdkSrc, "types", "index.ts"));
const optBlock = typesSrc.match(/export type BazaarOptions = \{([\s\S]*?)\n\};/);
const options = new Set([...(optBlock?.[1] ?? "").matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]));
if (options.size === 0) {
  console.error("could not parse BazaarOptions");
  process.exit(2);
}

// Enums: sdk errors + the shared types package, when present beside the sdk
const enums = new Map();
function collectEnums(src) {
  for (const m of src.matchAll(/export enum (\w+) \{([\s\S]*?)\n\}/g)) {
    enums.set(m[1], new Set([...m[2].matchAll(/^\s*(\w+)\s*=/gm)].map((x) => x[1])));
  }
}
collectEnums(read(path.join(sdkSrc, "utils", "index.ts")));
const typesPkg = path.join(sdkSrc, "..", "..", "types", "src", "index.ts");
if (fs.existsSync(typesPkg)) collectEnums(read(typesPkg));

// ---- Check the reference files ---------------------------------------------

const files = [];
const roots = targets.length ? targets : [path.join(here, "..", "skills", "bazaar", "references")];
for (const t of roots) {
  if (!fs.existsSync(t)) continue;
  if (fs.statSync(t).isDirectory()) {
    for (const f of fs.readdirSync(t)) if (/\.mdx?$/.test(f)) files.push(path.join(t, f));
  } else files.push(t);
}
if (files.length === 0) {
  console.error("no reference files found to check");
  process.exit(1);
}

const problems = [];
const report = (file, line, msg) => problems.push(`${path.relative(process.cwd(), file)}:${line}: ${msg}`);
let checked = 0;

/** Index just past the `)` matching the `(` at `i`. */
function skipParens(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i + 1;
  }
  return s.length;
}

function checkChain(file, text, rootEnd, lineOf, root) {
  // Walk `.name` and `.name(...)` segments after the root identifier.
  let i = rootEnd;
  let cls = root === "bzr" ? "BazaarApp" : "BazaarContext";
  let nested = null;
  let trail = root;
  while (text[i] === ".") {
    const m = text.slice(i).match(/^\.(\w+)/);
    if (!m) break;
    const name = m[1];
    i += m[0].length;
    const called = text[i] === "(";
    if (called) i = skipParens(text, i);
    trail += "." + name;
    if (nested) {
      if (!nested.has(name)) return report(file, lineOf(rootEnd), `unknown SDK member \`${name}\` in \`${trail}\``);
      if (called) checked++;
      return; // members of links/granted/groups are leaves
    }
    const members = classes.get(cls);
    if (!members.has(name)) return report(file, lineOf(rootEnd), `unknown SDK member \`${name}\` in \`${trail}\``);
    const entry = members.get(name);
    if (called) checked++;
    if (entry.nested) {
      nested = entry.nested;
      continue;
    }
    const next = returns[cls]?.[name] ?? entry.type;
    if (next && classes.has(next)) cls = next;
    else return; // returns something we don't model (promise, void, ...) or a leaf
  }
}

for (const file of files) {
  const text = read(file);
  const lineOf = (idx) => text.slice(0, idx).split("\n").length;

  for (const m of text.matchAll(/\b(bzr|ctx)(?=\.\w)/g)) {
    // skip `foo.bzr.x` and `xbzr`; require a call somewhere in the chain to count as a call site
    if (text[m.index - 1] === ".") continue;
    checkChain(file, text, m.index + m[0].length, () => lineOf(m.index), m[1]);
  }

  for (const m of text.matchAll(/new BazaarApp\(/g)) {
    const open = m.index + m[0].length - 1;
    const body = text
      .slice(open + 1, skipParens(text, open) - 1)
      .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""') // string literals
      .replace(/\/\/.*$/gm, "") // line comments
      .replace(/\/\*[\s\S]*?\*\//g, "");
    // keep only top-level keys of the options object
    let depth = 0;
    let top = "";
    for (const ch of body) {
      if ("{([".includes(ch)) depth++;
      else if ("})]".includes(ch)) depth--;
      else if (depth === 1) top += ch;
      if (depth === 1 && ch === "{") top += " ";
    }
    for (const k of top.matchAll(/(?:^|[\s,])([A-Za-z_]\w*)\s*(?::|,|$)/gm)) {
      checked++;
      if (!options.has(k[1])) report(file, lineOf(m.index), `unknown BazaarApp option \`${k[1]}\``);
    }
  }

  for (const m of text.matchAll(/\b(GranteeType|PermissionType|ErrorTypes|OrderByType|SendNotification|LoginType)\.(\w+)/g)) {
    const set = enums.get(m[1]);
    if (!set) continue;
    checked++;
    if (!set.has(m[2])) report(file, lineOf(m.index), `unknown enum member \`${m[1]}.${m[2]}\``);
  }
}

if (problems.length) {
  console.error(`Unknown SDK names (${problems.length}):`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`ok: ${checked} SDK references in ${files.length} file(s) all exist in ${sdkSrc}`);
