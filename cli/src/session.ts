/**
 * The CLI's login to a Bazaar server: OAuth 2.1 with the dashboard's consent
 * page (loopback redirect + PKCE, RFC 8252). One login at a time, kept in a
 * file only the user can read, refreshed when it runs out. The server that
 * answers the consent (RFC 9207 `iss`) may be another than the one asked,
 * e.g. where the account lives: the CLI then talks to that one.
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const CLIENT_ID = "bzr-cli";
const SCOPE = "apps:read apps:write";
/** `bzr mcp`'s: also app data and sharing (`data:write`, reading too), for the MCP tools */
export const MCP_SCOPE = "apps:read apps:write data:write";
const LOGIN_TIMEOUT_MS = 5 * 60_000;

/** A failure the user can act on: printed without a stack, exit `code` */
export class CliError extends Error {
  code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export interface Tokens {
  /** The server that issued them, which the CLI calls */
  issuer: string;
  accessToken: string;
  refreshToken: string;
  /** ms since epoch */
  expiresAt: number;
  /** What the grant allows, space-separated (older logins: unknown) */
  scope?: string;
}

interface Metadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
}

/** Where the login is kept */
export function configDir(): string {
  return join(
    process.env.XDG_CONFIG_HOME != null && process.env.XDG_CONFIG_HOME !== ""
      ? process.env.XDG_CONFIG_HOME
      : join(homedir(), ".config"),
    "bazaar",
  );
}
const credentialsFile = () => join(configDir(), "credentials.json");

async function read(): Promise<Tokens | undefined> {
  try {
    return JSON.parse(await readFile(credentialsFile(), "utf8"));
  } catch {
    return undefined;
  }
}

async function save(tokens: Tokens | undefined): Promise<void> {
  if (tokens == null) {
    await rm(credentialsFile(), { force: true });
    return;
  }
  const dir = configDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const tmp = join(dir, `.credentials.${randomBytes(6).toString("hex")}`);
  await writeFile(tmp, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  await rename(tmp, credentialsFile());
}

/**
 * The server `login` uses when given none. Set when the package is built
 * (`BZR_DEFAULT_SERVER`, publish-cli.yml); the source names none.
 */
const built = process.env.BZR_DEFAULT_SERVER;
export const defaultServer = built != null && built !== "" ? built : undefined;

/** The server to log in to: `--server`, else BAZAAR_URL, else the default; https if no scheme */
export function serverUrl(flag: string | undefined): string {
  const env = process.env.BAZAAR_URL;
  const given = flag ?? (env != null && env !== "" ? env : defaultServer);
  if (given == null || given === "") {
    throw new CliError(
      "Which Bazaar? Pass --server <url> or set BAZAAR_URL.",
      2,
    );
  }
  try {
    return new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`,
    ).origin;
  } catch {
    throw new CliError(`Not a URL: ${given}`, 2);
  }
}

/** The server logged in to, if any */
export async function loggedIn(): Promise<string | undefined> {
  return (await read())?.issuer;
}

async function metadata(server: string): Promise<Metadata> {
  let res: Response;
  try {
    res = await fetch(`${server}/.well-known/oauth-authorization-server`);
  } catch (e) {
    throw new CliError(`Can't reach ${server}: ${(e as Error).message}`);
  }
  const meta = res.ok
    ? ((await res.json().catch(() => undefined)) as Metadata | undefined)
    : undefined;
  // E.g. a web page there, or a Bazaar without tool login
  if (typeof meta?.issuer !== "string") {
    throw new CliError(
      `${server} doesn't look like a Bazaar the CLI can log in to (${res.status})`,
    );
  }
  return meta;
}

async function tokenRequest(
  meta: Metadata,
  form: Record<string, string>,
): Promise<Tokens> {
  const issuer = meta.issuer.replace(/\/+$/, "");
  const res = await fetch(meta.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...form }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof body.access_token !== "string") {
    // Only `invalid_grant` means the login is gone; else the server failed
    throw new CliError(
      `Login failed: ${String(body.error_description ?? body.error ?? res.status)}`,
      body.error === "invalid_grant" ? 4 : 1,
    );
  }
  return {
    issuer,
    accessToken: body.access_token,
    refreshToken: body.refresh_token as string,
    expiresAt: Date.now() + Number(body.expires_in) * 1000,
    ...(typeof body.scope === "string" && { scope: body.scope }),
  };
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The URL is printed too
  }
}

