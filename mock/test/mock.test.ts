/** The public mock, started as `bzr mock` would be: its market and its config file */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { io, type Socket } from "socket.io-client";

const port = 3404;
const url = `http://localhost:${port}`;
const app = "mocktest";
const redirect = "http://localhost:5404";
let mock: ChildProcess;

beforeAll(async () => {
  mock = spawn(
    process.execPath,
    [
      "src/mock.ts",
      "-p",
      String(port),
      "-i",
      app,
      "-u",
      redirect,
      "-c",
      "test/mock.bazaar.json",
    ],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe" },
  );
  let log = "";
  mock.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  mock.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${url}/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`mock did not start:\n${log}`);
}, 15_000);

afterAll(() => {
  mock.kill();
});

type User = { id: string; dashboard: string; socket: Socket };
const users = new Map<string, User>();

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`${url}/api/v1${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token != null ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

/** Dev login and the app's OAuth, as the SDK's login popup does */
async function as(email: string): Promise<User> {
  const known = users.get(email);
  if (known) return known;
  const handle = email.split("@")[0]!.padEnd(4, "0");
  const dev = await post("/auth/dev-login", { email, handle, name: handle });
  const dashboard = dev.body.token as string;
  const authz = await post(
    "/oauth2/authorize",
    {
      client_id: app,
      redirect_uri: redirect,
      response_type: "code",
      state: "s",
      scope: "openid",
    },
    dashboard,
  );
  const token = await fetch(`${url}/api/v1/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: (authz.body.data as { authorizationCode: string })
        .authorizationCode,
      client_id: app,
      redirect_uri: redirect,
    }).toString(),
  }).then((r) => r.json() as Promise<{ access_token: string }>);
  const me = await fetch(`${url}/api/v1/users/`, {
    headers: { authorization: `Bearer ${dashboard}` },
  }).then((r) => r.json() as Promise<{ id: string }>);
  const socket = io(url, {
    auth: { token: token.access_token },
    transports: ["websocket"],
  });
  const user = { id: me.id, dashboard, socket };
  users.set(email, user);
  return user;
}

type Reply = { data?: unknown; message?: string; error?: { message: string } };
async function emit(
  email: string,
  event: string,
  payload: unknown,
): Promise<Reply> {
  const { socket } = await as(email);
  return (await socket
    .timeout(5000)
    .emitWithAck(`v1:${event}`, payload)) as Reply;
}

afterAll(() => {
  for (const user of users.values()) user.socket.close();
});

