import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  isLoopbackUrl,
  mockAppId,
  stopOnStdinClose,
} from "../src/dev/dev-provider.ts";
import {
  addressesFor,
  defaultPeople,
  emailFor,
  handleFor,
  rolesFromBrief,
  slug,
} from "../src/dev/people.ts";
import { addIgnores, setEnv } from "../src/tools/dev.ts";

const BRIEF = `# Dinners: brief

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Aaron (owner) | runs it from Claude | yes |
| Host | claims a week | yes |
| Guest | RSVPs | yes |
| Passer-by | reads the public page | no |

## Screens
| Not a role | x | yes |
`;

describe("test people", () => {
  it("slugs names", () => {
    expect(slug("Dana (host)")).toBe("dana");
    expect(slug("Mary-Jo O'Neil")).toBe("maryjooneil");
    expect(slug("José")).toBe("jose");
    expect(slug("You")).toBe("you");
    expect(slug("(host)")).toBe("");
    expect(() => emailFor("(host)")).toThrow(/letter or digit/);
  });

  it("gives you localhost and 127.0.0.1, everyone else <slug>.localhost, on the given port", () => {
    expect(addressesFor(["you", "Dana (host)", "Sam"], 5180)).toEqual({
      you: ["http://localhost:5180/", "http://127.0.0.1:5180/"],
      "Dana (host)": ["http://dana.localhost:5180/"],
      Sam: ["http://sam.localhost:5180/"],
    });
  });

  it("uses example.com emails and valid handles", () => {
    expect(emailFor("you")).toBe("you@example.com");
    expect(emailFor("Dana (host)")).toBe("dana@example.com");
    for (const h of [
      handleFor("Sam"),
      handleFor("Dana"),
      handleFor("Bartholomew Longname"),
      handleFor("Sam", 2),
    ]) {
      expect(h).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
      expect(h.length).toBeGreaterThanOrEqual(4);
      expect(h.length).toBeLessThanOrEqual(15);
    }
    expect(handleFor("Sam", 2)).not.toBe(handleFor("Sam"));
  });

  it("reads roles from the brief, without the owner or people who don't log in", () => {
    expect(rolesFromBrief(BRIEF)).toEqual(["host", "guest"]);
    expect(defaultPeople(BRIEF)).toEqual(["you", "Dana (host)", "Sam (guest)"]);
  });

  it("defaults to Dana and Sam without a usable brief", () => {
    expect(defaultPeople()).toEqual(["you", "Dana", "Sam"]);
    expect(defaultPeople("# brief\n\nNo table here.")).toEqual([
      "you",
      "Dana",
      "Sam",
    ]);
    expect(
      defaultPeople(
        "## Who uses it\n| Who | What | Login |\n|---|---|---|\n| <e.g. Anyone> | x | yes |\n",
      ),
    ).toEqual(["you", "Dana", "Sam"]);
  });

  it("uses one role for both people when the brief has one", () => {
    expect(
      defaultPeople(
        "## Who uses it\n| Who | What | Login |\n|---|---|---|\n| Parents | sign up | yes |\n",
      ),
    ).toEqual(["you", "Dana (parents)", "Sam (parents)"]);
  });
});

describe("dev provider helpers", () => {
  it("recognizes loopback URLs only", () => {
    for (const u of [
      "http://127.0.0.1:3377",
      "http://localhost:1",
      "http://dana.localhost:5173/",
      "http://[::1]:3000",
    ]) {
      expect(isLoopbackUrl(u)).toBe(true);
    }
    for (const u of [
      "https://cloud.bzr.dev",
      "http://192.168.1.2:3377",
      "http://localhost.evil.com",
      "nonsense",
    ]) {
      expect(isLoopbackUrl(u)).toBe(false);
    }
  });

  it("names the test app local-<project dir>", () => {
    expect(mockAppId("/home/a/dinner-club")).toBe("local-dinner-club");
    expect(mockAppId("/home/a/My App!")).toBe("local-my-app");
  });

  it("sets env keys and keeps other lines", () => {
    expect(setEnv(undefined, { A: "1" })).toBe("A=1\n");
    expect(setEnv("# hi\nA=old\nB=keep\n", { A: "1", C: "3" })).toBe(
      "# hi\nA=1\nB=keep\nC=3\n",
    );
    expect(
      setEnv("export A=old\nB=keep\nA=dup\n export A=dup2\n", { A: "1" }),
    ).toBe("export A=1\nB=keep\n");
    expect(setEnv("B=keep\r\nA=old\r\n", { A: "1", C: "3" })).toBe(
      "B=keep\r\nA=1\r\nC=3\r\n",
    );
  });

  it("adds missing gitignore entries only", () => {
    expect(
      addIgnores(undefined, [".bazaar-dev/", ".env.development.local"]),
    ).toBe(".bazaar-dev/\n.env.development.local\n");
    expect(
      addIgnores("node_modules\n.bazaar-dev\n", [
        ".bazaar-dev/",
        ".env.development.local",
      ]),
    ).toBe("node_modules\n.bazaar-dev\n.env.development.local\n");
    expect(addIgnores("dist", [".env.development.local"])).toBe(
      "dist\n.env.development.local\n",
    );
    for (const present of [
      "/.bazaar-dev",
      ".bazaar-dev",
      ".bazaar-dev/",
      "/.bazaar-dev/",
    ]) {
      expect(
        addIgnores(`${present}\n/.env.development.local\n`, [
          ".bazaar-dev/",
          ".env.development.local",
        ]),
      ).toBe(`${present}\n/.env.development.local\n`);
    }
    expect(addIgnores("dist\r\n", [".bazaar-dev/"])).toBe(
      "dist\r\n.bazaar-dev/\r\n",
    );
  });

  it("stops the provider when stdin closes", async () => {
    const stdin = new PassThrough();
    const stop = vi.fn(async () => {});
    const exited = new Promise<void>((r) =>
      stopOnStdinClose({ stop }, stdin, r),
    );
    expect(stop).not.toHaveBeenCalled();
    stdin.end();
    stdin.resume();
    await exited;
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
