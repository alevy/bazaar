import { vi } from "vitest";
import http from "node:http";
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import request from "supertest";
import { io } from "socket.io-client";

import {
  encrypt,
  vapidAuthorization,
  createWebPushSender,
  generateVapidKeys,
} from "../push/webpush.ts";
import { createRecordingPush, type RecordingPush } from "../push/mock.ts";
import { pushesDone } from "../push/deliver.ts";
import { pushFromEnv } from "../push/env.ts";
import {
  pushKey,
  pushSubscribe,
  pushSubscribed,
  pushUnsubscribe,
  isPushEndpoint,
} from "../api/push.ts";
import { notificationsCreate } from "../api/notifications.ts";
import { permissionsCreate } from "../api/permissions.ts";
import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames, getDbName } from "../db/names.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { createAppDB, useTestContext } from "./helpers/context.ts";
import { seedPrimaryTeam, seedUser } from "./helpers/seed.ts";
import { unwrap } from "../types/result.ts";
import type { ServerConfig } from "../types/config.ts";
import { hashSecret } from "../utils/secret-hash.ts";

const b = (s: string) => Buffer.from(s.replace(/\s/g, ""), "base64url");

describe("Web Push encryption (RFC 8291)", () => {
  test("gives the RFC's example message", () => {
    // RFC 8291 section 5 and appendix A
    const body = encrypt(
      b("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"),
      {
        p256dh:
          "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
      {
        salt: b("DGv6ra1nlYgDCS1FRnbzlw"),
        privateKey: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      },
    );
    const header =
      b(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
      mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8`);
    const ciphertext =
      b(`8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs
      bI_0LpXMuGvnzQ`);
    expect(body.toString("hex")).toBe(
      Buffer.concat([header, ciphertext]).toString("hex"),
    );
  });

  test("signs a VAPID token for the endpoint's origin with its key", () => {
    const keys = { ...generateVapidKeys(), subject: "mailto:ops@example.test" };
    const header = vapidAuthorization(
      "https://fcm.googleapis.com/fcm/send/abc",
      keys,
      Date.UTC(2026, 0, 1),
    );
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(keys.publicKey);
    const [h, c, sig] = jwt!.split(".");
    expect(JSON.parse(b(c!).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: Date.UTC(2026, 0, 1) / 1000 + 12 * 3600,
      sub: "mailto:ops@example.test",
    });
    const pub = b(keys.publicKey);
    const key = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pub.subarray(1, 33).toString("base64url"),
        y: pub.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${h}.${c}`),
        { key, dsaEncoding: "ieee-p1363" },
        b(sig!),
      ),
    ).toBe(true);
  });
});

/** A device: its keys, and reading what was pushed to it */
function device() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
    decrypt(body: Buffer): string {
      const salt = body.subarray(0, 16);
      const idlen = body[20]!;
      const asPublic = body.subarray(21, 21 + idlen);
      const secret = ecdh.computeSecret(asPublic);
      const info = Buffer.concat([
        Buffer.from("WebPush: info\0"),
        ecdh.getPublicKey(),
        asPublic,
      ]);
      const ikm = Buffer.from(hkdfSync("sha256", secret, auth, info, 32));
      const cek = hkdfSync(
        "sha256",
        ikm,
        salt,
        "Content-Encoding: aes128gcm\0",
        16,
      );
      const nonce = hkdfSync(
        "sha256",
        ikm,
        salt,
        "Content-Encoding: nonce\0",
        12,
      );
      const data = body.subarray(21 + idlen);
      const d = createDecipheriv(
        "aes-128-gcm",
        Buffer.from(cek),
        Buffer.from(nonce),
      );
      d.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
      expect(plain.at(-1)).toBe(2);
      return plain.subarray(0, -1).toString();
    },
  };
}

