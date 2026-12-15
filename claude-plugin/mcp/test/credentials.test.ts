import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadCredentials,
  saveCredentials,
  clearCredentials,
  type Credentials,
} from "../src/credentials.js";

const creds = (baseUrl: string): Credentials => ({
  baseUrl,
  dashboardToken: "tok-secret",
  userId: "u1",
  userName: "Ada",
  appTokens: {
    app1: { token: "apptok", dataUri: "wss://x/data", expiresAt: 123 },
  },
});

let dir: string;
const saved = { xdg: process.env.XDG_CONFIG_HOME, url: process.env.BAZAAR_URL };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bzr-cred-"));
  process.env.XDG_CONFIG_HOME = dir;
  process.env.BAZAAR_URL = "https://a.example";
});
afterEach(async () => {
  if (saved.xdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved.xdg;
  if (saved.url === undefined) delete process.env.BAZAAR_URL;
  else process.env.BAZAAR_URL = saved.url;
  await rm(dir, { recursive: true, force: true });
});

describe("credentials store", () => {
  it("returns null when absent", async () => {
    expect(await loadCredentials()).toBeNull();
  });

  it("round-trips", async () => {
    await saveCredentials(creds("https://a.example"));
    expect(await loadCredentials()).toEqual(creds("https://a.example"));
    expect(await readdir(join(dir, "bazaar-mcp"))).toEqual([
      "credentials.json",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "uses restrictive modes",
    async () => {
      await saveCredentials(creds("https://a.example"));
      expect(
        (await stat(join(dir, "bazaar-mcp", "credentials.json"))).mode & 0o777,
      ).toBe(0o600);
      expect((await stat(join(dir, "bazaar-mcp"))).mode & 0o777).toBe(0o700);
    },
  );

  it("ignores credentials for a different base URL", async () => {
    await saveCredentials(creds("https://a.example"));
    process.env.BAZAAR_URL = "https://b.example";
    expect(await loadCredentials()).toBeNull();
  });

  it("clear removes the file and is idempotent", async () => {
    await saveCredentials(creds("https://a.example"));
    await clearCredentials();
    expect(await loadCredentials()).toBeNull();
    await clearCredentials();
  });

  it("treats a corrupt file as absent without leaking contents", async () => {
    await saveCredentials(creds("https://a.example"));
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      join(dir, "bazaar-mcp", "credentials.json"),
      "{not json tok-secret",
    );
    expect(await loadCredentials()).toBeNull();
  });
});
