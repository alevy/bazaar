import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockProcess } from "../src/dev/mock-process.js";

export type MockBazaar = {
  url: string;
  devLogin(email: string): Promise<string>;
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

  return {
    url,
    async close() {
      await mock.stop();
      await rm(cwd, { recursive: true, force: true });
    },
    async devLogin(email: string): Promise<string> {
      const handle = (
        email
          .split("@")[0]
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
    },
  };
}