describe("Web Push sender", () => {
  let status = 201;
  let location: string | undefined;
  let got: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
  let srv: http.Server;
  let url = "";

  beforeAll(async () => {
    srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        got.push({ headers: req.headers, body: Buffer.concat(chunks) });
        res.statusCode = status;
        if (location != null) res.setHeader("location", location);
        res.end();
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const addr = srv.address() as { port: number };
    url = `http://127.0.0.1:${addr.port}/push/1`;
  });
  afterAll(() => srv.close());
  beforeEach(() => {
    got = [];
    status = 201;
    location = undefined;
  });

  test("posts the payload, readable only by the device", async () => {
    const keys = { ...generateVapidKeys(), subject: "mailto:ops@example.test" };
    const push = createWebPushSender(keys);
    const d = device();
    expect(
      await push.send({ endpoint: url, ...d }, '{"message":"Hi"}'),
    ).toEqual({
      status: "sent",
    });
    expect(got).toHaveLength(1);
    const { headers, body } = got[0]!;
    expect(headers["content-encoding"]).toBe("aes128gcm");
    expect(headers.ttl).toBe("86400");
    expect(headers.urgency).toBe("high");
    expect(headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect(d.decrypt(body)).toBe('{"message":"Hi"}');
  });

  test("tells a gone subscription from a failed push", async () => {
    const push = createWebPushSender({
      ...generateVapidKeys(),
      subject: "mailto:a@example.test",
    });
    const d = device();
    status = 410;
    expect(await push.send({ endpoint: url, ...d }, "{}")).toEqual({
      status: "gone",
    });
    status = 404;
    expect(await push.send({ endpoint: url, ...d }, "{}")).toEqual({
      status: "gone",
    });
    status = 500;
    expect(await push.send({ endpoint: url, ...d }, "{}")).toEqual({
      status: "failed",
      detail: "HTTP 500",
    });
  });

  test("a device key it can't encrypt for is a failed push", async () => {
    const push = createWebPushSender({
      ...generateVapidKeys(),
      subject: "mailto:a@example.test",
    });
    expect(
      await push.send({ endpoint: url, p256dh: "AAAA", auth: "AAAA" }, "{}"),
    ).toEqual({ status: "failed", detail: expect.stringContaining("key") });
    expect(got).toEqual([]);
  });

  test("doesn't follow a redirect", async () => {
    const push = createWebPushSender({
      ...generateVapidKeys(),
      subject: "mailto:a@example.test",
    });
    status = 307;
    location = "/elsewhere";
    expect(await push.send({ endpoint: url, ...device() }, "{}")).toEqual({
      status: "failed",
      detail: "HTTP 307",
    });
    expect(got).toHaveLength(1);
  });

  test("sends at most 50 at once to a push service", async () => {
    const push = createWebPushSender({
      ...generateVapidKeys(),
      subject: "mailto:a@example.test",
    });
    const d = device();
    let now = 0;
    let most = 0;
    vi.stubGlobal("fetch", async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 2));
      now--;
      return new Response(null, { status: 201 });
    });
    try {
      const results = await Promise.all(
        Array.from({ length: 120 }, () =>
          push.send({ endpoint: url, ...d }, "{}"),
        ),
      );
      expect(results.every((r) => r.status === "sent")).toBe(true);
      expect(most).toBe(50);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("refuses VAPID_* that can't work", () => {
    const keys = generateVapidKeys();
    const env = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: "mailto:ops@example.test",
    };
    expect(pushFromEnv(env).success).toBe(true);
    expect(
      pushFromEnv({ ...env, VAPID_SUBJECT: "https://example.test" }).success,
    ).toBe(true);
    const notAPair = {
      success: false,
      error:
        "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY aren't a P-256 key pair (base64url)",
    };
    expect(pushFromEnv({ ...env, VAPID_PRIVATE_KEY: "oops" })).toEqual(
      notAPair,
    );
    expect(
      pushFromEnv({
        ...env,
        VAPID_PUBLIC_KEY: generateVapidKeys().publicKey,
      }),
    ).toEqual(notAPair);
    for (const subject of ["ops@example.test", "mailto:", "http://a.test"]) {
      expect(pushFromEnv({ ...env, VAPID_SUBJECT: subject })).toEqual({
        success: false,
        error: "VAPID_SUBJECT must be a mailto: address or an https: URL",
      });
    }
  });

  test("comes from VAPID_* env, all or none", () => {
    expect(pushFromEnv({})).toEqual({ success: true, value: undefined });
    const partial = pushFromEnv({ VAPID_PUBLIC_KEY: "x" });
    expect(partial).toEqual({
      success: false,
      error:
        "Please specify VAPID_PRIVATE_KEY, VAPID_SUBJECT for push notifications",
    });
  });
});

