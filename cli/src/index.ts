/**
 * `bzr` commands for a real Bazaar server: log in, see who you are, manage
 * your apps (`bzr mock` is bzr.ts).
 */
import { parseArgs } from "node:util";
import type { App } from "@bzr/bazaar-server/types/db-records.ts";
import {
  CliError,
  api,
  defaultServer,
  loggedIn,
  login,
  logout,
  serverUrl,
} from "./session.ts";
import { runMcp } from "./mcp.ts";

export const usage = `bzr: Bazaar from the terminal

  bzr login [--server <url>] [--no-browser]   connect to your account in the browser
  bzr logout                                  end the CLI's access
  bzr whoami                                  who you are, and your orgs
  bzr apps list
  bzr apps get <id>
  bzr apps create --name <name> --url <app url> [--redirect-uri <uri>]... [--org <id>]
  bzr apps update <id> [--name <name>] [--url <app url>]
                  [--add-redirect-uri <uri>]... [--remove-redirect-uri <uri>]...
  bzr apps delete <id> --yes
  bzr mcp [--server <url>] [--dev]            the Bazaar tools for an MCP client (stdio)
  bzr mock [options]                          start the mock server (bzr mock -h)

  --dev           bzr mcp: the tools on a mock of their own, with test people
  --server <url>  the Bazaar server to log in to (https if no scheme); default
                  BAZAAR_URL, else ${defaultServer ?? "none"}. It may hand you to your
                  account's server, which login prints. One login at a time.
  --redirect-uri  where Bazaar may send users back after login; default the app url.
                  ... after an option: give it once per value
  --org <id>      the org that owns the app, instead of you; you must be its admin.
                  Org IDs: bzr whoami
  --json          print JSON (the default when the output isn't a terminal)

Examples:
  bzr apps create --name "Retreat RSVP" --url https://rsvp.example \\
    --redirect-uri https://rsvp.example/ --redirect-uri http://localhost:5173/
  bzr apps create --name "Team Board" --url https://board.example --org <org id>`;

type Print = (line: string) => void;

function table(rows: string[][], print: Print): void {
  const widths = rows[0]!.map((_, i) =>
    Math.max(...rows.map((r) => (r[i] ?? "").length)),
  );
  for (const r of rows) {
    print(
      r.map((c, i) => (i < r.length - 1 ? c.padEnd(widths[i]!) : c)).join("  "),
    );
  }
}

function showApp(app: App, print: Print): void {
  print(`${app.name}  (${app.id})`);
  print(`  url            ${app.url}`);
  print(`  redirect URIs  ${app.redirectUris.join(", ") || "none"}`);
  print(`  owner          ${app.ownerType ?? "user"} ${app.ownerId}`);
}

/** Runs `argv` (no `bzr`); returns the exit code */
export async function runCli(
  argv: string[],
  print: Print = (l) => console.log(l),
  printError: Print = (l) => console.error(l),
): Promise<number> {
  try {
    return await run(argv, print);
  } catch (e) {
    if (e instanceof CliError) {
      printError(`bzr: ${e.message}`);
      return e.code;
    }
    if (e instanceof TypeError && "code" in e) {
      // parseArgs: unknown option, missing value
      printError(`bzr: ${e.message}\n\n${usage}`);
      return 2;
    }
    throw e;
  }
}

