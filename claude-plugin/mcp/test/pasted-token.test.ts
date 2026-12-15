import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PastedTokenProvider } from "../src/auth/pasted-token.js";
import { DashboardClient } from "../src/bazaar-client/dashboard.js";
import { loadCredentials } from "../src/credentials.js";
import { BazaarToolError } from "../src/errors.js";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.js";

let mock: MockBazaar;
let good: string;
let dir: string;

beforeAll(async () => {
  mock = await startMockBazaar();
  good = await mock.devLogin("auth@example.com");
});
afterAll(async () => {
  await mock?.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bazaar-auth-"));
  process.env.XDG_CONFIG_HOME = dir;
  process.env.BAZAAR_URL = mock.url;
});
afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.BAZAAR_URL;
  await rm(dir, { recursive: true, force: true });
});

const provider = (token = good) =>
  new PastedTokenProvider({
    startCapture: async () => ({
      url: "http://127.0.0.1:1/x",
      token: Promise.resolve(token),
      cancel() {},
    }),
  });

/** A fake token page whose token the test delivers (or fails) by hand. */
function fakePages() {
  const pages: {
    url: string;
    deliver: (t: string) => void;
    fail: (e: unknown) => void;
    cancelled: boolean;
  }[] = [];
  const startCapture = vi.fn(async () => {
    let deliver!: (t: string) => void;
    let fail!: (e: unknown) => void;
    const token = new Promise<string>(
      (res, rej) => ((deliver = res), (fail = rej)),
    );
    const page = {
      url: `http://127.0.0.1:1/page${pages.length}`,
      deliver,
      fail,
      cancelled: false,
    };
    pages.push(page);
    return {
      url: page.url,
      token,
      cancel: () => (
        (page.cancelled = true),
        fail(new BazaarToolError("connect_timeout"))
      ),
    };
  });
  return { pages, startCapture };
}

function corrupt(jwt: string): string {
  const parts = jwt.split(".");
  const sig = parts[2]!;
  const i = Math.floor(sig.length / 2);
  parts[2] = sig.slice(0, i) + (sig[i] === "A" ? "B" : "A") + sig.slice(i + 1);
  return parts.join(".");
}

async function newApp(redirectUris: string[]) {
  return new DashboardClient(mock.url, good).createApp({
    name: "a",
    url: "http://localhost:5173",
    redirectUris,
  });
}

