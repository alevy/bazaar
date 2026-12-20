import { describe, expect, it } from "vitest";
import {
  redact,
  throwIfErrorBody,
  toError,
} from "../src/bazaar-client/http.ts";
import { toApp } from "../src/bazaar-client/dashboard.ts";
import { userMessage } from "../src/errors.ts";

const T = "tok.en.value";

describe("toError", () => {
  it.each([
    [401, {}, "expired"],
    [403, { type: 31 }, "bad_request"],
    [403, { error: { type: 31 } }, "bad_request"],
    [403, { message: "nope" }, "no_permission"],
    [404, { message: "gone" }, "not_found"],
    [429, {}, "rate_limited"],
    [400, { message: "bad" }, "bad_request"],
    [500, {}, "unknown"],
  ])("%i %j -> %s", (status, body, kind) => {
    expect(toError(status, body, T).kind).toBe(kind);
  });

  it("profile-incomplete carries the fixed detail", () => {
    expect(toError(403, { type: 31 }, T).detail).toBe(
      "finish your Bazaar profile at cloud.bzr.dev",
    );
  });
});

describe("throwIfErrorBody", () => {
  it("maps profile-incomplete error bodies", () => {
    expect(() =>
      throwIfErrorBody({ error: { type: 31, message: "x" } }, T),
    ).toThrowError(/profile/);
  });
  it("ignores bodies without error", () => {
    expect(() => throwIfErrorBody({ data: {} }, T)).not.toThrow();
  });
});

describe("redact", () => {
  it("removes Bearer credentials and bare JWTs", () => {
    const jwt = "eyJhbGciOi.eyJzdWIiOiIx.c2ln";
    const out = redact(`Authorization: Bearer abc123 and ${jwt}`, T);
    expect(out).not.toContain("abc123");
    expect(out).not.toContain(jwt);
    const e = toError(400, { message: `echo Bearer secret ${jwt}` }, T);
    expect(userMessage(e)).not.toMatch(/secret|eyJ/);
  });
});

describe("toApp ownerType inference", () => {
  const raw = { id: "a", name: "n", url: "u", redirectUris: [] };
  it("org when ownerId differs from the user", () => {
    expect(toApp({ ...raw, ownerId: "org1" }, "me").ownerType).toBe("org");
  });
  it("user when ownerId matches", () => {
    expect(toApp({ ...raw, ownerId: "me" }, "me").ownerType).toBe("user");
  });
  it("respects an explicit ownerType", () => {
    expect(
      toApp({ ...raw, ownerId: "me", ownerType: "org" }, "me").ownerType,
    ).toBe("org");
  });
});
