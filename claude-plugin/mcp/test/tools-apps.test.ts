import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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
import type { AuthProvider } from "../src/auth/provider.js";
import { PastedTokenProvider } from "../src/auth/pasted-token.js";
import { DashboardClient } from "../src/bazaar-client/dashboard.js";
import { loadCredentials, saveCredentials } from "../src/credentials.js";
import { BazaarToolError } from "../src/errors.js";
import { buildServer } from "../src/server.js";
import { withData } from "../src/tools/format.js";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.js";

const connectMock = vi.hoisted(() => vi.fn());
vi.mock("../src/bazaar-client/data.js", () => ({
  DataClient: { connect: connectMock },
}));

let mock: MockBazaar;
let token: string;
let dir: string;

beforeAll(async () => {
  mock = await startMockBazaar();
  token = await mock.devLogin("tools@example.com");
});
afterAll(async () => {
  await mock?.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bazaar-tools-"));
  process.env.XDG_CONFIG_HOME = dir;
  process.env.BAZAAR_URL = mock.url;
});
afterEach(async () => {
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.BAZAAR_URL;
  await rm(dir, { recursive: true, force: true });
});

/** A token page the test controls: `deliver` plays the user pasting into it. */
function page() {
  let deliver!: (t: string) => void;
  const tokenP = new Promise<string>((r) => (deliver = r));
  return {
    url: "http://127.0.0.1:1/abc",
    deliver,
    startCapture: async () => ({
      url: "http://127.0.0.1:1/abc",
      token: tokenP,
      cancel() {},
    }),
  };
}

async function setup(startCapture = page().startCapture) {
  const provider = new PastedTokenProvider({ startCapture });
  const server = buildServer(provider);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: !!r.isError, text: r.content[0]!.text };
  };
  return { client, call, provider };
}

