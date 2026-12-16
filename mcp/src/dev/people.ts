import { BazaarToolError } from "../errors.ts";

/** The user's own name among the test people. They own the test app. */
export const YOU = "you";
export const EMAIL_DOMAIN = "example.com";
/** Names for made-up test people, in order. */
export const DEFAULT_NAMES = ["Dana", "Sam", "Priya", "Lee", "Maya", "Omar"];

/**
 * The name, lowercased, without any "(role)" and with everything but a-z and 0-9 removed:
 * "Dana (host)" → "dana", "José" → "jose".
 */
export function slug(name: string): string {
  return name
    .replace(/\([^)]*\)/g, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export const isYou = (name: string) => slug(name) === YOU;

/** The slug, or a plain error if the name has no usable letters. */
export function requireSlug(name: string): string {
  const s = slug(name);
  if (!s)
    throw new BazaarToolError(
      "local",
      `"${name}" needs at least one letter or digit (a-z, 0-9) to make an address`,
    );
  return s;
}

export function emailFor(name: string): string {
  return `${requireSlug(name)}@${EMAIL_DOMAIN}`;
}

/** The addresses each person opens the app at; every one is a redirect URI on the test app. */
export function addressesFor(
  people: string[],
  devPort: number,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of people) {
    out[p] = isYou(p)
      ? [`http://localhost:${devPort}/`, `http://127.0.0.1:${devPort}/`]
      : [`http://${requireSlug(p)}.localhost:${devPort}/`];
  }
  return out;
}

/** A Bazaar handle for the person: 4-15 of a-z, 0-9 and single underscores. */
export function handleFor(name: string, attempt = 0): string {
  const s = requireSlug(name).slice(0, 10);
  const base = s.length < 4 ? `${s}_test` : s;
  return attempt === 0 ? base : `${base.slice(0, 10)}_${attempt}`;
}

const cleanRole = (r: string) =>
  r
    .replace(/\([^)]*\)/g, "")
    .replace(/[*_`]/g, "")
    .trim()
    .toLowerCase();

/**
 * The roles in a brief's "Who uses it" table, in order, without the owner (that's the user) and
 * without people who don't log in.
 */
export function rolesFromBrief(brief: string): string[] {
  const lines = brief.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Who uses it\s*$/i.test(l.trim()));
  if (start < 0) return [];
  const roles: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line.trim())) break;
    if (!line.trim().startsWith("|")) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
    const who = cells[0] ?? "";
    if (
      !who ||
      /^-+:?$|^:?-+/.test(who) ||
      /^who$/i.test(who) ||
      who.startsWith("<")
    )
      continue;
    if (/\bowner\b/i.test(who)) continue;
    const login = (cells[cells.length - 1] ?? "").toLowerCase();
    if (cells.length >= 3 && login.startsWith("no")) continue;
    const role = cleanRole(who);
    if (role && !roles.includes(role)) roles.push(role);
  }
  return roles;
}

/**
 * The default test people: the user, then two made-up people named after the brief's roles
 * ("Dana (host)"), or "Dana" and "Sam" without a brief. Long roles are left off the name.
 */
export function defaultPeople(brief?: string): string[] {
  const roles = brief
    ? rolesFromBrief(brief).filter((r) => r.split(/\s+/).length <= 3)
    : [];
  return [
    YOU,
    ...DEFAULT_NAMES.slice(0, 2).map((n, i) =>
      roles.length ? `${n} (${roles[i % roles.length]})` : n,
    ),
  ];
}