test("only the browsers' push services are endpoints", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
    "https://jmt17.google.com/fcm/send/abc",
  ]) {
    expect(isPushEndpoint(ok)).toBe(true);
  }
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/x",
    "https://fcm.googleapis.com.evil.test/x",
    "https://127.0.0.1/x",
    "https://evilnotify.windows.com.test/x",
    "https://jmt17.google.com.evil.test/x",
    "https://docs.google.com/x",
    "not a url",
  ]) {
    expect(isPushEndpoint(bad)).toBe(false);
  }
});

for (const t of getDbCases()) {
  describe(`Push notifications - ${t.name}`, () => {
    const ctx = useTestContext({ factory: t.factory });
    const senderId = "push-sender";
    const recipientId = "push-recipient";
    const appId = "push-app";
    const endpoint = (n: number) =>
      `https://fcm.googleapis.com/fcm/send/dev-${n}`;
    let push: RecordingPush;
    let config: ServerConfig;
    let recipientAuthId: string;

    type Reply = {
      data?: unknown;
      message?: string;
      error?: { message: string };
    };
    const call = (
      handler: (c: ServerConfig) => (...args: never[]) => unknown,
      userId: string,
      payload: object = {},
      sessionId?: string,
    ) =>
      new Promise<Reply>((resolve) => {
        void (
          handler(config) as (
            this: unknown,
            p: object,
            cb: (r: Reply) => void,
          ) => unknown
        ).call({ userId, appId, sessionId }, payload, resolve);
      });
    /** Creates a notification and waits for its pushes */
    const notify = async (payload: object) => {
      const reply = await call(notificationsCreate, senderId, payload);
      await pushesDone();
      return reply;
    };
    const keysOf = ({ p256dh, auth }: ReturnType<typeof device>) => ({
      p256dh,
      auth,
    });
    const subscribe = (userId: string, n: number, sessionId?: string) =>
      call(
        pushSubscribe,
        userId,
        { endpoint: endpoint(n), keys: keysOf(device()) },
        sessionId,
      );
    const subscribed = async (userId: string, n: number, sessionId?: string) =>
      (await call(pushSubscribed, userId, { endpoint: endpoint(n) }, sessionId))
        .data;
    const devices = async (userId: string) =>
      (
        await ctx().db.getAll(collectionNames.push_subscriptions, {
          filter: { userId },
        })
      ).value as { endpoint: string }[];

    beforeEach(async () => {
      push = createRecordingPush();
      config = { ...ctx().serverConfig, push } as ServerConfig;
      await seedUser(ctx().db, senderId, {
        name: "Sam Sender",
        handle: "sam",
        email: "sam@push.test",
      });
      await seedUser(ctx().db, recipientId, {
        name: "Rae",
        handle: "rae",
        email: "rae@push.test",
      });
      await ctx().db.insertOne(collectionNames.apps, {
        id: appId,
        ownerId: senderId,
        name: "Chatty",
        url: "https://chatty.example.test",
        redirectUris: [],
      });
      // The recipient uses the app
      recipientAuthId = (
        await ctx().db.insertOne(collectionNames.app_authorizations, {
          appId,
          userId: recipientId,
        })
      ).value as string;
    });

    test("hands out the key, refused without push set up", async () => {
      expect(await call(pushKey, recipientId)).toEqual({
        data: push.publicKey,
      });
      config = { ...config, push: undefined };
      const noPush = "Push notifications aren't set up on this server";
      expect((await call(pushKey, recipientId)).error?.message).toBe(noPush);
      expect((await subscribe(recipientId, 1)).error?.message).toBe(noPush);
    });

    test("refuses keys no push can be encrypted for", async () => {
      const good = keysOf(device());
      const offCurve = Buffer.alloc(65, 1);
      offCurve[0] = 4;
      for (const keys of [
        { ...good, p256dh: "AAAA" },
        { ...good, p256dh: offCurve.toString("base64url") },
        { ...good, auth: "AAAA" },
      ]) {
        const res = await call(pushSubscribe, recipientId, {
          endpoint: endpoint(1),
          keys,
        });
        expect(res.error?.message).toBe("Not a device's push keys");
      }
      expect(await devices(recipientId)).toEqual([]);
    });

    test("the reply doesn't wait for the push, nor fail with it", async () => {
      await subscribe(recipientId, 1);
      const stored = { message: "Created notification successfully" };
      let finish = () => {};
      push.send = () =>
        new Promise((r) => {
          finish = () => r({ status: "sent" });
        });
      const payload = { recipientId, message: "Hi" };
      expect(await call(notificationsCreate, senderId, payload)).toEqual(
        stored,
      );
      let done = false;
      const pushed = pushesDone().then(() => (done = true));
      await new Promise((r) => setTimeout(r, 20));
      expect(done).toBe(false);
      finish();
      await pushed;

      push.send = () => Promise.reject(new Error("Broken"));
      expect(await notify(payload)).toEqual(stored);
    });

    test("devices subscribed with another server key aren't pushed to", async () => {
      await subscribe(recipientId, 1);
      expect(await subscribed(recipientId, 1)).toBe(true);
      push = createRecordingPush();
      config = { ...config, push };
      expect(await subscribed(recipientId, 1)).toBe(false);
      await notify({ recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("tells whether a device gets the user's pushes", async () => {
      await subscribe(recipientId, 1);
      expect(await subscribed(recipientId, 1)).toBe(true);
      expect(await subscribed(recipientId, 2)).toBe(false);
      // Another user of the same browser
      expect(await subscribed(senderId, 1)).toBe(false);
      config = { ...config, push: undefined };
      expect(await subscribed(recipientId, 1)).toBe(false);
    });

    test("requests at once leave one row per device, and 10 devices", async () => {
      const same = await Promise.all(
        [1, 2, 3].map(() => subscribe(recipientId, 1)),
      );
      expect(same.filter((r) => r.error)).toEqual([]);
      expect(await devices(recipientId)).toHaveLength(1);
      const replies = await Promise.all(
        Array.from({ length: 60 }, (_, n) => subscribe(recipientId, n)),
      );
      expect(replies.filter((r) => r.error)).toEqual([]);
      expect(await devices(recipientId)).toHaveLength(10);
      await notify({ recipientId, message: "Hi" });
      expect(push.sent).toHaveLength(10);
    });

    test("refuses an endpoint that isn't a push service", async () => {
      const res = await call(pushSubscribe, recipientId, {
        endpoint: "https://169.254.169.254/latest",
        keys: keysOf(device()),
      });
      expect(res.error?.message).toBe("Not a push service endpoint");
      expect(await devices(recipientId)).toEqual([]);
    });

    test("a notification is pushed to the recipient's devices for the app", async () => {
      const d = device();
      expect(
        await call(pushSubscribe, recipientId, {
          endpoint: endpoint(1),
          keys: keysOf(d),
        }),
      ).toEqual({ message: "Subscribed to push" });
      await subscribe(recipientId, 2);

      const res = await notify({
        recipientId,
        message: "New message from Sam",
        path: "/chats/7",
      });
      expect(res).toEqual({ message: "Created notification successfully" });
      expect(push.sent.map((s) => s.target.endpoint).sort()).toEqual([
        endpoint(1),
        endpoint(2),
      ]);
      expect(push.sent[0]!.payload).toMatchObject({
        id: expect.any(String),
        appId,
        appName: "Chatty",
        senderId,
        senderName: "Sam Sender",
        message: "New message from Sam",
        path: "/chats/7",
      });
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId },
      });
      expect(stored.value).toMatchObject([
        { id: push.sent[0]!.payload.id, path: "/chats/7" },
      ]);
    });

    test("push false: created, not pushed", async () => {
      await subscribe(recipientId, 1);
      await notify({
        recipientId,
        message: "Sam likes your post",
        push: false,
      });
      expect(push.sent).toEqual([]);
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId },
      });
      expect(stored.value).toMatchObject([{ message: "Sam likes your post" }]);
    });

    test("a granted permission's notification is pushed, unless push is false", async () => {
      const { dbs, db } = ctx();
      await createAppDB(dbs, getDbName(senderId, appId), senderId);
      await seedPrimaryTeam(db, recipientId);
      await subscribe(recipientId, 1);
      const grant = async (notification: object) => {
        const reply = await call(permissionsCreate, senderId, {
          permission: {
            collectionName: "lists",
            granteeType: "user",
            granteeId: recipientId,
            types: ["read"],
          },
          notification,
        });
        await pushesDone();
        return reply;
      };
      const quiet = await grant({ message: "Quiet", push: false });
      expect(quiet.error).toBeUndefined();
      expect(push.sent).toEqual([]);

      await grant({ message: "A list", path: "/lists/42" });
      expect(push.sent).toHaveLength(1);
      expect(push.sent[0]?.payload).toMatchObject({
        message: "A list",
        path: "/lists/42",
      });
    });

    test("sharing from another owner's DB: the sender is who shares, not the owner", async () => {
      const { dbs, db, stores } = ctx();
      const owner = "push-owner";
      await seedUser(db, owner, {
        name: "Olga Owner",
        handle: "olga",
        email: "olga@push.test",
      });
      const appDb = await createAppDB(dbs, getDbName(owner, appId), owner);
      for (const id of [owner, senderId, recipientId]) {
        await seedPrimaryTeam(db, id);
      }
      unwrap(
        await appDb.insertOne(collectionNames.permissions, {
          collectionName: collectionNames.permissions,
          granteeType: "user",
          granteeId: senderId,
          types: ["insert"],
          filter: {},
        }),
      );
      await subscribe(recipientId, 1);
      const reply = await call(permissionsCreate, senderId, {
        ownerId: owner,
        permission: {
          collectionName: "lists",
          granteeType: "user",
          granteeId: recipientId,
          types: ["read"],
        },
        notification: { message: "A list" },
      });
      expect(reply.error).toBeUndefined();
      await pushesDone();
      expect(push.sent.map((s) => s.payload)).toMatchObject([
        { senderId, senderName: "Sam Sender", message: "A list" },
      ]);
      expect(unwrap(await stores.notifications.of(recipientId))).toMatchObject([
        { senderId },
      ]);
    });

    test("a path can't lead to another site", async () => {
      for (const path of [
        "https://evil.test/x",
        "//evil.test/x",
        "/\\evil.test",
        // Browsers strip tabs and newlines: "//evil.test"
        "/\t/evil.test",
        "/\n/evil.test",
      ]) {
        const res = await notify({
          recipientId,
          message: "Hi",
          path,
        });
        expect(res.error?.message).toMatch(/"path"/);
      }
    });

    test("nothing is pushed when the recipient turned push off for the app", async () => {
      await subscribe(recipientId, 1);
      await ctx().db.insertOne(collectionNames.notification_settings, {
        userId: recipientId,
        appId,
        push: false,
      });
      await notify({ recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("a gone device is forgotten", async () => {
      await subscribe(recipientId, 1);
      await subscribe(recipientId, 2);
      push.answer = (e) =>
        e === endpoint(1) ? { status: "gone" } : { status: "sent" };
      await notify({ recipientId, message: "Hi" });
      expect((await devices(recipientId)).map((d) => d.endpoint)).toEqual([
        endpoint(2),
      ]);
    });

    test("a device gets one user's pushes: the last to subscribe it", async () => {
      await subscribe(senderId, 1);
      await subscribe(recipientId, 1);
      expect(await devices(senderId)).toEqual([]);
      expect((await devices(recipientId)).map((d) => d.endpoint)).toEqual([
        endpoint(1),
      ]);
    });

    test("a user keeps at most 10 devices per app, dropping the oldest", async () => {
      for (let n = 1; n <= 11; n++) {
        await subscribe(recipientId, n);
        await new Promise((r) => setTimeout(r, 2));
      }
      const left = (await devices(recipientId)).map((d) => d.endpoint);
      expect(left).toHaveLength(10);
      expect(left).not.toContain(endpoint(1));
    });

    test("unsubscribing stops the device's pushes", async () => {
      await subscribe(recipientId, 1);
      expect(
        await call(pushUnsubscribe, recipientId, { endpoint: endpoint(1) }),
      ).toEqual({
        message: "Unsubscribed from push",
      });
      await notify({ recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("in an app they don't use: only from people they know", async () => {
      const stored = async () =>
        (
          (
            await ctx().db.getAll(collectionNames.notifications, {
              filter: { recipientId },
            })
          ).value as { message: string }[]
        ).map((n) => n.message);
      const notifyOf = (message: string) => notify({ recipientId, message });
      await subscribe(recipientId, 1);
      await ctx().db.deleteOne(
        collectionNames.app_authorizations,
        recipientAuthId,
      );

      const dropped = await notifyOf("From a stranger");
      expect(await stored()).toEqual([]);
      expect(push.sent).toEqual([]);

      await ctx().db.insertOne(collectionNames.contacts, {
        userId: senderId,
        contactUserId: recipientId,
        connected: true,
      });
      // The same reply: the sender can't tell
      expect(await notifyOf("From a contact")).toEqual(dropped);
      expect(await stored()).toEqual(["From a contact"]);
      expect(push.sent).toHaveLength(1);
    });

    test("who may push: contacts, teams, others; for the app and for all apps", async () => {
      const set = (appId: string, change: object) =>
        ctx().stores.notificationSettings.insert({
          userId: recipientId,
          appId,
          push: true,
          fromContacts: true,
          fromTeams: true,
          fromOthers: true,
          ...change,
        });
      const pushed = async (message: string) => {
        const before = push.sent.length;
        await notify({ recipientId, message });
        return push.sent.length > before;
      };
      await subscribe(recipientId, 1);

      // Sam only shares the app with Rae
      unwrap(await set(appId, { fromOthers: false }));
      expect(await pushed("From someone else")).toBe(false);
      // Still created: listed in the app and on the dashboard
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId },
      });
      expect(stored.value).toMatchObject([{ message: "From someone else" }]);

      // A contact now
      await ctx().db.insertOne(collectionNames.contacts, {
        userId: senderId,
        contactUserId: recipientId,
        connected: true,
      });
      expect(await pushed("From a contact")).toBe(true);
      // Not from contacts in any app
      unwrap(await set("*", { fromContacts: false }));
      expect(await pushed("From a contact, all apps off")).toBe(false);

      // Also in a team with Rae: the team lets it through
      await seedPrimaryTeam(ctx().db, "shared-team", {
        ownerId: senderId,
        admins: [senderId],
        members: [recipientId],
        primary: false,
      });
      expect(await pushed("From a teammate")).toBe(true);
    });

    test("push off for all apps: nothing pushed in any", async () => {
      await subscribe(recipientId, 1);
      await ctx().db.insertOne(collectionNames.notification_settings, {
        userId: recipientId,
        appId: "*",
        push: false,
        fromContacts: true,
        fromTeams: true,
        fromOthers: true,
      });
      await notify({ recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("a blocked sender's notifications are dropped, and the sender can't tell", async () => {
      const { dbs, db } = ctx();
      await createAppDB(dbs, getDbName(senderId, appId), senderId);
      await seedPrimaryTeam(db, recipientId);
      await subscribe(recipientId, 1);
      const before = await notify({ recipientId, message: "Before" });
      unwrap(
        await ctx().stores.blockedUsers.insert({
          userId: recipientId,
          blockedId: senderId,
        }),
      );
      expect(await notify({ recipientId, message: "Blocked" })).toEqual(before);
      const shared = await call(permissionsCreate, senderId, {
        permission: {
          collectionName: "lists",
          granteeType: "user",
          granteeId: recipientId,
          types: ["read"],
        },
        notification: { message: "Shared, blocked" },
      });
      await pushesDone();
      // Shared all the same, without a word
      expect(shared.error).toBeUndefined();
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId },
      });
      expect(
        (stored.value as { message: string }[]).map((n) => n.message),
      ).toEqual(["Before"]);
      expect(push.sent).toHaveLength(1);
    });

    describe("settings over REST", () => {
      let httpServer: http.Server;
      const jwt = () =>
        `Bearer ${genAuthToken(recipientId, config.jwtPrivateKey)}`;

      beforeEach(() => {
        const c = config as unknown as Record<string, unknown>;
        c.frontendDir = "./";
        c.getDataLocation = async () => undefined;
        httpServer = server(config);
      });
      afterEach(() => {
        httpServer.close();
      });

      test("push is on by default, and can be turned off and on", async () => {
        await subscribe(recipientId, 1);
        const path = `/api/v1/notifications/settings/${appId}`;
        const settings = async () =>
          (
            await request(httpServer)
              .get(path)
              .set("Authorization", jwt())
              .expect(200)
          ).body;
        const all = {
          push: true,
          fromContacts: true,
          fromTeams: true,
          fromOthers: true,
        };
        expect(await settings()).toEqual({ ...all, pushDevices: 1 });
        for (const push of [false, true]) {
          await request(httpServer)
            .put(path)
            .set("Authorization", jwt())
            .send({ push })
            .expect(204);
          expect(await settings()).toEqual({ ...all, push, pushDevices: 1 });
        }
      });

      test("settings for all apps, and who may push", async () => {
        const settings = async (path: string) =>
          (
            await request(httpServer)
              .get(path)
              .set("Authorization", jwt())
              .expect(200)
          ).body;
        const forAll = "/api/v1/notifications/settings";
        const forApp = `${forAll}/${appId}`;
        await request(httpServer)
          .put(forAll)
          .set("Authorization", jwt())
          .send({ fromOthers: false })
          .expect(204);
        await request(httpServer)
          .put(forApp)
          .set("Authorization", jwt())
          .send({ fromContacts: false, fromTeams: false })
          .expect(204);
        expect(await settings(forAll)).toEqual({
          push: true,
          fromContacts: true,
          fromTeams: true,
          fromOthers: false,
        });
        expect(await settings(forApp)).toEqual({
          push: true,
          fromContacts: false,
          fromTeams: false,
          fromOthers: true,
          pushDevices: 0,
        });
        const bad = await request(httpServer)
          .put(forAll)
          .set("Authorization", jwt())
          .send({ fromStrangers: false })
          .expect(400);
        expect(bad.body.message).toMatch(/"fromStrangers" is not allowed/);
      });

      test("blocking: list, block, unblock", async () => {
        const blocked = async () =>
          (
            await request(httpServer)
              .get("/api/v1/notifications/blocked")
              .set("Authorization", jwt())
              .expect(200)
          ).body;
        const block = (id: string) =>
          request(httpServer)
            .put(`/api/v1/notifications/blocked/${id}`)
            .set("Authorization", jwt());
        expect(await blocked()).toEqual([]);
        // Twice is once
        await block(senderId).expect(204);
        await block(senderId).expect(204);
        // No email: Rae and Sam aren't contacts
        expect(await blocked()).toEqual([
          { id: senderId, handle: "sam", name: "Sam Sender" },
        ]);
        expect((await block(recipientId).expect(400)).body.message).toBe(
          "You can't block yourself",
        );
        expect((await block("nobody").expect(404)).body.message).toBe(
          "User does not exist",
        );
        await request(httpServer)
          .delete(`/api/v1/notifications/blocked/${senderId}`)
          .set("Authorization", jwt())
          .expect(204);
        expect(await blocked()).toEqual([]);
      });

      test("changes at once all work", async () => {
        const replies = await Promise.all(
          [false, false, false, false].map((push) =>
            request(httpServer)
              .put(`/api/v1/notifications/settings/${appId}`)
              .set("Authorization", jwt())
              .send({ push }),
          ),
        );
        expect(replies.map((r) => r.status)).toEqual([204, 204, 204, 204]);
      });

      test("ending a session stops its device's pushes, not others'", async () => {
        const session = async (n: number) =>
          unwrap(
            await ctx().stores.sessions.insert({
              appId,
              userId: recipientId,
              accessTokenHash: hashSecret(`at-${n}`),
              accessTokenExpiresAt: new Date(Date.now() + 3600_000),
              scope: ["openid"],
            }),
          );
        const phone = await session(1);
        const laptop = await session(2);
        // Over a real connection, which knows its session from its token
        await new Promise<void>((r) => httpServer.listen(0, r));
        const { port } = httpServer.address() as { port: number };
        const socket = io(`http://localhost:${port}`, {
          auth: { token: "at-1" },
          transports: ["websocket"],
          reconnection: false,
        });
        try {
          const reply = await socket
            .timeout(5000)
            .emitWithAck("v1:push:subscribe", {
              endpoint: endpoint(1),
              keys: keysOf(device()),
            });
          expect(reply).toEqual({ message: "Subscribed to push" });
        } finally {
          socket.close();
        }
        await subscribe(recipientId, 2, laptop);
        const end = (id: string) =>
          request(httpServer)
            .delete(`/api/v1/sessions/${id}`)
            .set("Authorization", jwt())
            .expect(200);
        await end(phone);
        await notify({ recipientId, message: "Hi" });
        expect(push.sent.map((s) => s.target.endpoint)).toEqual([endpoint(2)]);

        // Logged in again on the laptop: its device goes with the new session
        const again = await session(3);
        expect(await subscribed(recipientId, 2, again)).toBe(true);
        await end(laptop);
        expect(await devices(recipientId)).toHaveLength(1);
        await end(again);
        expect(await devices(recipientId)).toEqual([]);
      });

      test("refuses an unknown app and an empty change", async () => {
        const unknown = await request(httpServer)
          .put("/api/v1/notifications/settings/nope")
          .set("Authorization", jwt())
          .send({ push: false })
          .expect(404);
        expect(unknown.body.message).toBe("App does not exist");
        await request(httpServer)
          .put(`/api/v1/notifications/settings/${appId}`)
          .set("Authorization", jwt())
          .send({})
          .expect(400);
      });

      test("revoking the app drops its devices", async () => {
        await subscribe(recipientId, 1);
        await request(httpServer)
          .delete(`/api/v1/app_authorizations/${recipientAuthId}`)
          .set("Authorization", jwt())
          .expect(200);
        expect(await devices(recipientId)).toEqual([]);
      });
    });
  });
}
