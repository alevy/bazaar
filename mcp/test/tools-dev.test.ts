import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DashboardClient } from "../src/bazaar-client/dashboard.ts";
import { DevMockProvider, RESET_MESSAGE } from "../src/dev/dev-provider.ts";
import { workspaceMock } from "./mock-bazaar.ts";
import { buildServer } from "../src/server.ts";
import { register as registerDev } from "../src/tools/dev.ts";

const BRIEF = `# Dinners: brief

## Who uses it

| Who | What they do in the app | Needs a Bazaar login? |
|---|---|---|
| Aaron (owner) | runs it from Claude | yes |
| Host | claims a week | yes |
| Guest | RSVPs | yes |
`;

type Call = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<{ isError: boolean; text: string }>;
type Peek = {
  mock: { pid: number; onExit(cb: () => void): void } | undefined;
  people: { token: string }[];
  sessions: Map<string, { token: string }>;
};
const peek = (p: DevMockProvider) => p as unknown as Peek;

const dirs: string[] = [];
/** Per test: its providers, every tool output, and every token the providers held. */
let providers: DevMockProvider[] = [];
let outputs: string[] = [];
let tokens = new Set<string>();

function collectTokens(): void {
  for (const p of providers) {
    for (const person of peek(p).people) tokens.add(person.token);
    for (const s of peek(p).sessions.values()) tokens.add(s.token);
  }
}

async function project(devPort = 5191): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bazaar-devproj-"));
  dirs.push(dir);
  await writeFile(
    join(dir, "bazaar.json"),
    JSON.stringify({ appId: "", devPort, pagesUrl: "" }),
  );
  await mkdir(join(dir, "docs"));
  await writeFile(join(dir, "docs", "brief.md"), BRIEF);
  await writeFile(join(dir, ".gitignore"), "node_modules\n");
  return dir;
}

async function connect(
  projectDir: string,
): Promise<{ dev: DevMockProvider; call: Call }> {
  const dev = new DevMockProvider({ projectDir, mock: workspaceMock() });
  providers.push(dev);
  const server = buildServer(dev);
  registerDev(server, { auth: dev, dev });
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call: Call = async (name, args = {}) => {
    collectTokens();
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const text = r.content[0]!.text;
    outputs.push(text);
    collectTokens();
    return { isError: !!r.isError, text };
  };
  return { dev, call };
}

const idOf = async (call: Call) =>
  /Id: (\S+)/.exec((await call("bazaar_whoami")).text)![1]!;

/** A started test copy for one test: you, Dana (host), Sam (guest) on dev port 5191. */
let dir: string;
let dev: DevMockProvider;
let call: Call;
let appId: string;

async function started(): Promise<void> {
  const r = await call("dev_start");
  expect(r.isError).toBe(false);
  appId = dev.state().appId;
}

beforeEach(async () => {
  providers = [];
  outputs = [];
  tokens = new Set();
  dir = await project();
  ({ dev, call } = await connect(dir));
});

afterEach(async () => {
  collectTokens();
  for (const p of providers) await p.stop();
  // No tool output ever holds a token.
  for (const out of outputs) {
    expect(out).not.toMatch(/eyJ[\w-]+\.[\w-]+/);
    expect(out).not.toMatch(/Bearer/i);
    for (const t of tokens) expect(out).not.toContain(t);
  }
});

afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe("dev tools", () => {
  it("dev_start creates you plus two people from the brief, writes the env file and gitignore", async () => {
    const r = await call("dev_start");
    expect(r.isError).toBe(false);
    const s = dev.state();
    expect(s.appId).toMatch(/^local-bazaar-devproj-/);
    expect(s.mockUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(s.people.map((p) => p.name)).toEqual([
      "you",
      "Dana (host)",
      "Sam (guest)",
    ]);
    expect(s.people.map((p) => p.email)).toEqual([
      "you@example.com",
      "dana@example.com",
      "sam@example.com",
    ]);
    expect(s.people[0]!.addresses).toEqual([
      "http://localhost:5191/",
      "http://127.0.0.1:5191/",
    ]);
    expect(s.people[1]!.addresses).toEqual(["http://dana.localhost:5191/"]);
    for (const p of s.people) {
      expect(r.text).toContain(p.email);
      for (const addr of p.addresses) expect(r.text).toContain(addr);
    }
    const env = await readFile(join(dir, ".env.development.local"), "utf8");
    expect(env).toContain(`VITE_BAZAAR_URI=${s.mockUrl}\n`);
    expect(env).toContain(`VITE_BAZAAR_APP_ID=${s.appId}\n`);
    expect(env).toContain(`VITE_OWNER_ID=${s.people[0]!.id}\n`);
    const ignore = await readFile(join(dir, ".gitignore"), "utf8");
    expect(ignore).toBe("node_modules\n.bazaar-dev/\n.env.development.local\n");
    // Test ids never reach bazaar.json.
    expect(
      JSON.parse(await readFile(join(dir, "bazaar.json"), "utf8")).appId,
    ).toBe("");
    expect(tokens.size).toBeGreaterThanOrEqual(3);
  });

  it("a second dev_start changes nothing, and points new names at dev_people_add", async () => {
    await started();
    const before = dev.state();
    const files = await Promise.all(
      [".env.development.local", ".gitignore"].map((f) => stat(join(dir, f))),
    );
    const r = await call("dev_start", { people: ["Zed", "Dana"] });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/already running/);
    expect(r.text).toContain(
      "Zed isn't a test person yet: add them with dev_people_add",
    );
    expect(r.text).not.toMatch(/Dana.*isn't/);
    expect(dev.state()).toEqual(before);
    const after = await Promise.all(
      [".env.development.local", ".gitignore"].map((f) => stat(join(dir, f))),
    );
    expect(after.map((s) => s.mtimeMs)).toEqual(files.map((s) => s.mtimeMs));
  });

  it("dev_start on a running copy repairs a deleted env file", async () => {
    await started();
    await unlink(join(dir, ".env.development.local"));
    expect((await call("dev_start")).isError).toBe(false);
    expect(
      await readFile(join(dir, ".env.development.local"), "utf8"),
    ).toContain(`VITE_BAZAAR_APP_ID=${appId}`);
  });

  it("dev_start with a new devPort re-registers everyone's addresses for it", async () => {
    await started();
    const r = await call("dev_start", { devPort: 5199 });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("now use port 5199");
    expect(r.text).toContain("http://dana.localhost:5199/");
    const s = dev.state();
    expect(s.people[0]!.addresses).toEqual([
      "http://localhost:5199/",
      "http://127.0.0.1:5199/",
    ]);
    const app = await (await dev.dashboard()).getApp(appId);
    for (const p of s.people)
      for (const a of p.addresses) expect(app.redirectUris).toContain(a);
    expect(app.redirectUris).toContain("http://dana.localhost:5191/");
    // Redeemed share/invite links land on the app url, so it follows the new port.
    expect(app.url).toBe("http://localhost:5199/");
    // A later dev_start without devPort keeps the port in use.
    await call("dev_start");
    expect(dev.state().people[1]!.addresses).toEqual([
      "http://dana.localhost:5199/",
    ]);
    // Dana can still authorize (her new address is registered).
    await call("dev_as", { person: "Dana" });
    expect(
      (
        await call("collection_insert_many", {
          appId,
          collection: "notes",
          docs: [{ id: "n1" }],
        })
      ).isError,
    ).toBe(false);
    // Moving back to a port whose addresses are all registered still moves the app url.
    expect((await call("dev_start", { devPort: 5191 })).isError).toBe(false);
    expect((await (await dev.dashboard()).getApp(appId)).url).toBe(
      "http://localhost:5191/",
    );
  });

  it("dev_as Dana writes into Dana's data; you read it after Dana grants access", async () => {
    await started();
    const youId = await idOf(call);
    expect((await call("dev_as", { person: "Dana" })).text).toContain(
      "Dana (host)",
    );
    expect(dev.current()).toBe("Dana (host)");
    const danaId = await idOf(call);
    expect(danaId).not.toBe(youId);
    expect((await call("apps_list")).text).toContain(appId);
    const ins = await call("collection_insert_many", {
      appId,
      collection: "dinners",
      docs: [{ id: "d1", what: "soup" }],
    });
    expect(ins.isError).toBe(false);

    // Without a grant, you can't read Dana's data.
    await call("dev_as", { person: "you" });
    const refused = await call("collection_query", {
      appId,
      collection: "dinners",
      ownerId: danaId,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("soup");

    await call("dev_as", { person: "Dana" });
    const grant = await call("permissions_grant", {
      appId,
      collection: "dinners",
      granteeType: "user",
      granteeId: youId,
      types: ["read"],
    });
    expect(grant.isError).toBe(false);

    await call("dev_as", { person: "you" });
    expect(
      (await call("collection_query", { appId, collection: "dinners" })).text,
    ).not.toContain("soup");
    const shared = await call("collection_query", {
      appId,
      collection: "dinners",
      ownerId: danaId,
    });
    expect(shared.isError).toBe(false);
    expect(shared.text).toContain("soup");

    // Sam got no grant: still refused.
    await call("dev_as", { person: "Sam" });
    const sam = await call("collection_query", {
      appId,
      collection: "dinners",
      ownerId: danaId,
    });
    expect(sam.isError).toBe(true);
    expect(sam.text).not.toContain("soup");
  });

  it("refuses apps other than the test app", async () => {
    await started();
    const r = await call("collection_query", {
      appId: "someone-elses",
      collection: "dinners",
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not found/i);
    await expect(dev.appSession("someone-elses")).rejects.toMatchObject({
      kind: "not_found",
    });
  });

  it("dev_as refuses an unknown person, including a name without letters", async () => {
    await started();
    for (const person of ["Nobody", "(host)"]) {
      const r = await call("dev_as", { person });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("no test person called");
      expect(r.text).toContain("Dana (host)");
    }
  });

  it("dev_people_add adds Priya without a restart, keeps the data and other redirect URIs", async () => {
    await started();
    await call("dev_as", { person: "Dana" });
    await call("collection_insert_many", {
      appId,
      collection: "dinners",
      docs: [{ id: "d1", what: "soup" }],
    });
    // Someone changes the test app's redirect URIs out of band.
    const owner = peek(dev).people[0]!.token;
    const ownerDash = new DashboardClient(dev.state().mockUrl, owner);
    const cur = await ownerDash.getApp(appId);
    await ownerDash.updateApp(appId, {
      redirectUris: [...cur.redirectUris, "http://extra.localhost:7000/"],
    });
    // Reads are live, not a snapshot from dev_start.
    expect(
      (await (await dev.dashboard()).getApp(appId)).redirectUris,
    ).toContain("http://extra.localhost:7000/");

    const before = dev.state();
    const r = await call("dev_people_add", { names: ["Priya", "Dana"] });
    expect(r.isError).toBe(false);
    const s = dev.state();
    expect(s.mockUrl).toBe(before.mockUrl);
    expect(s.people.map((p) => p.name)).toEqual([
      "you",
      "Dana (host)",
      "Sam (guest)",
      "Priya",
    ]);
    expect(r.text).toContain("priya@example.com");
    expect(r.text).toContain("http://priya.localhost:5191/");
    const uris = (await ownerDash.getApp(appId)).redirectUris;
    expect(uris).toContain("http://extra.localhost:7000/");
    expect(uris).toContain("http://priya.localhost:5191/");
    expect(uris).toContain("http://dana.localhost:5191/");

    await call("dev_as", { person: "Dana" });
    expect(
      (await call("collection_query", { appId, collection: "dinners" })).text,
    ).toContain("soup");
    // Priya can authorize (her address is a registered redirect URI) and work in her own data.
    await call("dev_as", { person: "priya" });
    expect(
      (
        await call("collection_insert_many", {
          appId,
          collection: "notes",
          docs: [{ id: "n1" }],
        })
      ).isError,
    ).toBe(false);
  });

  it("killing the mock makes the next data call say the test copy was reset", async () => {
    await started();
    await call("dev_as", { person: "Dana" });
    await call("collection_insert_many", {
      appId,
      collection: "dinners",
      docs: [{ id: "d1", what: "soup" }],
    });
    const mock = peek(dev).mock!;
    const gone = new Promise<void>((r) => mock.onExit(() => r()));
    process.kill(mock.pid, "SIGKILL");
    await gone;
    const r = await call("collection_query", { appId, collection: "dinners" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(RESET_MESSAGE);
    await expect(dev.dashboard()).rejects.toMatchObject({
      kind: "local",
      detail: RESET_MESSAGE,
    });
    expect((await call("dev_as", { person: "Dana" })).text).toContain(
      RESET_MESSAGE,
    );

    // dev_start again: a fresh copy, and it says so.
    const again = await call("dev_start");
    expect(again.isError).toBe(false);
    expect(again.text).toMatch(/fresh test copy/);
    expect(again.text).toMatch(/log in again/);
    await call("dev_as", { person: "Dana" });
    expect(
      (await call("collection_query", { appId, collection: "dinners" })).text,
    ).not.toContain("soup");
  });

  it("dev_stop stops it; later calls say so", async () => {
    await started();
    expect((await call("dev_stop")).text).toMatch(/gone/);
    expect((await call("collections_list", { appId })).text).toContain(
      RESET_MESSAGE,
    );
    expect((await call("dev_stop")).text).toMatch(/isn't running/);
  });

  it("before dev_start, tools say to run it", async () => {
    const r = await call("collection_query", { appId: "x", collection: "y" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Run dev_start first/);
  });

  it("a second project gets its own mock port and its own addresses", async () => {
    const one = await connect(await project(5201));
    const two = await connect(await project(5202));
    expect((await one.call("dev_start", { people: ["Lee"] })).isError).toBe(
      false,
    );
    expect((await two.call("dev_start", { people: ["Lee"] })).isError).toBe(
      false,
    );
    const [a, b] = [one.dev.state(), two.dev.state()];
    expect(a.mockUrl).not.toBe(b.mockUrl);
    expect(a.people[1]!.addresses).toEqual(["http://lee.localhost:5201/"]);
    expect(b.people[1]!.addresses).toEqual(["http://lee.localhost:5202/"]);
  });

  it("refuses to start when BAZAAR_URL isn't loopback", async () => {
    process.env.BAZAAR_URL = "https://cloud.bzr.dev";
    try {
      const r = await call("dev_start");
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/only runs on this computer/);
      expect(dev.running).toBe(false);
    } finally {
      delete process.env.BAZAAR_URL;
    }
  });
});