async function run(argv: string[], print: Print): Promise<number> {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      server: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      "no-browser": { type: "boolean" },
      name: { type: "string" },
      url: { type: "string" },
      org: { type: "string" },
      "redirect-uri": { type: "string", multiple: true },
      "add-redirect-uri": { type: "string", multiple: true },
      "remove-redirect-uri": { type: "string", multiple: true },
      yes: { type: "boolean" },
      dev: { type: "boolean" },
    },
  });
  const [command, sub, id] = positionals;
  if (o.help === true || command === "help" || command == null) {
    print(usage);
    return 0;
  }
  const json = o.json === true || !process.stdout.isTTY;
  const out = (value: unknown, human: () => void) => {
    if (json) print(JSON.stringify(value, null, 2));
    else human();
  };
  if (o.server != null && command !== "login" && command !== "mcp") {
    throw new CliError("--server is for bzr login and bzr mcp", 2);
  }

  switch (command) {
    case "login": {
      const server = await login(serverUrl(o.server), {
        browser: o["no-browser"] !== true,
        print: (l) => console.error(l),
      });
      const me = await api<{ name?: string; handle?: string }>("GET", "/users");
      print(`Logged in to ${server} as ${me.name ?? ""} (@${me.handle ?? ""})`);
      return 0;
    }
    case "logout": {
      const server = await logout();
      print(server == null ? "Not logged in" : `Logged out of ${server}`);
      return 0;
    }
    case "whoami": {
      const [me, orgs] = await Promise.all([
        api<{ id: string; name?: string; handle?: string }>("GET", "/users"),
        api<{ id: string; name?: string }[]>("GET", "/organizations"),
      ]);
      const server = await loggedIn();
      out({ server, ...me, orgs }, () => {
        print(`${me.name ?? ""} (@${me.handle ?? ""})  ${me.id}  on ${server}`);
        for (const org of orgs) print(`  org ${org.name ?? ""}  ${org.id}`);
      });
      return 0;
    }
    case "apps":
      return apps(sub, id, o, out, print);
    case "mcp":
      // Serves until the MCP client closes stdin
      await runMcp({ dev: o.dev === true, server: o.server });
      return 0;
    default:
      throw new CliError(`Unknown command: ${command}\n\n${usage}`, 2);
  }
}

async function apps(
  sub: string | undefined,
  id: string | undefined,
  o: {
    name?: string;
    url?: string;
    org?: string;
    "redirect-uri"?: string[];
    "add-redirect-uri"?: string[];
    "remove-redirect-uri"?: string[];
    yes?: boolean;
  },
  out: (value: unknown, human: () => void) => void,
  print: Print,
): Promise<number> {
  const needId = () => {
    if (id == null) throw new CliError(`bzr apps ${sub} <id>`, 2);
    return encodeURIComponent(id);
  };
  switch (sub) {
    case "list": {
      const list = await api<App[]>("GET", "/apps");
      out(list, () => {
        if (list.length === 0) print("No apps yet. Make one: bzr apps create");
        else
          table(
            [["ID", "NAME", "URL"], ...list.map((a) => [a.id, a.name, a.url])],
            print,
          );
      });
      return 0;
    }
    case "get": {
      const app = await api<App>("GET", `/apps/${needId()}`);
      out(app, () => showApp(app, print));
      return 0;
    }
    case "create": {
      if (o.name == null || o.url == null) {
        throw new CliError("bzr apps create --name <name> --url <app url>", 2);
      }
      const app = await api<App>("POST", "/apps", {
        name: o.name,
        url: o.url,
        redirectUris: o["redirect-uri"] ?? [o.url],
        ...(o.org != null && { orgId: o.org }),
      });
      out(app, () => showApp(app, print));
      return 0;
    }
    case "update": {
      const path = `/apps/${needId()}`;
      const cur = await api<App>("GET", path);
      const remove = new Set(o["remove-redirect-uri"] ?? []);
      const redirectUris = [
        ...new Set([
          ...cur.redirectUris.filter((u) => !remove.has(u)),
          ...(o["add-redirect-uri"] ?? []),
        ]),
      ];
      // PUT replaces name, url and redirect URIs
      const app = await api<App>("PUT", path, {
        name: o.name ?? cur.name,
        url: o.url ?? cur.url,
        redirectUris,
      });
      out(app, () => showApp(app, print));
      return 0;
    }
    case "delete": {
      const path = `/apps/${needId()}`;
      if (o.yes !== true) {
        const app = await api<App>("GET", path);
        throw new CliError(
          `Deleting ${app.name} can't be undone. Add --yes to delete it.`,
          2,
        );
      }
      await api("DELETE", path);
      out({ id, deleted: true }, () => print(`Deleted ${id}`));
      return 0;
    }
    default:
      throw new CliError("bzr apps list|get|create|update|delete", 2);
  }
}