describe("market", () => {
  it("has the config's purchases", async () => {
    const reply = await emit("paid@example.com", "purchases:list", {});
    expect(reply.data).toMatchObject([
      {
        productId: "pro",
        type: "subscription",
        status: "active",
        product: { name: "Pro" },
      },
    ]);
  });

  it("lets anyone sell, and buying takes no payment", async () => {
    const canSell = await emit("seller@example.com", "market:canSell", {});
    expect(canSell.data).toBe(true);
    // Deprecated, for SDKs before bzr.market
    const status = await emit("seller@example.com", "monetization:status", {});
    expect(status.data).toEqual({ canMonetize: true, paymentsEnabled: true });
    const created = await emit("seller@example.com", "products:create", {
      product: { name: "Sticker", costInCents: 300, repeatInterval: "never" },
    });
    const product = created.data as { id: string };
    expect(product.id).toMatch(/^price_mock_/);

    const buyer = await as("buyer@example.com");
    const bought = await post(
      "/mock/purchases",
      { productId: product.id },
      buyer.dashboard,
    );
    expect(bought.status).toBe(200);

    const sales = await emit("seller@example.com", "sales:list", {});
    expect(sales.data).toMatchObject([
      { productId: product.id, buyer: { id: buyer.id } },
    ]);

    const own = await post(
      "/mock/purchases",
      { productId: product.id },
      (await as("seller@example.com")).dashboard,
    );
    expect(own.body.message).toBe("You cannot buy your own product");
  });

  it("refuses a second subscription in a group, and switches instead", async () => {
    const paid = await as("paid@example.com");
    const again = await post(
      "/mock/purchases",
      { productId: "basic" },
      paid.dashboard,
    );
    expect(again.body.message).toBe(
      "You're already subscribed to one of these options. Change your subscription instead.",
    );
    const [purchase] = (await emit("paid@example.com", "purchases:list", {}))
      .data as { id: string }[];
    const switched = await fetch(
      `${url}/api/v1/mock/purchases/${purchase!.id}`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${paid.dashboard}`,
        },
        body: JSON.stringify({ productId: "basic", canceled: true }),
      },
    );
    expect(switched.status).toBe(200);
    const after = await emit("paid@example.com", "purchases:list", {});
    expect(after.data).toMatchObject([{ productId: "basic", canceled: true }]);
  });

  it("serves the purchase popup", async () => {
    const page = await fetch(`${url}/m/purchase?product=basic`).then((r) =>
      r.text(),
    );
    expect(page).toContain("Mock Bazaar: no payment is taken.");
  });
});

describe("limits from the config", () => {
  it("refuses writes over a user's storage", async () => {
    const free = await as("free@example.com");
    const db = { ownerId: free.id, collectionName: "notes" };
    await emit("free@example.com", "collections:create", db);
    const small = await emit("free@example.com", "collection:insertOne", {
      ...db,
      doc: { id: "a" },
    });
    expect(small.error).toBeUndefined();
    const big = await emit("free@example.com", "collection:insertOne", {
      ...db,
      doc: { id: "b", text: "x".repeat(3000) },
    });
    expect(big.error?.message).toBe(
      "You have reached your storage limit. Delete data to make room.",
    );
  });

  it("refuses email when the config says so, others may", async () => {
    const free = await as("free@example.com");
    const refused = await emit("free@example.com", "email:sendMessage", {
      toUserIds: [free.id],
      subject: "Hi",
      text: "x",
    });
    expect(refused.error?.message).toBe("This account may not send email");
    const paid = await as("paid@example.com");
    const sent = await emit("paid@example.com", "email:sendMessage", {
      toUserIds: [paid.id],
      subject: "Hi",
      text: "x",
    });
    expect(sent.message).toBe("Email sent successfully.");
  });

  it("refuses API calls over a user's month", async () => {
    const replies: Reply[] = [];
    for (let i = 0; i < 5; i++)
      replies.push(await emit("busy@example.com", "purchases:list", {}));
    expect(replies.slice(0, 3).every((r) => r.error == null)).toBe(true);
    expect(replies[4]!.error?.message).toBe(
      "You reached your monthly API call limit (3). It resets on the 1st.",
    );
  });
});

describe("orgs from the config", () => {
  async function acme(): Promise<string> {
    const reply = await emit("dave@example.com", "organizations:list", {});
    const orgs = reply.data as { id: string; handle: string; name: string }[];
    expect(orgs).toMatchObject([{ handle: "acme", name: "Acme" }]);
    const orgId = orgs[0]!.id;
    // The SDK opens a DB of another owner first; a member creates it
    const opened = await emit("carol@example.com", "createContext", {
      ownerId: orgId,
    });
    expect(opened.error).toBeUndefined();
    return orgId;
  }

  /** Org DBs give nobody access until granted, admins neither */
  async function grant(
    orgId: string,
    collectionName: string,
    granteeType: string,
    types: string[],
  ) {
    const reply = await emit("carol@example.com", "permissions:create", {
      ownerId: orgId,
      permission: {
        collectionName,
        granteeType,
        ...(granteeType === "org" ? { granteeId: orgId } : {}),
        types,
      },
    });
    expect(reply.error).toBeUndefined();
  }

  it("lists the org to its member; the org's DB is theirs once granted", async () => {
    const orgId = await acme();
    const db = { ownerId: orgId, collectionName: "docs" };
    expect(
      (await emit("carol@example.com", "collections:create", db)).error,
    ).toBeUndefined();
    await grant(orgId, "docs", "admins", ["insert", "read"]);
    expect(
      (
        await emit("carol@example.com", "collection:insertOne", {
          ...db,
          doc: { id: "d1" },
        })
      ).error,
    ).toBeUndefined();
    const before = await emit("dave@example.com", "collection:getAll", db);
    expect(before.error?.message).toBe(
      "No (read) permissions set for this user and this collection (docs)",
    );
    await grant(orgId, "docs", "org", ["read"]);
    const after = await emit("dave@example.com", "collection:getAll", db);
    expect(after.data).toMatchObject([{ id: "d1" }]);
    const outsider = await emit(
      "outsider@example.com",
      "collection:getAll",
      db,
    );
    expect(outsider.error?.message).toBe(
      "No (read) permissions set for this user and this collection (docs)",
    );
  });

  it("refuses writes over the org's storage", async () => {
    const orgId = await acme();
    const db = { ownerId: orgId, collectionName: "big" };
    await emit("carol@example.com", "collections:create", db);
    await grant(orgId, "big", "admins", ["insert"]);
    const big = await emit("carol@example.com", "collection:insertOne", {
      ...db,
      doc: { id: "b", text: "x".repeat(3000) },
    });
    expect(big.error?.message).toBe(
      "You have reached your storage limit. Delete data to make room.",
    );
  });
});
