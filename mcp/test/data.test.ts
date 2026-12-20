import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DashboardClient } from "../src/bazaar-client/dashboard.ts";
import { DataClient, type DataSocket } from "../src/bazaar-client/data.ts";
import { BazaarToolError } from "../src/errors.ts";
import { startMockBazaar, type MockBazaar } from "./mock-bazaar.ts";

let mock: MockBazaar;
let data: DataClient;
let session: { token: string; dataUri: string };
let n = 0;
const col = () => `col_${Date.now().toString(36)}_${n++}`;
const newCol = async () => {
  const c = col();
  await data.collectionsCreate(c);
  return c;
};

beforeAll(async () => {
  mock = await startMockBazaar();
  const dash = new DashboardClient(
    mock.url,
    await mock.devLogin("owner@example.com"),
  );
  const app = await dash.createApp({
    name: "t",
    url: "http://localhost:5173",
    redirectUris: ["http://localhost:5173"],
  });
  session = await dash.authorizeApp(app.id, "http://localhost:5173");
  data = await DataClient.connect(session);
});
afterAll(async () => {
  data?.close();
  await mock?.close();
});

describe("DataClient against the mock", () => {
  it("getAll with a filter returns only matches; getOne/update/delete work", async () => {
    const c = await newCol();
    await data.insertOne(c, { id: "a", status: "open" });
    await data.insertOne(c, { id: "b", status: "closed" });
    const open = await data.getAll(c, { filter: { status: { $eq: "open" } } });
    expect(open.map((d) => d.id)).toEqual(["a"]);
    await data.updateOne(c, "b", { status: "open" });
    expect((await data.getOne(c, "b"))?.status).toBe("open");
    await data.deleteOne(c, "b");
    expect(await data.getOne(c, "b")).toBeNull();
    expect(await data.collectionsList()).toContain(c);
    await data.collectionsDrop(c);
    expect(await data.collectionsList()).not.toContain(c);
  });

  it("duplicate insert throws already_exists", async () => {
    const c = await newCol();
    await data.insertOne(c, { id: "x" });
    await expect(data.insertOne(c, { id: "x" })).rejects.toMatchObject({
      kind: "already_exists",
    });
  });

  it("permissions create, list, delete", async () => {
    const c = await newCol();
    await data.insertOne(c, { id: "x" });
    const p = await data.permissionsCreate({
      collectionName: c,
      granteeType: "any",
      types: ["read"],
    });
    expect(
      (await data.permissionsList({ collectionName: c })).map((x) => x.id),
    ).toContain(p.id);
    await data.permissionsDelete(p.id);
    expect(
      (await data.permissionsList({ collectionName: c })).map((x) => x.id),
    ).not.toContain(p.id);
  });

  it("links create returns a URL and list/delete work", async () => {
    const c = await newCol();
    await data.insertOne(c, { id: "x" });
    const l = await data.linksCreate(
      { collectionName: c, types: ["read"] },
      "share",
      1,
    );
    expect(l.url).toBe(`${session.dataUri.replace(/\/+$/, "")}/l/${l.id}`);
    expect(
      (await data.linksList()).some((x) => x.id === l.id && x.url === l.url),
    ).toBe(true);
    await data.linksDelete(l.id);
    expect((await data.linksList()).some((x) => x.id === l.id)).toBe(false);
  });

  it("grantedList and groupsList return arrays", async () => {
    expect(Array.isArray(await data.grantedList())).toBe(true);
    expect(Array.isArray(await data.groupsList())).toBe(true);
  });

  it("a wrong app token makes connect throw expired", async () => {
    const err = await DataClient.connect({
      token: "not-a-token",
      dataUri: session.dataUri,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(BazaarToolError);
    expect(err.kind).toBe("expired");
  });

  it("an unreachable server throws network", async () => {
    const err = await DataClient.connect({
      token: "x",
      dataUri: "http://127.0.0.1:1",
    }).catch((e) => e);
    expect(err.kind).toBe("network");
  });
});

describe("DataClient with a stub socket", () => {
  function stub(reply: (event: string, payload: any) => unknown) {
    const calls: { event: string; payload: any }[] = [];
    const socket = {
      timeout: () => ({
        emit: (
          event: string,
          payload: any,
          cb: (t: unknown, r: unknown) => void,
        ) => {
          calls.push({ event, payload });
          const r = reply(event, payload);
          if (r !== undefined) cb(null, r);
        },
      }),
      emit: () => {},
      close: () => {},
    } as unknown as DataSocket;
    return { socket, calls };
  }

  it("emits v1:createContext once per owner across calls", async () => {
    const { socket, calls } = stub((e) =>
      e === "v1:collection:getAll" ? { data: [] } : { message: "ok" },
    );
    const c = new DataClient(socket, "http://x");
    await c.getAll("c", { ownerId: "team1" });
    await c.getAll("c", { ownerId: "team1" });
    await c.getAll("c", { ownerId: "team2" });
    await c.getAll("c");
    const ctx = calls.filter((x) => x.event === "v1:createContext");
    expect(ctx.map((x) => x.payload.ownerId)).toEqual(["team1", "team2"]);
    const all = calls.filter((x) => x.event === "v1:collection:getAll");
    expect(all.map((x) => x.payload.ownerId)).toEqual([
      "team1",
      "team1",
      "team2",
      undefined,
    ]);
  });

  it("maps error acks and timeouts without echoing payloads", async () => {
    const { socket } = stub(() => ({ error: { type: 2, message: "nope" } }));
    await expect(new DataClient(socket).getOne("c", "i")).rejects.toMatchObject(
      { kind: "no_permission", detail: "nope" },
    );
    const silent = stub(() => undefined);
    const err = await new DataClient({
      ...silent.socket,
      timeout: () => ({
        emit: (_e: string, _p: unknown, cb: (t: unknown) => void) =>
          cb(new Error("t")),
      }),
    } as unknown as DataSocket)
      .getOne("c", "i")
      .catch((e) => e);
    expect(err.kind).toBe("network");
  });
});
