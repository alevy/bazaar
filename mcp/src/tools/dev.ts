import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DevMockProvider, DevState } from "../dev/dev-provider.ts";
import { defaultPeople, YOU } from "../dev/people.ts";
import { BazaarToolError } from "../errors.ts";
import { safe, text, type ToolContext } from "./format.ts";

export const DEFAULT_DEV_PORT = 5173;
export const ENV_FILE = ".env.development.local";
export const GITIGNORED = [".bazaar-dev/", ENV_FILE];

const NODE_TOO_OLD = /needs Node\.js \d+ or newer/;

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

/** The app's dev server port from bazaar.json, else Vite's default. */
async function projectDevPort(projectDir: string): Promise<number> {
  const raw = await readText(join(projectDir, "bazaar.json"));
  if (raw === undefined) return DEFAULT_DEV_PORT;
  try {
    const p = (JSON.parse(raw) as { devPort?: unknown }).devPort;
    return typeof p === "number" && Number.isInteger(p) && p > 0 && p < 65536
      ? p
      : DEFAULT_DEV_PORT;
  } catch {
    return DEFAULT_DEV_PORT;
  }
}

/** Write the file only if its content would change. */
async function writeIfChanged(path: string, content: string): Promise<void> {
  if ((await readText(path)) !== content) await writeFile(path, content);
}

/**
 * Set these keys in a dotenv file, keeping every other line as it is. A key's first line (with or
 * without `export`) is rewritten; later duplicates are dropped. CRLF files stay CRLF.
 */
export function setEnv(
  current: string | undefined,
  values: Record<string, string>,
): string {
  const eol = current?.includes("\r\n") ? "\r\n" : "\n";
  const lines = current ? current.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  const left = new Map(Object.entries(values));
  const done = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const m = /^\s*(export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
    const key = m?.[2];
    if (key && Object.hasOwn(values, key)) {
      if (done.has(key)) continue;
      done.add(key);
      left.delete(key);
      out.push(`${m![1] ?? ""}${key}=${values[key]}`);
      continue;
    }
    out.push(l);
  }
  for (const [k, v] of left) out.push(`${k}=${v}`);
  return out.join(eol) + eol;
}