describe("tools", () => {
  it("lists exactly the 25 tools with annotations", async () => {
    const { client } = await setup();
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "apps_create",
        "apps_delete",
        "apps_get",
        "apps_list",
        "apps_update",
        "bazaar_connect",
        "bazaar_whoami",
        "collection_delete",
        "collection_export",
        "collection_get",
        "collection_insert_many",
        "collection_query",
        "collection_update",
        "collections_list",
        "granted_list",
        "groups_add_member",
        "groups_create",
        "groups_list",
        "groups_remove_member",
        "links_create",
        "links_delete",
        "links_list",
        "permissions_grant",
        "permissions_list",
        "permissions_revoke",
      ].sort(),
    );
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    for (const n of ["bazaar_whoami", "apps_list", "apps_get"])
      expect(by[n]?.readOnlyHint).toBe(true);
    expect(by.apps_delete?.destructiveHint).toBe(true);
    for (const n of ["collections_list", "collection_query", "collection_get"])
      expect(by[n]?.readOnlyHint).toBe(true);
    expect(by.collection_export?.readOnlyHint).toBe(false);
    expect(by.collection_export?.destructiveHint).toBe(true);
    expect(by.apps_update?.destructiveHint).toBe(true);
    expect(by.collection_delete?.destructiveHint).toBe(true);
    for (const n of [
      "permissions_list",
      "links_list",
      "granted_list",
      "groups_list",
    ])
      expect(by[n]?.readOnlyHint).toBe(true);
    for (const n of [
      "permissions_revoke",
      "links_delete",
      "groups_remove_member",
    ])
      expect(by[n]?.destructiveHint).toBe(true);
    for (const n of ["collection_insert_many", "collection_update"])
      expect(by[n]?.readOnlyHint).toBe(false);
    expect(tools.find((t) => t.name === "bazaar_connect")!.description).toMatch(
      /never ask the user to paste a token/i,
    );
  });

  it("errors with bazaar_connect hint before connecting", async () => {
    const { call } = await setup();
    const r = await call("apps_list");
    expect(r.isError).toBe(true);
    expect(r.text).toContain("bazaar_connect");
  });

  it("connect is two-phase: returns the page URL at once, then reports Connected", async () => {
    const pg = page();
    const { call, provider } = await setup(pg.startCapture);
    const first = await call("bazaar_connect");
    expect(first.isError).toBe(false);
    expect(first.text).toContain(pg.url);
    expect(first.text).toMatch(/never in this chat/);
    expect(first.text).toMatch(/first send them a message with this link/);
    expect(first.text).toMatch(
      /Only after that, call bazaar_connect with waitSeconds: 30/,
    );
    expect(first.text).not.toMatch(/Tell me when you're done/);
    const again = await call("bazaar_connect");
    expect(again.text).toMatch(/still waiting/i);
    expect(again.text).toMatch(/page is still open/);
    expect(again.text).toContain(pg.url);
    const who = await call("bazaar_whoami");
    expect(who.isError).toBe(false);
    expect(who.text).toMatch(/still waiting for the token page/);
    expect(who.text).toContain(pg.url);

    pg.deliver(token);
    await provider.settled();
    const done = await call("bazaar_connect");
    expect(done.isError).toBe(false);
    expect(done.text).toMatch(/^Connected as /);
    expect(done.text).not.toContain(token);
    expect((await call("bazaar_whoami")).text).toContain("Id:");
  });

  it("bazaar_connect with waitSeconds returns Connected once the paste arrives", async () => {
    const pg = page();
    const { call } = await setup(pg.startCapture);
    setTimeout(() => pg.deliver(token), 200);
    const r = await call("bazaar_connect", { waitSeconds: 1 });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Connected as /);
  });

  it("a timed-out bazaar_connect wait says the page is still open and how to keep waiting", async () => {
    const pg = page();
    const { call } = await setup(pg.startCapture);
    await call("bazaar_connect");
    const r = await call("bazaar_connect", { waitSeconds: 1 });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(pg.url);
    expect(r.text).toMatch(/page is still open/);
    expect(r.text).toMatch(/I'll keep waiting/);
    expect(r.text).toMatch(
      /If you haven't yet sent the user a message with this link, do that now/,
    );
    expect(r.text).toMatch(/waitSeconds: 120 to keep waiting/);
  });

  it("after the 120-second wait, bazaar_connect says to stop waiting instead of inviting a third wait", async () => {
    const pg = page();
    const { call, provider } = await setup(pg.startCapture);
    await call("bazaar_connect");
    const waited: number[] = [];
    vi.spyOn(provider, "waitForConnect").mockImplementation(
      async (ms: number) => {
        waited.push(ms);
        return { status: "pending", url: pg.url, started: false };
      },
    );
    const r = await call("bazaar_connect", { waitSeconds: 120 });
    expect(waited).toEqual([120_000]);
    expect(r.isError).toBe(false);
    expect(r.text).toContain(pg.url);
    expect(r.text).toMatch(/Stop waiting/);
    expect(r.text).toMatch(/stays open until it times out/);
    expect(r.text).toMatch(/tell you when they're done/);
    expect(r.text).not.toMatch(/waitSeconds: 120/);
    expect(r.text).not.toMatch(/I'll keep waiting/);
  });

  it("bazaar_connect's description makes the waitSeconds flow primary", async () => {
    const { client } = await setup();
    const d = (await client.listTools()).tools.find(
      (t) => t.name === "bazaar_connect",
    )!.description!;
    expect(d).toMatch(/First call it without waitSeconds/);
    expect(d).toMatch(
      /Then call it with waitSeconds \(a short first wait such as 30, then 120\)/,
    );
    expect(d).toMatch(/Wait at most twice/);
    expect(d).not.toMatch(
      /If the wait times out, the page is still open: call with waitSeconds: 120/,
    );
    expect(d).not.toMatch(
      /When the user says they are done, call bazaar_connect again/,
    );
  });

  it("bazaar_connect rejects waitSeconds above 120", async () => {
    const { call } = await setup();
    const r = await call("bazaar_connect", { waitSeconds: 121 });
    expect(r.isError).toBe(true);
  });

  it("after the token expires, bazaar_connect opens a new page instead of a stale Connected", async () => {
    let n = 0;
    const tokens: ((t: string) => void)[] = [];
    const { call, provider } = await setup(async () => ({
      url: `http://127.0.0.1:1/q${n++}`,
      token: new Promise<string>((r) => tokens.push(r)),
      cancel() {},
    }));
    await call("bazaar_connect");
    tokens[0]!(token);
    await provider.settled();
    expect((await call("apps_list")).isError).toBe(false);
    const c = (await loadCredentials())!;
    const parts = c.dashboardToken.split(".");
    parts[2] = (parts[2]![0] === "A" ? "B" : "A") + parts[2]!.slice(1);
    c.dashboardToken = parts.join(".");
    await saveCredentials(c);
    expect((await call("apps_list")).text).toContain("expired");
    const r = await call("bazaar_connect");
    expect(r.text).not.toMatch(/Connected as/);
    expect(r.text).toContain("http://127.0.0.1:1/q1");
    // whoami with a pending page and an expired saved token says it's waiting, not expired.
    const who = await call("bazaar_whoami");
    expect(who.isError).toBe(false);
    expect(who.text).toMatch(/still waiting for the token page/);
  });

  it("connect reports a failed page in one sentence and opens a new one", async () => {
    let n = 0;
    const { call, provider } = await setup(async () => ({
      url: `http://127.0.0.1:1/p${n}`,
      token:
        n++ === 0
          ? Promise.reject(new BazaarToolError("connect_timeout"))
          : new Promise<string>(() => {}),
      cancel() {},
    }));
    await call("bazaar_connect");
    await provider.settled();
    const r = await call("bazaar_connect");
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(
      /^The last token page timed out before a token was pasted\. I opened a new page/,
    );
    expect(r.text).toContain("http://127.0.0.1:1/p1");
  });

  it("connects, whoami, create, list, update, delete", async () => {
    const { call, provider } = await setup();
    await provider.connectWithToken(token);
    expect((await call("bazaar_whoami")).text).toContain("Id:");

    const created = await call("apps_create", {
      name: "T7",
      url: "http://localhost:5100/",
    });
    expect(created.isError).toBe(false);
    expect(created.text).toContain("Redirect URIs: http://localhost:5100/");
    const id = JSON.parse((await call("apps_list")).text).find(
      (a: any) => a.name === "T7",
    ).id as string;
    expect(JSON.parse((await call("apps_get", { appId: id })).text).id).toBe(
      id,
    );

    const u = await call("apps_update", {
      appId: id,
      addRedirectUris: ["http://localhost:5100/", "http://localhost:5100/cb"],
    });
    expect(u.text).toContain(
      "Redirect URIs are now: http://localhost:5100/, http://localhost:5100/cb",
    );
    const u2 = await call("apps_update", {
      appId: id,
      removeRedirectUris: ["http://localhost:5100/cb"],
      name: "T7b",
    });
    expect(u2.text).toContain(
      "Redirect URIs are now: http://localhost:5100/\n",
    );

    const dry = await call("apps_delete", { appId: id });
    expect(dry.text.startsWith("Would delete")).toBe(true);
    expect(
      JSON.parse((await call("apps_list")).text).some((a: any) => a.id === id),
    ).toBe(true);
    await call("apps_delete", { appId: id, confirm: true });
    expect(
      JSON.parse((await call("apps_list")).text).some((a: any) => a.id === id),
    ).toBe(false);
  });
});

describe("every connected tool without a usable connection", () => {
  const A = { appId: "app1" };
  const CASES: [string, Record<string, unknown>][] = [
    ["bazaar_whoami", {}],
    ["apps_list", {}],
    ["apps_get", A],
    ["apps_create", { name: "x", url: "http://localhost:1/" }],
    ["apps_update", { ...A, name: "y" }],
    ["apps_delete", { ...A, confirm: true }],
    ["collections_list", A],
    ["collection_query", { ...A, collection: "c" }],
    ["collection_get", { ...A, collection: "c", id: "1" }],
    ["collection_insert_many", { ...A, collection: "c", docs: [{ a: 1 }] }],
    ["collection_update", { ...A, collection: "c", id: "1", patch: { a: 2 } }],
    ["collection_delete", { ...A, collection: "c", ids: ["1"], confirm: true }],
    [
      "collection_export",
      {
        ...A,
        collection: "c",
        format: "json",
        path: "/tmp/bazaar-never-written.json",
      },
    ],
    ["permissions_list", A],
    [
      "permissions_grant",
      { ...A, collection: "c", granteeType: "any", types: ["read"] },
    ],
    ["permissions_revoke", { ...A, permissionId: "p", confirm: true }],
    ["links_list", A],
    ["links_create", { ...A, collection: "c", types: ["read"] }],
    ["links_delete", { ...A, linkId: "l", confirm: true }],
    ["granted_list", A],
    ["groups_list", A],
    ["groups_create", { ...A, name: "g", members: ["u"] }],
    ["groups_add_member", { ...A, groupId: "g", userId: "u" }],
    [
      "groups_remove_member",
      { ...A, groupId: "g", userId: "u", confirm: true },
    ],
  ];

  it("covers every tool except bazaar_connect", async () => {
    const { client } = await setup();
    const names = (await client.listTools()).tools
      .map((t) => t.name)
      .filter((n) => n !== "bazaar_connect");
    expect(CASES.map(([n]) => n).sort()).toEqual(names.sort());
  });

  for (const state of [
    "no credentials",
    "a revoked dashboard token",
  ] as const) {
    it(`each returns isError naming bazaar_connect with ${state}`, async () => {
      if (state === "a revoked dashboard token") {
        const parts = token.split(".");
        const sig = parts[2]!;
        parts[2] = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
        await saveCredentials({
          baseUrl: mock.url,
          dashboardToken: parts.join("."),
          userId: "u",
          userName: "n",
          appTokens: {},
        });
      }
      const { call } = await setup();
      for (const [name, args] of CASES) {
        const r = await call(name, args);
        expect(r.isError, name).toBe(true);
        expect(r.text, name).toContain("bazaar_connect");
        expect(r.text, name).not.toContain(token.split(".")[2]!);
      }
    });
  }
});

describe("app ownership", () => {
  it("apps_get, apps_update and apps_delete refuse an app the user doesn't manage", async () => {
    const stranger = await mock.devLogin("stranger@example.com");
    const other = await new DashboardClient(mock.url, stranger).createApp({
      name: "NotYours",
      url: "http://localhost:5999/",
      redirectUris: [],
    });
    const { call, provider } = await setup();
    await provider.connectWithToken(token);
    for (const [name, args] of [
      ["apps_get", { appId: other.id }],
      ["apps_update", { appId: other.id, name: "Mine now" }],
      ["apps_delete", { appId: other.id }],
      ["apps_delete", { appId: other.id, confirm: true }],
    ] as const) {
      const r = await call(name, args);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toContain("not one of your apps");
      expect(r.text, name).not.toContain("NotYours");
    }
    expect(
      (await new DashboardClient(mock.url, stranger).getApp(other.id)).name,
    ).toBe("NotYours");
  });

  it("apps_update with no fields changes nothing", async () => {
    const { call, provider } = await setup();
    await provider.connectWithToken(token);
    await call("apps_create", { name: "Noop", url: "http://localhost:5101/" });
    const id = JSON.parse((await call("apps_list")).text).find(
      (a: any) => a.name === "Noop",
    ).id as string;
    const spy = vi.spyOn(DashboardClient.prototype, "updateApp");
    const r = await call("apps_update", { appId: id });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Nothing to change/);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("withData", () => {
  const stub = (apps: string[]) => {
    const invalidate = vi.fn(async () => {});
    const auth = {
      dashboard: async () => ({
        listApps: async () => apps.map((id) => ({ id })),
      }),
      appSession: vi.fn(async () => ({ token: "t", dataUri: "u" })),
      invalidateAppSession: invalidate,
    } as unknown as AuthProvider;
    return { auth, invalidate };
  };
  const expired = () => new BazaarToolError("expired");
  beforeEach(() => connectMock.mockReset());

  it("rejects apps that are not the user's", async () => {
    const { auth } = stub(["a"]);
    await expect(withData({ auth }, "b", async () => 1)).rejects.toMatchObject({
      kind: "not_found",
      detail: "not one of your apps",
    });
    expect(connectMock).not.toHaveBeenCalled();
  });

  it("closes the client and returns the result", async () => {
    const close = vi.fn();
    connectMock.mockResolvedValue({ close });
    const { auth } = stub(["a"]);
    expect(await withData({ auth }, "a", async () => 42)).toBe(42);
    expect(close).toHaveBeenCalledOnce();
  });

  it("retries once after expired, invalidating the session", async () => {
    const close = vi.fn();
    connectMock.mockRejectedValueOnce(expired()).mockResolvedValue({ close });
    const { auth, invalidate } = stub(["a"]);
    expect(await withData({ auth }, "a", async () => "ok")).toBe("ok");
    expect(invalidate).toHaveBeenCalledWith("a");
    expect(connectMock).toHaveBeenCalledTimes(2);
  });

  it("retries when fn throws expired, closing each client", async () => {
    const close = vi.fn();
    connectMock.mockResolvedValue({ close });
    const { auth } = stub(["a"]);
    let n = 0;
    await withData({ auth }, "a", async () => {
      if (n++ === 0) throw expired();
    });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("propagates a second expired and does not retry other errors", async () => {
    connectMock.mockResolvedValue({ close: vi.fn() });
    const { auth, invalidate } = stub(["a"]);
    await expect(
      withData({ auth }, "a", async () => {
        throw expired();
      }),
    ).rejects.toMatchObject({ kind: "expired" });
    expect(invalidate).toHaveBeenCalledOnce();
    invalidate.mockClear();
    await expect(
      withData({ auth }, "a", async () => {
        throw new BazaarToolError("no_permission");
      }),
    ).rejects.toMatchObject({ kind: "no_permission" });
    expect(invalidate).not.toHaveBeenCalled();
  });
});
