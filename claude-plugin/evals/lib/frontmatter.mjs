// Minimal parser for scenario frontmatter (a small YAML subset, no dependencies).
// Supported:
//   key: scalar                 plain, "double-quoted" or 'single-quoted'
//   key: [a, "b, c", d]         flow list of scalars
//   key:                        block list of scalars
//     - item
//   key: |  /  key: >           block scalar (indented lines; | keeps newlines, > folds)
//   # comment lines
// A list item that starts with a quote but has text after the closing quote is kept verbatim,
// so criteria like `- "share" maps to X` work without escaping.

function scalar(raw) {
  const s = raw.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) {
    const inner = s.slice(1, -1);
    // Only unquote when the quote really spans the whole value.
    const q = s[0];
    const unescaped = q === '"' ? !/(^|[^\\])"/.test(inner) : !/(^|[^'])'(?!')/.test(inner);
    if (unescaped) {
      return q === '"'
        ? inner.replace(/\\(["\\nt])/g, (_, c) => ({ n: "\n", t: "\t" })[c] ?? c)
        : inner.replace(/''/g, "'");
    }
  }
  if (s === "~" || s === "null") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function flowList(raw) {
  const body = raw.trim().slice(1, -1);
  const items = [];
  let cur = "";
  let quote = null;
  for (const ch of body) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      items.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() !== "") items.push(cur);
  return items.map(scalar);
}

/** Split a Markdown file into { data, body }. Throws on malformed frontmatter. */
export function parseFrontmatter(text, where = "scenario") {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${where}: missing YAML frontmatter (--- ... ---)`);
  const lines = m[1].split(/\r?\n/);
  const data = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*(#.*)?$/.test(line)) {
      i++;
      continue;
    }
    const km = /^([A-Za-z_][A-Za-z0-9_]*):(?:[ \t]+(.*))?$/.exec(line);
    if (!km) throw new Error(`${where}: cannot parse frontmatter line ${i + 1}: ${line}`);
    const key = km[1];
    const rest = (km[2] ?? "").trim();
    if (key in data) throw new Error(`${where}: duplicate key "${key}"`);
    i++;
    if (rest === "|" || rest === ">") {
      const block = [];
      while (i < lines.length && (/^\s+\S/.test(lines[i]) || lines[i].trim() === "")) block.push(lines[i++]);
      while (block.length && block.at(-1).trim() === "") block.pop();
      const indent = Math.min(...block.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
      const stripped = block.map((l) => l.slice(indent));
      data[key] = rest === "|" ? stripped.join("\n") : stripped.join(" ").replace(/\s+/g, " ").trim();
    } else if (rest === "") {
      const items = [];
      while (i < lines.length && (/^\s*-(\s|$)/.test(lines[i]) || /^\s*(#.*)?$/.test(lines[i]))) {
        const im = /^\s*-\s?(.*)$/.exec(lines[i++]);
        if (im) items.push(scalar(im[1]));
      }
      data[key] = items;
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      data[key] = flowList(rest);
    } else {
      data[key] = scalar(rest);
    }
  }
  return { data, body: m[3] };
}
