import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { MockProcess, type MockCommand } from "../src/dev/mock-process.ts";

/** The workspace mock, from source (mock-child.ts), as the CLI runs its bundled one */
export function workspaceMock(): MockCommand {
  return {
    command: process.execPath,
    args: [join(import.meta.dirname, "mock-child.ts")],
  };
}

export type MockBazaar = {
  url: string;
  devLogin(email: string): Promise<string>;
  /** A tool token for `email`, as `bzr mcp` gets one: consent, then the token endpoint */
  toolToken(email: string, scope?: string): Promise<string>;
  close(): Promise<void>;
};

/**
 * A mock Bazaar for tests. Started through MockProcess, so it binds loopback only and dies with
 * the test process (even on SIGKILL), instead of lingering after an interrupted run.
 */
export async function startMockBazaar(): Promise<MockBazaar> {
  const cwd = await mkdtemp(join(tmpdir(), "bazaar-mock-"));
  let mock: MockProcess;
  try {
    mock = await MockProcess.start({
      mock: workspaceMock(),
      appId: "test",
      appUrl: "http://localhost:8080",
      redirectUris: ["http://localhost:8080"],
      ownerEmail: "owner@example.com",
      cwd,
    });
  } catch (e) {
    await rm(cwd, { recursive: true, force: true });
    throw e;
  }
  const url = mock.url;

  async function devLogin(email: string): Promise<string> {
    const handle = (
      email
        .split("@")[0]!
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase() + "user"
    ).slice(0, 20);
    const res = await fetch(`${url}/api/v1/auth/dev-login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, handle, name: handle }),
    });
    if (!res.ok)
      throw new Error(`dev-login failed: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { token: string }).token;
  }

  async function toolToken(
    email: string,
    scope = "apps:read apps:write data:write",
  ): Promise<string> {
    const jwt = await devLogin(email);
    const redirect = "http://127.0.0.1:1/callback";
    const verifier = randomBytes(32).toString("base64url");
    const consent = await fetch(`${url}/api/v1/tools/authorize`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        client_id: "bzr-cli",
        redirect_uri: redirect,
        response_type: "code",
        scope,
        state: "s",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      }),
    });
    if (!consent.ok)
      throw new Error(
        `consent failed: ${consent.status} ${await consent.text()}`,
      );
    const { redirectURL } = (await consent.json()) as { redirectURL: string };
    const code = new URL(redirectURL).searchParams.get("code")!;
    const res = await fetch(`${url}/api/v1/tools/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "bzr-cli",
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
      }),
    });
    if (!res.ok)
      throw new Error(`token failed: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { access_token: string }).access_token;
  }

  return {
    url,
    devLogin,
    toolToken,
    async close() {
      await mock.stop();
      await rm(cwd, { recursive: true, force: true });
    },
  };
}