describe("PastedTokenProvider", () => {
  it("connectWithToken saves credentials and returns the user", async () => {
    const me = await provider().connectWithToken(good);
    expect(me.name).toBeTruthy();
    const c = await loadCredentials();
    expect(c?.dashboardToken).toBe(good);
    expect(c?.userName).toBe(me.name);
    expect(c?.appTokens).toEqual({});
  });

  it("connectWithToken with an invalid token throws expired and saves nothing", async () => {
    await expect(
      provider().connectWithToken(corrupt(good)),
    ).rejects.toMatchObject({ kind: "expired" });
    expect(await loadCredentials()).toBeNull();
  });

  it("dashboard() before connect throws not_connected", async () => {
    await expect(provider().dashboard()).rejects.toMatchObject({
      kind: "not_connected",
    });
  });

  it("appSession before connect throws not_connected", async () => {
    await expect(provider().appSession("x")).rejects.toMatchObject({
      kind: "not_connected",
    });
  });

  it("appSession caches: second call makes no authorize request", async () => {
    const p = provider();
    await p.connectWithToken(good);
    const app = await newApp(["http://localhost:5173/cb"]);
    const spy = vi.spyOn(DashboardClient.prototype, "authorizeApp");
    const a = await p.appSession(app.id);
    const b = await p.appSession(app.id);
    expect(a).toEqual(b);
    expect(a.token).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]).toBe("http://localhost:5173/cb");
  });

  it("appSession on an app with no redirect URIs throws bad_request naming apps_update", async () => {
    const p = provider();
    await p.connectWithToken(good);
    const app = await newApp([]);
    const err = await p.appSession(app.id).catch((e) => e);
    expect(err).toMatchObject({ kind: "bad_request" });
    expect(err.detail).toContain("apps_update");
  });

  it("invalidateAppSession makes the next appSession re-authorize", async () => {
    const p = provider();
    await p.connectWithToken(good);
    const app = await newApp(["http://localhost:5173/cb"]);
    const spy = vi.spyOn(DashboardClient.prototype, "authorizeApp");
    await p.appSession(app.id);
    await p.invalidateAppSession(app.id);
    expect((await loadCredentials())?.appTokens[app.id]).toBeUndefined();
    await p.appSession(app.id);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("re-authorizes when the cached token is past its expiry", async () => {
    const p = provider();
    await p.connectWithToken(good);
    const app = await newApp(["http://localhost:5173/cb"]);
    await p.appSession(app.id);
    const c = (await loadCredentials())!;
    const { saveCredentials } = await import("../src/credentials.js");
    c.appTokens[app.id]!.expiresAt = Date.now() - 1000;
    await saveCredentials(c);
    const spy = vi.spyOn(DashboardClient.prototype, "authorizeApp");
    await p.appSession(app.id);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("disconnect clears credentials", async () => {
    const p = provider();
    await p.connectWithToken(good);
    await p.disconnect();
    expect(await loadCredentials()).toBeNull();
  });
});

describe("PastedTokenProvider two-phase connect", () => {
  it("returns the page URL at once, keeps waiting, then reports Connected once", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    expect(p.pendingConnectUrl()).toBeUndefined();
    expect(await p.startConnect()).toEqual({
      status: "pending",
      url: pages[0]!.url,
      started: true,
    });
    expect(p.pendingConnectUrl()).toBe(pages[0]!.url);
    expect(await p.startConnect()).toEqual({
      status: "pending",
      url: pages[0]!.url,
      started: false,
    });
    expect(startCapture).toHaveBeenCalledTimes(1);
    expect(await loadCredentials()).toBeNull();

    pages[0]!.deliver(good);
    await p.settled();
    expect(p.pendingConnectUrl()).toBeUndefined();
    expect((await loadCredentials())?.dashboardToken).toBe(good);
    const done = await p.startConnect();
    expect(done.status).toBe("connected");
    expect(done.status === "connected" && done.me.name).toBeTruthy();
    // The result is reported once; the next call opens a new page (e.g. to reconnect later).
    expect(await p.startConnect()).toMatchObject({
      status: "pending",
      started: true,
      url: pages[1]!.url,
    });
  });

  it("concurrent first calls share one page", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    const [a, b] = await Promise.all([p.startConnect(), p.startConnect()]);
    expect(startCapture).toHaveBeenCalledTimes(1);
    expect(a).toMatchObject({ url: pages[0]!.url });
    expect(b).toMatchObject({ url: pages[0]!.url, started: false });
  });

  it("a rejected token is reported in one sentence and a new page is opened; nothing is saved", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    await p.startConnect();
    pages[0]!.deliver(corrupt(good));
    await p.settled();
    expect(await loadCredentials()).toBeNull();
    const r = await p.startConnect();
    expect(r).toMatchObject({ status: "failed", url: pages[1]!.url });
    expect(r.status === "failed" && r.message).toMatch(
      /didn't accept the pasted token/,
    );
    expect(JSON.stringify(r)).not.toContain(corrupt(good));
    expect(startCapture).toHaveBeenCalledTimes(2);
    expect(p.pendingConnectUrl()).toBe(pages[1]!.url);
  });

  it("a timed-out page is reported and replaced", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    await p.startConnect();
    pages[0]!.fail(new BazaarToolError("connect_timeout"));
    await p.settled();
    const r = await p.startConnect();
    expect(r).toMatchObject({ status: "failed", url: pages[1]!.url });
    expect(r.status === "failed" && r.message).toMatch(/timed out/);
  });

  it("if the page can't start, startConnect throws and the next call starts fresh", async () => {
    let n = 0;
    const p = new PastedTokenProvider({
      startCapture: async () => {
        if (n++ === 0)
          throw new BazaarToolError(
            "local",
            "Couldn't start the local connect page (EADDRINUSE).",
          );
        return {
          url: "http://127.0.0.1:1/ok",
          token: new Promise<string>(() => {}),
          cancel() {},
        };
      },
    });
    await expect(p.startConnect()).rejects.toMatchObject({ kind: "local" });
    expect(await p.startConnect()).toEqual({
      status: "pending",
      url: "http://127.0.0.1:1/ok",
      started: true,
    });
  });

  it("disconnect cancels a waiting page", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    await p.startConnect();
    await p.disconnect();
    expect(pages[0]!.cancelled).toBe(true);
  });

  it("a stale success is not reported after the saved token expires: a new page opens", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    await p.startConnect();
    pages[0]!.deliver(good);
    await p.settled();
    // Other tools run; the success is never reported. Then the token expires.
    const { saveCredentials } = await import("../src/credentials.js");
    const c = (await loadCredentials())!;
    c.dashboardToken = corrupt(c.dashboardToken);
    await saveCredentials(c);
    const r = await p.startConnect();
    expect(r).toEqual({ status: "pending", url: pages[1]!.url, started: true });
    expect(startCapture).toHaveBeenCalledTimes(2);
  });

  it("reports checking while the pasted token is being validated", async () => {
    const { pages, startCapture } = fakePages();
    const p = new PastedTokenProvider({ startCapture });
    await p.startConnect();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = p.connectWithToken.bind(p);
    vi.spyOn(p, "connectWithToken").mockImplementation(
      async (t) => (await gate, real(t)),
    );
    pages[0]!.deliver(good);
    await new Promise((r) => setTimeout(r, 10));
    expect(await p.startConnect()).toEqual({ status: "checking" });
    release();
    await p.settled();
    expect(await p.startConnect()).toMatchObject({ status: "connected" });
  });

  describe("waitForConnect", () => {
    it("resolves connected as soon as the token arrives", async () => {
      const { pages, startCapture } = fakePages();
      const p = new PastedTokenProvider({ startCapture });
      await p.startConnect();
      setTimeout(() => pages[0]!.deliver(good), 50);
      const t0 = Date.now();
      const s = await p.waitForConnect(1000);
      expect(s.status).toBe("connected");
      expect(Date.now() - t0).toBeLessThan(1000);
    });

    it("resolves pending after about ms when nothing is pasted", async () => {
      const { pages, startCapture } = fakePages();
      const p = new PastedTokenProvider({ startCapture });
      await p.startConnect();
      const t0 = Date.now();
      const s = await p.waitForConnect(100);
      const dt = Date.now() - t0;
      expect(s).toMatchObject({
        status: "pending",
        url: pages[0]!.url,
        started: false,
      });
      expect(dt).toBeGreaterThanOrEqual(90);
      expect(dt).toBeLessThan(500);
    });
  });
});