/** Waits for the browser to come back to the loopback redirect with a code */
function receiveCode(state: string): Promise<{
  redirectUri: string;
  code: Promise<{ code: string; iss: string | null }>;
}> {
  return new Promise((ready, fail) => {
    let answer!: (got: { code: string; iss: string | null }) => void;
    let refuse!: (e: Error) => void;
    const code = new Promise<{ code: string; iss: string | null }>((a, r) => {
      answer = a;
      refuse = r;
    });
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const page = (text: string) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><title>Bazaar CLI</title><p style="font:16px system-ui;margin:3em">${text}</p>`,
        );
      };
      if (url.searchParams.get("state") !== state) {
        page("This login doesn't match the CLI's. Run bzr login again.");
        return;
      }
      const error = url.searchParams.get("error");
      const got = url.searchParams.get("code");
      if (error != null || got == null) {
        page("Not connected. You can close this tab.");
        refuse(new CliError(`Login refused (${error ?? "no code"})`, 4));
      } else {
        page("Connected. You can close this tab and go back to the terminal.");
        answer({ code: got, iss: url.searchParams.get("iss") });
      }
      done();
    });
    const timer = setTimeout(() => {
      refuse(new CliError("Login timed out. Run bzr login again.", 4));
      done();
    }, LOGIN_TIMEOUT_MS);
    function done() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    }
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      ready({ redirectUri: `http://127.0.0.1:${port}/callback`, code });
    });
  });
}

/**
 * Log in through the browser; prints the URL in case it doesn't open.
 * Replaces the login there was, ending its grant. Returns the server that
 * granted, which the CLI calls from then on (where the account lives)
 */
export async function login(
  server: string,
  opts: {
    browser: boolean;
    print: (line: string) => void;
    /** The consent page, as soon as it's known (`bzr mcp`) */
    onUrl?: (url: string) => void;
    /** What to ask for; default reading and managing apps */
    scope?: string;
  },
): Promise<string> {
  const meta = await metadata(server);
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const { redirectUri, code } = await receiveCode(state);
  const url = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: opts.scope ?? SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: meta.issuer,
  })) {
    url.searchParams.set(k, v);
  }
  opts.print(`Open this page to connect the CLI to your account:\n${url.href}`);
  opts.onUrl?.(url.href);
  if (opts.browser) openBrowser(url.href);
  const got = await code;
  // Swap the code where it was issued (the state proves it's our login)
  let issuer = meta;
  if (got.iss != null && got.iss !== meta.issuer) {
    issuer = await metadata(got.iss);
    if (issuer.issuer !== got.iss) {
      throw new CliError(`Login answered by an unknown server: ${got.iss}`, 4);
    }
  }
  const tokens = await tokenRequest(issuer, {
    grant_type: "authorization_code",
    code: got.code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const before = await read();
  await save(tokens);
  if (before != null) await revoke(before).catch(() => {});
  return tokens.issuer;
}

async function revoke(tokens: Tokens): Promise<void> {
  const meta = await metadata(tokens.issuer);
  await fetch(meta.revocation_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      token: tokens.refreshToken,
    }),
  });
}

/** Ends the grant on the server and forgets the tokens; the server, if any */
export async function logout(): Promise<string | undefined> {
  const tokens = await read();
  if (tokens == null) return undefined;
  try {
    await revoke(tokens);
  } finally {
    await save(undefined);
  }
  return tokens.issuer;
}

const notLoggedIn = () =>
  new CliError("Not logged in. Run: bzr login --server <url>", 4);

/**
 * One refresh per run: a refresh token works once, and using it again
 * ends the grant (calls run in parallel, e.g. whoami)
 */
let refreshing: Promise<Tokens> | undefined;
const refreshOnce = (tokens: Tokens) =>
  (refreshing ??= refresh(tokens).finally(() => {
    // Long runs (`bzr mcp`) refresh again when the next token runs out
    refreshing = undefined;
  }));

async function refresh(tokens: Tokens): Promise<Tokens> {
  // Refreshed meanwhile: its refresh token is spent, use what replaced it
  const now = await read();
  if (now != null && now.refreshToken !== tokens.refreshToken) return now;
  try {
    const next = await tokenRequest(await metadata(tokens.issuer), {
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
    });
    await save(next);
    return next;
  } catch (e) {
    if (e instanceof CliError && e.code === 4) {
      await save(undefined);
      throw notLoggedIn();
    }
    throw e;
  }
}

/** The logged-in server and a fresh access token, if logged in */
export async function accessToken(): Promise<
  { issuer: string; accessToken: string; scopes: string[] } | undefined
> {
  let tokens = await read();
  if (tokens == null) return undefined;
  if (tokens.expiresAt - 30_000 < Date.now()) {
    try {
      tokens = await refreshOnce(tokens);
    } catch (e) {
      if (e instanceof CliError && e.code === 4) return undefined;
      throw e;
    }
  }
  return {
    issuer: tokens.issuer,
    accessToken: tokens.accessToken,
    scopes: (tokens.scope ?? "").split(" ").filter((x) => x !== ""),
  };
}

/** A REST call to `/api/v1`, as the logged-in user */
export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  let tokens = await read();
  if (tokens == null) throw notLoggedIn();
  if (tokens.expiresAt - 30_000 < Date.now()) {
    tokens = await refreshOnce(tokens);
  }
  const call = (t: Tokens) =>
    fetch(`${t.issuer}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${t.accessToken}`,
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res = await call(tokens);
  if (res.status === 401) res = await call(await refreshOnce(tokens));
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = text;
  }
  if (!res.ok) {
    const message =
      (parsed as { message?: string } | undefined)?.message ?? text;
    throw new CliError(`${res.status}: ${message || res.statusText}`);
  }
  return parsed as T;
}
