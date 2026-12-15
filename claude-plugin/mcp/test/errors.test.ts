import { afterEach, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import {
  BazaarToolError,
  fromBazaarErrorType,
  userMessage,
} from "../src/errors.js";

describe("errors", () => {
  it("expired and not_connected tell the user to run bazaar_connect", () => {
    expect(userMessage(new BazaarToolError("expired"))).toContain(
      "bazaar_connect",
    );
    expect(userMessage(new BazaarToolError("not_connected"))).toContain(
      "bazaar_connect",
    );
  });

  it("maps Bazaar error types to kinds", () => {
    expect(fromBazaarErrorType(2)).toBe("no_permission");
    expect(fromBazaarErrorType(6)).toBe("already_exists");
    expect(fromBazaarErrorType(0)).toBe("bad_request");
    expect(fromBazaarErrorType(22)).toBe("rate_limited");
    expect(fromBazaarErrorType(999)).toBe("unknown");
  });

  it("redacts and caps every detail, whatever layer it came from", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJl";
    for (const kind of [
      "network",
      "unknown",
      "bad_request",
      "local",
    ] as const) {
      const msg = userMessage(
        new BazaarToolError(
          kind,
          `socket said Bearer abc123 ${jwt} ${"x".repeat(500)}`,
        ),
      );
      expect(msg, kind).not.toContain(jwt);
      expect(msg, kind).not.toContain("abc123");
      expect(msg, kind).toContain("[redacted]");
      expect(msg.length, kind).toBeLessThan(300);
    }
  });

  it("local errors are about this computer, not Bazaar", () => {
    expect(
      userMessage(new BazaarToolError("local", "Couldn't write /x: EACCES")),
    ).toBe("Couldn't write /x: EACCES");
    const fsErr = Object.assign(
      new Error("EACCES: permission denied, open '/x'"),
      { code: "EACCES", syscall: "open" },
    );
    expect(userMessage(fsErr)).toBe(
      "A file operation on this computer failed (EACCES).",
    );
  });

  it("the token page timeout has its own plain message", () => {
    expect(userMessage(new BazaarToolError("connect_timeout"))).toBe(
      "The token page timed out — ask me to connect again.",
    );
  });

  it("returns a generic message for unknown errors without the stack", () => {
    const e = new Error("x");
    const msg = userMessage(e);
    expect(msg).not.toContain("at ");
    expect(msg).not.toContain(e.stack ?? "never");
    expect(msg.length).toBeGreaterThan(0);
  });
});

describe("config", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("strips a trailing slash from BAZAAR_URL", () => {
    process.env.BAZAAR_URL = "https://x.test/";
    expect(config().baseUrl).toBe("https://x.test");
  });

  it("defaults to the hosted cloud", () => {
    delete process.env.BAZAAR_URL;
    expect(config().baseUrl).toBe("https://cloud.bzr.dev");
  });

  it("uses XDG_CONFIG_HOME for configDir", () => {
    process.env.XDG_CONFIG_HOME = "/tmp/xdg";
    expect(config().configDir).toBe("/tmp/xdg/bazaar-mcp");
  });
});