const ignoreKey = (l: string) => l.trim().replace(/^\//, "").replace(/\/$/, "");

/** Add the missing entries to a .gitignore, keeping the rest. `/x`, `x` and `x/` all count as present. */
export function addIgnores(
  current: string | undefined,
  entries: string[],
): string {
  const text = current ?? "";
  const have = new Set(text.split(/\r?\n/).map(ignoreKey));
  const missing = entries.filter((e) => !have.has(ignoreKey(e)));
  if (!missing.length) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return (
    (text && !text.endsWith("\n") ? text + eol : text) + missing.join(eol) + eol
  );
}

async function wireProject(projectDir: string, s: DevState): Promise<void> {
  const envPath = join(projectDir, ENV_FILE);
  const you = s.people.find((p) => p.name === YOU)!;
  await writeIfChanged(
    envPath,
    setEnv(await readText(envPath), {
      VITE_BAZAAR_URI: s.mockUrl,
      VITE_BAZAAR_APP_ID: s.appId,
      VITE_OWNER_ID: you.id,
    }),
  );
  const ignorePath = join(projectDir, ".gitignore");
  await writeIfChanged(
    ignorePath,
    addIgnores(await readText(ignorePath), GITIGNORED),
  );
}

/** Plain-text list of the test people. Never tokens. */
export function describePeople(s: DevState, acting: string): string {
  const rows = s.people.map((p) => {
    const who = p.name === YOU ? "you (the app's owner)" : p.name;
    return `- ${who}: ${p.email}, user id ${p.id}, opens the app at ${p.addresses.join(" or ")}`;
  });
  return `Test people:\n${rows.join("\n")}\nActing as: ${acting}.`;
}

export function register(
  server: McpServer,
  ctx: ToolContext & { dev: DevMockProvider },
): void {
  const { dev } = ctx;

  server.registerTool(
    "dev_start",
    {
      description:
        "Starts the test copy (a local Bazaar mock on this computer) for this project, with test people to log in as. The user is always the first person (\"you\", the test app's owner). Writes .env.development.local so the app's dev server uses the test copy. If it's already running, returns the current people unchanged. Test data lasts until the test copy stops or restarts.",
      inputSchema: {
        people: z
          .array(z.string().min(1))
          .optional()
          .describe(
            'Test people besides "you", e.g. ["Dana (host)", "Sam"]. Default: two people named after the brief\'s roles',
          ),
        devPort: z
          .number()
          .int()
          .min(1)
          .max(65535)
          .optional()
          .describe("The app's dev server port. Default: bazaar.json devPort"),
      },
      annotations: {
        title: "Start the test copy",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    safe(async (a) => {
      if (dev.running) {
        const before = dev.port;
        const s = await dev.start([], a.devPort ?? before);
        await wireProject(dev.projectDir, s);
        const moved =
          dev.port !== before
            ? ` The app's addresses now use port ${dev.port}.`
            : "";
        const missing = a.people ? dev.unknown(a.people) : [];
        const add = missing.length
          ? ` ${missing.join(", ")} ${missing.length === 1 ? "isn't a test person" : "aren't test people"} yet: add them with dev_people_add.`
          : "";
        return text(
          `The test copy is already running at ${s.mockUrl}.${moved}${add}\n${describePeople(s, dev.current())}`,
        );
      }
      const wasReset = dev.wasReset;
      const people =
        a.people ??
        defaultPeople(await readText(join(dev.projectDir, "docs", "brief.md")));
      const devPort = a.devPort ?? (await projectDevPort(dev.projectDir));
      let s: DevState;
      try {
        s = await dev.start(people, devPort);
      } catch (e) {
        if (
          e instanceof BazaarToolError &&
          e.kind === "local" &&
          NODE_TOO_OLD.test(e.detail ?? "")
        ) {
          throw new BazaarToolError(
            "local",
            `${e.detail} So local testing isn't available here: use the real app (cloud mode) instead.`,
          );
        }
        throw e;
      }
      await wireProject(dev.projectDir, s);
      const fresh = wasReset
        ? "This is a fresh test copy: earlier test data and logins are gone, so each person must log in again.\n"
        : "";
      return text(
        `${fresh}Started the test copy at ${s.mockUrl} (test app ${s.appId}). Wrote ${ENV_FILE} so the app's dev server uses it.\n` +
          describePeople(s, dev.current()),
      );
    }),
  );

  server.registerTool(
    "dev_people_add",
    {
      description:
        "Adds test people to the running test copy and registers their app addresses. Nothing restarts and no test data is lost.",
      inputSchema: {
        names: z.array(z.string().min(1)).min(1).describe('e.g. ["Priya"]'),
      },
      annotations: {
        title: "Add test people",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    safe(async (a) =>
      text(
        `Added to the test copy.\n${describePeople(await dev.addPeople(a.names), dev.current())}`,
      ),
    ),
  );

  server.registerTool(
    "dev_as",
    {
      description:
        'Makes later data, sharing and group tool calls act as this test person in the test copy, until changed. "you" is the user.',
      inputSchema: {
        person: z
          .string()
          .min(1)
          .describe('A test person\'s name, e.g. "Dana" or "you"'),
      },
      annotations: {
        title: "Act as a test person",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    safe(async (a) => {
      dev.actAs(a.person);
      return text(
        `Now acting as ${dev.current()} in the test copy. Data, sharing and group tools use ${dev.current()}'s login until you switch.`,
      );
    }),
  );

  server.registerTool(
    "dev_stop",
    {
      description: "Stops the test copy. Its test data and logins are gone.",
      inputSchema: {},
      annotations: {
        title: "Stop the test copy",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    safe(async () => {
      if (!dev.running) return text("The test copy isn't running.");
      await dev.stop();
      return text("Stopped the test copy. Its test data and logins are gone.");
    }),
  );
}
