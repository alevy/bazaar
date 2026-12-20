import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io } from "socket.io-client";
import { DashboardClient } from "../src/bazaar-client/dashboard.ts";
import { pkce } from "../src/bazaar-client/pkce.ts";
import { BazaarToolError, userMessage } from "../src/errors.ts";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.ts";

let mock: MockBazaar;
let token: string;
let client: DashboardClient;
const REDIRECT = "http://localhost:5173/cb";

beforeAll(async () => {
  mock = await startMockBazaar();
  token = await mock.devLogin("owner@example.com");
  client = new DashboardClient(mock.url, token);
});
afterAll(async () => {
  await mock?.close();
});

const newApp = (name: string) =>
  client.createApp({
    name,
    url: "http://localhost:5173",
    redirectUris: [REDIRECT],
  });

describe("pkce", () => {
  it("challenge is base64url(sha256(verifier)) and verifier is 43-128 chars", async () => {
    const { verifier, challenge } = await pkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(challenge).toBe(
      createHash("sha256").update(verifier).digest("base64url"),
    );
  });
});

describe("DashboardClient", () => {
  it("me returns the user with orgs", async () => {
    const me = await client.me();
    expect(me.email).toBe("owner@example.com");
    expect(me.id).toBeTruthy();
    expect(Array.isArray(me.orgs)).toBe(true);
  });

  it("createApp then listApps includes it", async () => {
    const app = await newApp("created");
    expect(app.ownerType).toBe("user");
    expect(app.redirectUris).toEqual([REDIRECT]);
    expect((await client.listApps()).map((a) => a.id)).toContain(app.id);
  });

  it("updateApp replaces redirectUris", async () => {
    const app = await newApp("upd");
    const out = await client.updateApp(app.id, {
      redirectUris: ["http://localhost:9999/x"],
    });
    expect(out.redirectUris).toEqual(["http://localhost:9999/x"]);
    expect(out.name).toBe("upd");
    expect((await client.getApp(app.id)).redirectUris).toEqual([
      "http://localhost:9999/x",
    ]);
  });

  it("deleteApp then getApp throws not_found", async () => {
    const app = await newApp("del");
    await client.deleteApp(app.id);
    await expect(client.getApp(app.id)).rejects.toMatchObject({
      kind: "not_found",
    });
  });

  it("authorizeApp returns a token that connects over socket.io", async () => {
    const app = await newApp("auth");
    const { token: appToken, dataUri } = await client.authorizeApp(
      app.id,
      REDIRECT,
    );
    expect(appToken).toBeTruthy();
    const socket = io(dataUri, {
      auth: { token: appToken },
      reconnection: false,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", (e) => reject(e));
      });
      expect(socket.connected).toBe(true);
    } finally {
      socket.close();
    }
  });

  it("authorizeApp with an unregistered redirect uri is bad_request", async () => {
    const app = await newApp("badredirect");
    await expect(
      client.authorizeApp(app.id, "http://evil.example/cb"),
    ).rejects.toMatchObject({ kind: "bad_request" });
  });

  it("unreachable server is network", async () => {
    const dead = new DashboardClient("http://127.0.0.1:1", token);
    await expect(dead.listApps()).rejects.toMatchObject({ kind: "network" });
  });

  describe("with a revoked (wrong) token", () => {
    it("every method throws expired and never leaks the token", async () => {
      const i = token.length - 3; // mid-signature: the final base64url char can carry unused bits
      const bad =
        token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
      const c = new DashboardClient(mock.url, bad);
      const calls: Array<() => Promise<unknown>> = [
        () => c.me(),
        () => c.listApps(),
        () => c.getApp("x"),
        () =>
          c.createApp({
            name: "n",
            url: "http://localhost:1",
            redirectUris: [],
          }),
        () => c.updateApp("x", { name: "n" }),
        () => c.deleteApp("x"),
        () => c.authorizeApp("x", REDIRECT),
      ];
      for (const call of calls) {
        const err = (await call().catch((e) => e)) as BazaarToolError;
        expect(err).toBeInstanceOf(BazaarToolError);
        expect(err.kind).toBe("expired");
        for (const s of [
          String(err),
          err.detail ?? "",
          userMessage(err),
          err.message,
          err.stack ?? "",
        ]) {
          expect(s).not.toContain(bad);
          expect(s).not.toContain(token);
        }
      }
    });

    it("server messages that echo the token are redacted", async () => {
      const { toError } = await import("../src/bazaar-client/http.ts");
      const err = toError(400, { message: `bad thing ${token} here` }, token);
      expect(err.detail).not.toContain(token);
      expect(userMessage(err)).not.toContain(token);
    });
  });
});
