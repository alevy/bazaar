import { request } from "node:http";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { cleanToken, startTokenCapture } from "../src/auth/connect-page.js";
import { BazaarToolError, userMessage } from "../src/errors.js";

let opened: string[];
const start = (opts: { timeoutMs?: number } = {}) =>
  startTokenCapture({
    ...opts,
    open: (u) => opened.push(u),
    baseUrl: "https://example.test",
  });
const post = (url: string, body: string) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
const settledFlag = (p: Promise<unknown>) => {
  const s = { settled: false };
  p.then(
    () => (s.settled = true),
    () => (s.settled = true),
  );
  return s;
};

describe("startTokenCapture", () => {
  let stderr: MockInstance;
  beforeEach(() => {
    opened = [];
    stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the URL before any token arrives, then resolves the trimmed token and closes", async () => {
    const cap = await start();
    expect(new URL(cap.url).hostname).toBe("127.0.0.1");
    expect(new URL(cap.url).pathname).toMatch(/^\/[0-9a-f]{32}$/);
    expect(opened).toEqual([cap.url]);
    const s = settledFlag(cap.token);
    await new Promise((r) => setTimeout(r, 20));
    expect(s.settled).toBe(false);
    const res = await post(
      cap.url,
      "token=" + encodeURIComponent("  abc.def.ghi \n"),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("you can close this tab");
    expect(await cap.token).toBe("abc.def.ghi");
    await expect(fetch(cap.url)).rejects.toThrow();
  });

  it("strips one pair of surrounding quotes from the pasted token", async () => {
    expect(cleanToken(' "abc.def" ')).toBe("abc.def");
    expect(cleanToken("'abc.def'")).toBe("abc.def");
    expect(cleanToken('""abc""')).toBe('"abc"');
    expect(cleanToken('"abc')).toBe('"abc');
    expect(cleanToken("'abc\"")).toBe("'abc\"");
    const cap = await start();
    await post(cap.url, "token=" + encodeURIComponent('"eyJx.y.z"\n'));
    expect(await cap.token).toBe("eyJx.y.z");
  });

  it("logs the URL to stderr but never the posted token", async () => {
    const cap = await start();
    const secret = "eyJsecret.payload.signature";
    await post(cap.url, "token=" + secret);
    await cap.token;
    const written = stderr.mock.calls.map((c) => String(c[0])).join("");
    expect(written).toContain(cap.url);
    expect(written).not.toContain(secret);
    expect(written).not.toContain("payload");
  });

  it("serves the form with security headers and instructions", async () => {
    const cap = await start();
    const res = await fetch(cap.url);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );
    const html = await res.text();
    expect(html).toContain("copy(localStorage.token)");
    expect(html).toContain('type="password"');
    expect(html).toContain("https://example.test");
    await post(cap.url, "token=x");
    await cap.token;
  });

  it("404s wrong paths and methods without resolving", async () => {
    const cap = await start();
    const origin = new URL(cap.url).origin;
    const s = settledFlag(cap.token);
    expect((await fetch(origin + "/wrong")).status).toBe(404);
    expect((await post(origin + "/wrong", "token=evil")).status).toBe(404);
    expect(
      (await fetch(cap.url, { method: "PUT", body: "token=evil" })).status,
    ).toBe(404);
    await new Promise((r) => setTimeout(r, 20));
    expect(s.settled).toBe(false);
    await post(cap.url, "token=good");
    expect(await cap.token).toBe("good");
  });

  it("rejects an empty token and re-shows the form", async () => {
    const cap = await start();
    const s = settledFlag(cap.token);
    const res = await post(cap.url, "token=%20%20");
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('type="password"');
    expect(html).toContain("Please paste");
    await new Promise((r) => setTimeout(r, 20));
    expect(s.settled).toBe(false);
    await post(cap.url, "token=ok");
    await cap.token;
  });

  it("rejects oversized bodies", async () => {
    const cap = await start();
    const res = await post(cap.url, "token=" + "a".repeat(40_000)).catch(
      () => null,
    );
    if (res) expect(res.status).toBe(413);
    await post(cap.url, "token=ok");
    expect(await cap.token).toBe("ok");
  });

  it("times out with a connect_timeout error and frees the port", async () => {
    const cap = await start({ timeoutMs: 50 });
    const err = await cap.token.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BazaarToolError);
    expect((err as BazaarToolError).kind).toBe("connect_timeout");
    expect(userMessage(err)).toBe(
      "The token page timed out — ask me to connect again.",
    );
    expect(userMessage(err)).not.toMatch(/rejected/);
    await expect(fetch(cap.url)).rejects.toThrow();
  });

  it("a paste whose body finishes arriving after the timeout never gets the Connected page", async () => {
    const cap = await start({ timeoutMs: 150 });
    const u = new URL(cap.url);
    const outcome = new Promise<{
      status?: number;
      body?: string;
      error?: string;
    }>((resolve) => {
      const req = request(
        {
          host: u.hostname,
          port: u.port,
          path: u.pathname,
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": "20",
          },
        },
        (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode, body }));
          res.on("error", (e) => resolve({ error: String(e) }));
        },
      );
      req.on("error", (e) => resolve({ error: String(e) }));
      req.write("token=late");
      setTimeout(() => req.end("tokenxxxxx"), 300);
    });
    const r = await outcome;
    expect(r.status === 200 || (r.body ?? "").includes("Connected")).toBe(
      false,
    );
    expect(
      (await cap.token.catch((e: unknown) => e)) as BazaarToolError,
    ).toMatchObject({ kind: "connect_timeout" });
  });

  it("when two posts race, only one gets the Connected page", async () => {
    const cap = await start();
    const results = await Promise.allSettled(
      [post(cap.url, "token=first"), post(cap.url, "token=second")].map((p) =>
        p.then(async (r) => ({ status: r.status, body: await r.text() })),
      ),
    );
    const wins = results.filter(
      (r) =>
        r.status === "fulfilled" &&
        r.value.status === 200 &&
        r.value.body.includes("Connected"),
    );
    expect(wins).toHaveLength(1);
    expect(["first", "second"]).toContain(await cap.token);
  });

  it("cancel rejects the token and frees the port", async () => {
    const cap = await start();
    cap.cancel();
    await expect(cap.token).rejects.toMatchObject({ kind: "connect_timeout" });
    await expect(fetch(cap.url)).rejects.toThrow();
  });

  it("supports two sequential captures", async () => {
    for (const t of ["one", "two"]) {
      const cap = await start();
      await post(cap.url, "token=" + t);
      expect(await cap.token).toBe(t);
    }
  });
});
