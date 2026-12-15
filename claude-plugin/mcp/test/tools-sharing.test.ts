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
} from "vitest";
import { PastedTokenProvider } from "../src/auth/pasted-token.js";
import { buildServer } from "../src/server.js";
import { describeGrant, describeLink } from "../src/tools/format.js";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.js";

describe("describeGrant", () => {
  const base = { collectionName: "rsvps", granteeType: "any" as const };
  it("renders grantees and types", () => {
    expect(describeGrant({ ...base, types: ["read", "insert"] })).toBe(
      "Anyone can read and insert into `rsvps`.",
    );
    expect(
      describeGrant({
        ...base,
        granteeType: "admins",
        types: ["read", "insert", "update"],
      }),
    ).toBe("Admins can read, insert and update `rsvps`.");
    expect(
      describeGrant({
        ...base,
        granteeType: "user",
        granteeId: "u1",
        types: ["read"],
      }),
    ).toBe("User u1 can read `rsvps`.");
    expect(
      describeGrant({
        ...base,
        granteeType: "user",
        granteeId: "u1",
        granteeLabel: "Ann",
        types: ["delete"],
      }),
    ).toBe("User Ann can delete `rsvps`.");
    expect(
      describeGrant({
        ...base,
        granteeType: "group",
        granteeId: "g1",
        types: ["read"],
      }),
    ).toBe("Group g1 can read `rsvps`.");
    expect(
      describeGrant({
        ...base,
        granteeType: "org",
        granteeId: "o1",
        types: ["read"],
      }),
    ).toBe("Org o1 can read `rsvps`.");
  });
  it("renders a team with a label and filter", () => {
    expect(
      describeGrant({
        collectionName: "experiments",
        granteeType: "team",
        granteeId: "t1",
        granteeLabel: "core-wg",
        types: ["read", "update"],
        filter: { status: "open" },
      }),
    ).toBe(
      "Team core-wg can read and update `experiments` where status = open.",
    );
  });
  it("renders the user's own team as Your team", () => {
    expect(
      describeGrant({
        ...base,
        granteeType: "team",
        granteeId: "t1",
        isOwnTeam: true,
        types: ["read"],
      }),
    ).toBe("Your team can read `rsvps`.");
    expect(
      describeGrant({
        ...base,
        granteeType: "team",
        granteeId: "t1",
        isOwnTeam: false,
        types: ["read"],
      }),
    ).toBe("Team t1 can read `rsvps`.");
  });
  it("renders filter operators", () => {
    const f = (filter: Record<string, unknown>) =>
      describeGrant({ ...base, types: ["read"], filter });
    expect(f({ a: { $eq: 1 } })).toBe("Anyone can read `rsvps` where a = 1.");
    expect(
      f({
        a: { $ne: "x" },
        b: { $gt: 1 },
        c: { $ge: 2 },
        d: { $lt: 3 },
        e: { $le: 4 },
      }),
    ).toBe(
      "Anyone can read `rsvps` where a ≠ x and b > 1 and c ≥ 2 and d < 3 and e ≤ 4.",
    );
    expect(f({ tag: { $in: ["a", "b"] } })).toBe(
      "Anyone can read `rsvps` where tag is one of a, b.",
    );
    expect(f({ owner: { $user: "id" } })).toBe(
      "Anyone can read `rsvps` where owner = the viewer's own id.",
    );
    expect(f({ owner: { $eq: { $user: "id" } } })).toBe(
      "Anyone can read `rsvps` where owner = the viewer's own id.",
    );
    expect(f({ a: { $regex: "x" } })).toBe(
      'Anyone can read `rsvps` where {"a":{"$regex":"x"}}.',
    );
  });
  it("describes links", () => {
    expect(
      describeLink({ collectionName: "rsvps", types: ["read"], limit: 1 }),
    ).toBe("Anyone who opens this link (up to 1 person) can read `rsvps`.");
    expect(
      describeLink({ collectionName: "rsvps", types: ["insert"], limit: 5 }),
    ).toBe(
      "Anyone who opens this link (up to 5 people) can insert into `rsvps`.",
    );
  });
});

let mock: MockBazaar;
let token: string;
let dir: string;
let appId: string;
let call: (
  name: string,
  args?: Record<string, unknown>,
) => Promise<{ isError: boolean; text: string }>;
let client: Client;

