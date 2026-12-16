import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthProvider } from "../src/auth/provider.ts";
import { BazaarToolError } from "../src/errors.ts";
import { buildServer } from "../src/server.ts";

const connectMock = vi.hoisted(() => vi.fn());
vi.mock("../src/bazaar-client/data.js", () => ({
  DataClient: { connect: connectMock },
}));

async function setup() {
  const auth = {
    dashboard: async () => ({ listApps: async () => [{ id: "a" }] }),
    appSession: async () => ({ token: "t", dataUri: "u" }),
    invalidateAppSession: async () => {},
  } as unknown as AuthProvider;
  const server = buildServer(auth);
  const client = new Client({ name: "test", version: "0" });
  const [x, y] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(x), client.connect(y)]);
  return async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: !!r.isError, text: r.content[0]!.text };
  };
}

describe("expired token mid-loop", () => {
  beforeEach(() => connectMock.mockReset());

  it("insert_many resumes without duplicates and keeps 'Created collection'", async () => {
    const stored: unknown[] = [];
    let calls = 0;
    const fake = (failAt?: number) => ({
      close: () => {},
      collectionsList: vi.fn(async () => (stored.length || calls ? ["c"] : [])),
      collectionsCreate: vi.fn(async () => {}),
      insertOne: vi.fn(async (_c: string, doc: unknown) => {
        if (calls++ === failAt) throw new BazaarToolError("expired");
        stored.push(doc);
        return `id${stored.length}`;
      }),
    });
    const first = fake(2);
    connectMock.mockResolvedValueOnce(first).mockResolvedValue(fake());
    const call = await setup();
    const r = await call("collection_insert_many", {
      appId: "a",
      collection: "c",
      docs: [{ n: 0 }, { n: 1 }, { n: 2 }, { n: 3 }],
    });
    expect(r.isError).toBe(false);
    expect(stored).toEqual([{ n: 0 }, { n: 1 }, { n: 2 }, { n: 3 }]);
    expect(r.text).toContain("Created collection `c`.");
    expect(r.text).toContain("Inserted 4 of 4.");
    expect(first.collectionsCreate).toHaveBeenCalledOnce();
  });

  it("delete by ids resumes and counts correctly", async () => {
    const deleted: string[] = [];
    const fake = (failOn?: string) => ({
      close: () => {},
      deleteOne: vi.fn(async (_c: string, id: string) => {
        if (id === failOn) throw new BazaarToolError("expired");
        deleted.push(id);
      }),
    });
    connectMock.mockResolvedValueOnce(fake("c")).mockResolvedValue(fake());
    const call = await setup();
    const r = await call("collection_delete", {
      appId: "a",
      collection: "x",
      ids: ["a", "b", "c", "d"],
      confirm: true,
    });
    expect(deleted).toEqual(["a", "b", "c", "d"]);
    expect(r.text).toContain("Deleted 4 documents");
  });
});