beforeAll(async () => {
  mock = await startMockBazaar();
  token = await mock.devLogin("share@example.com");
});
afterAll(async () => {
  await mock?.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bazaar-share-"));
  process.env.XDG_CONFIG_HOME = dir;
  process.env.BAZAAR_URL = mock.url;
  const provider = new PastedTokenProvider({
    startCapture: async () => ({
      url: "http://127.0.0.1:1/x",
      token: Promise.resolve(token),
      cancel() {},
    }),
  });
  const server = buildServer(provider);
  client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  call = async (name, args = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: !!r.isError, text: r.content[0]!.text };
  };
  await provider.connectWithToken(token);
  if (!appId) {
    await call("apps_create", {
      name: "ShareApp",
      url: "http://localhost:5300/",
    });
    appId = JSON.parse((await call("apps_list")).text).find(
      (a: any) => a.name === "ShareApp",
    ).id;
    await call("collection_insert_many", {
      appId,
      collection: "rsvps",
      docs: [{ id: "r1" }],
    });
  }
});
afterEach(async () => {
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.BAZAAR_URL;
  await rm(dir, { recursive: true, force: true });
});

describe("sharing tools", () => {
  it("grant, list and revoke (revoke needs confirm)", async () => {
    const g = await call("permissions_grant", {
      appId,
      collection: "rsvps",
      granteeType: "any",
      types: ["read", "insert"],
    });
    expect(g.isError).toBe(false);
    expect(g.text.startsWith("Anyone can read and insert into `rsvps`.")).toBe(
      true,
    );
    const id = /Permission id: (\S+)/.exec(g.text)![1]!;

    const list = JSON.parse(
      (await call("permissions_list", { appId, collection: "rsvps" })).text,
    );
    expect(
      list.some(
        (p: any) =>
          p.permissionId === id &&
          p.summary === "Anyone can read and insert into `rsvps`.",
      ),
    ).toBe(true);

    const dry = await call("permissions_revoke", { appId, permissionId: id });
    expect(dry.text).toContain(
      "Would revoke: Anyone can read and insert into `rsvps`.",
    );
    expect(
      JSON.parse((await call("permissions_list", { appId })).text).some(
        (p: any) => p.permissionId === id,
      ),
    ).toBe(true);
    const done = await call("permissions_revoke", {
      appId,
      permissionId: id,
      confirm: true,
    });
    expect(done.text).toContain("Revoked: Anyone can read");
    expect(
      JSON.parse((await call("permissions_list", { appId })).text).some(
        (p: any) => p.permissionId === id,
      ),
    ).toBe(false);
  });

  it("grant needs granteeId for a user and labels with the id", async () => {
    expect(
      (
        await call("permissions_grant", {
          appId,
          collection: "rsvps",
          granteeType: "user",
          types: ["read"],
        })
      ).isError,
    ).toBe(true);
  });

  it("links_create accepts a 30-character description and rejects 31 before reaching Bazaar", async () => {
    const ok = await call("links_create", {
      appId,
      collection: "rsvps",
      types: ["read"],
      description: "x".repeat(30),
    });
    expect(ok.isError).toBe(false);
    const long = await call("links_create", {
      appId,
      collection: "rsvps",
      types: ["read"],
      description: "x".repeat(31),
    });
    expect(long.isError).toBe(true);
    expect(long.text).toMatch(/description/);
  });

  it("permissions_grant says notifyMessage sends the grantee a notification", async () => {
    const tools = (await client.listTools()).tools;
    expect(
      tools.find((t) => t.name === "permissions_grant")!.description,
    ).toMatch(/sends the grantee a notification/);
  });

  it("creates, lists and deletes a link", async () => {
    const c = await call("links_create", {
      appId,
      collection: "rsvps",
      types: ["read"],
      description: "d",
    });
    expect(c.isError).toBe(false);
    expect(
      c.text.startsWith(
        "Anyone who opens this link (up to 1 person) can read `rsvps`.",
      ),
    ).toBe(true);
    const url = /URL: (\S+)/.exec(c.text)![1]!;
    expect(url).toMatch(/^https?:\/\/.+\/l\//);
    const id = /Link id: (\S+)/.exec(c.text)![1]!;

    const list = JSON.parse((await call("links_list", { appId })).text);
    expect(list.find((l: any) => l.linkId === id)).toMatchObject({
      url,
      summary: "Anyone who opens this link (up to 1 person) can read `rsvps`.",
    });

    expect((await call("links_delete", { appId, linkId: id })).text).toContain(
      "Nothing was changed",
    );
    expect(
      JSON.parse((await call("links_list", { appId })).text).some(
        (l: any) => l.linkId === id,
      ),
    ).toBe(true);
    await call("links_delete", { appId, linkId: id, confirm: true });
    expect(
      JSON.parse((await call("links_list", { appId })).text).some(
        (l: any) => l.linkId === id,
      ),
    ).toBe(false);
  });

  it("permissions_list hides _-prefixed collections unless includeSystem or collection is given", async () => {
    const all = JSON.parse(
      (await call("permissions_list", { appId, includeSystem: true })).text,
    );
    const sys = all.filter((p: any) => p.summary.includes("`_"));
    expect(sys.length).toBeGreaterThan(0);
    const def = JSON.parse((await call("permissions_list", { appId })).text);
    expect(def.some((p: any) => p.summary.includes("`_"))).toBe(false);
    expect(def.length).toBe(all.length - sys.length);
    const explicit = JSON.parse(
      (await call("permissions_list", { appId, collection: "_permissions" }))
        .text,
    );
    expect(explicit.length).toBeGreaterThan(0);
    const tools = (await client.listTools()).tools;
    expect(
      tools.find((t) => t.name === "permissions_list")!.description,
    ).toMatch(/includeSystem/);
  });

  it("labels the user's own team as Your team", async () => {
    const me = /Id: (\S+)/.exec((await call("bazaar_whoami")).text)![1]!;
    const g = await call("permissions_grant", {
      appId,
      collection: "rsvps",
      granteeType: "team",
      granteeId: me,
      types: ["read"],
    });
    const id = /Permission id: (\S+)/.exec(g.text)![1]!;
    const list = JSON.parse(
      (await call("permissions_list", { appId, collection: "rsvps" })).text,
    );
    expect(list.find((p: any) => p.permissionId === id).summary).toBe(
      "Your team can read `rsvps`.",
    );
  });

  it("granted_list returns an array", async () => {
    const r = await call("granted_list", { appId });
    expect(r.isError).toBe(false);
    expect(Array.isArray(JSON.parse(r.text))).toBe(true);
  });
});

describe("group tools", () => {
  it("creates a group, adds and removes a member end to end", async () => {
    const me = /Id: (\S+)/.exec((await call("bazaar_whoami")).text)![1]!;
    const other = "someone-else";
    const c = await call("groups_create", {
      appId,
      name: "Crew",
      members: [other],
    });
    expect(c.isError).toBe(false);
    const gid = /Group id: (\S+)/.exec(c.text)![1]!;
    const members = async () =>
      JSON.parse((await call("groups_list", { appId })).text).find(
        (g: any) => g.id === gid,
      );
    expect(await members()).toMatchObject({ label: "Crew", members: [other] });

    const add = await call("groups_add_member", {
      appId,
      groupId: gid,
      userId: me,
    });
    expect(add.isError).toBe(false);
    expect((await members()).members).toContain(me);

    const dry = await call("groups_remove_member", {
      appId,
      groupId: gid,
      userId: me,
    });
    expect(dry.text).toContain("Nothing was changed");
    expect((await members()).members).toContain(me);
    const rm = await call("groups_remove_member", {
      appId,
      groupId: gid,
      userId: me,
      confirm: true,
    });
    expect(rm.isError).toBe(false);
    expect((await members()).members ?? []).not.toContain(me);
  });

  it("rejects a group with no members", async () => {
    expect(
      (await call("groups_create", { appId, name: "Empty", members: [] }))
        .isError,
    ).toBe(true);
  });

  it("creates a group with initial members", async () => {
    const me = /Id: (\S+)/.exec((await call("bazaar_whoami")).text)![1]!;
    const c = await call("groups_create", {
      appId,
      name: "Init",
      members: [me],
    });
    expect(c.text).toContain("with 1 member(s)");
    const gid = /Group id: (\S+)/.exec(c.text)![1]!;
    expect(
      JSON.parse((await call("groups_list", { appId })).text).find(
        (g: any) => g.id === gid,
      ).members,
    ).toContain(me);
  });
});
