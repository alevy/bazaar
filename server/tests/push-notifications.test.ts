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

import {
  encrypt,
  vapidAuthorization,
  createWebPushSender,
  generateVapidKeys,
} from "../push/webpush.ts";
import { createRecordingPush, type RecordingPush } from "../push/mock.ts";
import { pushFromEnv } from "../push/env.ts";
import {
  pushKey,
  pushSubscribe,
  pushUnsubscribe,
  isPushEndpoint,
} from "../api/push.ts";
import { notificationsCreate } from "../api/notifications.ts";
import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames } from "../db/names.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext } from "./helpers/context.ts";
import { seedUser } from "./helpers/seed.ts";
import type { ServerConfig } from "../types/config.ts";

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
    ) =>
      new Promise<Reply>((resolve) => {
        void (
          handler(config) as (
            this: unknown,
            p: object,
            cb: (r: Reply) => void,
          ) => unknown
        ).call({ userId, appId }, payload, resolve);
      });
    const keysOf = ({ p256dh, auth }: ReturnType<typeof device>) => ({
      p256dh,
      auth,
    });
    const subscribe = (userId: string, n: number) =>
      call(pushSubscribe, userId, {
        endpoint: endpoint(n),
        keys: keysOf(device()),
      });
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

      const res = await call(notificationsCreate, senderId, {
        recipientId,
        message: "New message from Sam",
        url: "/chats/7",
      });
      expect(res.error).toBeUndefined();
      expect(push.sent.map((s) => s.target.endpoint).sort()).toEqual([
        endpoint(1),
        endpoint(2),
      ]);
      expect(push.sent[0]!.payload).toMatchObject({
        id: (res.data as { id: string }).id,
        appId,
        appName: "Chatty",
        senderId,
        senderName: "Sam Sender",
        message: "New message from Sam",
        url: "/chats/7",
      });
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId },
      });
      expect(stored.value).toMatchObject([{ url: "/chats/7" }]);
    });

    test("only a path in the app is a url", async () => {
      for (const url of [
        "https://evil.test/x",
        "//evil.test/x",
        "/\\evil.test",
      ]) {
        const res = await call(notificationsCreate, senderId, {
          recipientId,
          message: "Hi",
          url,
        });
        expect(res.error?.message).toMatch(/url/);
      }
    });

    test("nothing is pushed when the recipient turned push off for the app", async () => {
      await subscribe(recipientId, 1);
      await ctx().db.insertOne(collectionNames.notification_settings, {
        userId: recipientId,
        appId,
        dashboard: true,
        email: true,
        push: false,
      });
      await call(notificationsCreate, senderId, { recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("a gone device is forgotten", async () => {
      await subscribe(recipientId, 1);
      await subscribe(recipientId, 2);
      push.answer = (e) =>
        e === endpoint(1) ? { status: "gone" } : { status: "sent" };
      await call(notificationsCreate, senderId, { recipientId, message: "Hi" });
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
      await call(notificationsCreate, senderId, { recipientId, message: "Hi" });
      expect(push.sent).toEqual([]);
    });

    test("email off: the notification stands, the email doesn't go", async () => {
      const sent = vi.spyOn(config.email, "sendBzrEmail").mockClear();
      await call(notificationsCreate, senderId, {
        recipientId,
        message: "Hi",
        sendMessage: "always",
      });
      expect(sent).toHaveBeenCalledTimes(1);

      await ctx().db.insertOne(collectionNames.notification_settings, {
        userId: recipientId,
        appId,
        dashboard: true,
        email: false,
        push: true,
      });
      sent.mockClear();
      const res = await call(notificationsCreate, senderId, {
        recipientId,
        message: "Hi",
        sendMessage: "always",
      });
      expect(res.error).toBeUndefined();
      expect(sent).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    describe("who may notify", () => {
      const stored = async () =>
        (
          await ctx().db.getAll(collectionNames.notifications, {
            filter: { recipientId },
          })
        ).value as { message: string }[];
      const notify = (message: string) =>
        call(notificationsCreate, senderId, {
          recipientId,
          message,
          sendMessage: "always",
        });
      const settings = (row: object) =>
        ctx().db.insertOne(collectionNames.notification_settings, {
          userId: recipientId,
          dashboard: true,
          email: true,
          push: true,
          ...row,
        });

      test("an app they don't use: only from people they know", async () => {
        await subscribe(recipientId, 1);
        await ctx().db.deleteOne(
          collectionNames.app_authorizations,
          recipientAuthId,
        );
        const sent = vi.spyOn(config.email, "sendBzrEmail").mockClear();

        // Dropped, with the same reply
        const res = await notify("From a stranger");
        expect(res.error).toBeUndefined();
        expect(res.data).toMatchObject({
          id: expect.any(String),
          recipientId,
          message: "From a stranger",
        });
        expect(await stored()).toEqual([]);
        expect(push.sent).toEqual([]);
        expect(sent).not.toHaveBeenCalled();

        await ctx().db.insertOne(collectionNames.contacts, {
          userId: senderId,
          contactUserId: recipientId,
          connected: true,
        });
        await notify("From a contact");
        expect((await stored()).map((n) => n.message)).toEqual([
          "From a contact",
        ]);
        expect(push.sent).toHaveLength(1);
        expect(sent).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
      });

      test("people they know only, for an app they use", async () => {
        await settings({ appId, from: "known" });
        await notify("From a stranger");
        expect(await stored()).toEqual([]);

        await ctx().db.insertOne(collectionNames.teams, {
          name: "Both",
          ownerType: "user",
          ownerId: senderId,
          primary: false,
          admins: [senderId],
          members: [recipientId],
        });
        await notify("From a teammate");
        expect((await stored()).map((n) => n.message)).toEqual([
          "From a teammate",
        ]);
      });

      test("people they know only, for all apps; the app's own setting wins", async () => {
        await settings({ appId: "*", from: "known" });
        await notify("Dropped");
        expect(await stored()).toEqual([]);
        await settings({ appId, from: "anyone" });
        await notify("Taken");
        expect((await stored()).map((n) => n.message)).toEqual(["Taken"]);
      });

      test("a channel off for all apps is off for each", async () => {
        await subscribe(recipientId, 1);
        await settings({ appId: "*", email: false, push: false });
        const sent = vi.spyOn(config.email, "sendBzrEmail").mockClear();
        await notify("Hi");
        expect((await stored()).map((n) => n.message)).toEqual(["Hi"]);
        expect(push.sent).toEqual([]);
        expect(sent).not.toHaveBeenCalled();
        vi.restoreAllMocks();
      });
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

      test("all on by default; set one channel, the others stay", async () => {
        await subscribe(recipientId, 1);
        const path = `/api/v1/notifications/settings/${appId}`;
        expect(
          (
            await request(httpServer)
              .get(path)
              .set("Authorization", jwt())
              .expect(200)
          ).body,
        ).toEqual({
          dashboard: true,
          email: true,
          push: true,
          from: "anyone",
          allApps: { dashboard: true, email: true, push: true },
          pushDevices: 1,
        });

        expect(
          (
            await request(httpServer)
              .put(path)
              .set("Authorization", jwt())
              .send({ push: false })
              .expect(200)
          ).body,
        ).toEqual({
          dashboard: true,
          email: true,
          push: false,
          from: "anyone",
        });
        await request(httpServer)
          .put(path)
          .set("Authorization", jwt())
          .send({ email: false })
          .expect(200);
        expect(
          (
            await request(httpServer)
              .get(path)
              .set("Authorization", jwt())
              .expect(200)
          ).body,
        ).toEqual({
          dashboard: true,
          email: false,
          push: false,
          from: "anyone",
          allApps: { dashboard: true, email: true, push: true },
          pushDevices: 1,
        });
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

      test("dashboard off leaves the app's notifications out of the dashboard", async () => {
        await call(notificationsCreate, senderId, {
          recipientId,
          message: "Hi",
        });
        const list = async () =>
          (
            await request(httpServer)
              .get("/api/v1/notifications")
              .set("Authorization", jwt())
              .expect(200)
          ).body as { message: string }[];
        expect((await list()).map((n) => n.message)).toEqual(["Hi"]);
        await request(httpServer)
          .put(`/api/v1/notifications/settings/${appId}`)
          .set("Authorization", jwt())
          .send({ dashboard: false })
          .expect(200);
        expect(await list()).toEqual([]);
      });

      test("settings for all apps", async () => {
        const path = "/api/v1/notifications/settings";
        const get = async (p: string) =>
          (
            await request(httpServer)
              .get(p)
              .set("Authorization", jwt())
              .expect(200)
          ).body;
        expect(await get(path)).toEqual({
          dashboard: true,
          email: true,
          push: true,
          from: null,
          otherApps: [],
        });
        expect(
          (
            await request(httpServer)
              .put(path)
              .set("Authorization", jwt())
              .send({ email: false, from: "known" })
              .expect(200)
          ).body,
        ).toEqual({ dashboard: true, email: false, push: true, from: "known" });
        // The app shows what all apps turned off, and whose it takes
        expect(await get(`${path}/${appId}`)).toMatchObject({
          email: true,
          from: "known",
          allApps: { dashboard: true, email: false, push: true },
        });
        // Anyone, in every app, isn't a choice
        await request(httpServer)
          .put(path)
          .set("Authorization", jwt())
          .send({ from: "anyone" })
          .expect(400);
        expect(
          (
            await request(httpServer)
              .put(path)
              .set("Authorization", jwt())
              .send({ from: null })
              .expect(200)
          ).body.from,
        ).toBeNull();
      });

      test("dashboard off for all apps empties the dashboard", async () => {
        await call(notificationsCreate, senderId, {
          recipientId,
          message: "Hi",
        });
        await request(httpServer)
          .put("/api/v1/notifications/settings")
          .set("Authorization", jwt())
          .send({ dashboard: false })
          .expect(200);
        expect(
          (
            await request(httpServer)
              .get("/api/v1/notifications")
              .set("Authorization", jwt())
              .expect(200)
          ).body,
        ).toEqual([]);
      });

      test("apps they muted and don't use are listed with all apps", async () => {
        await ctx().db.insertOne(collectionNames.apps, {
          id: "other-app",
          ownerId: senderId,
          name: "Spammy",
          url: "https://spammy.example.test",
          redirectUris: [],
        });
        const off = { dashboard: false, email: false, push: false };
        for (const id of ["other-app", appId]) {
          await request(httpServer)
            .put(`/api/v1/notifications/settings/${id}`)
            .set("Authorization", jwt())
            .send(off)
            .expect(200);
        }
        const list = async () =>
          (
            await request(httpServer)
              .get("/api/v1/notifications/settings")
              .set("Authorization", jwt())
              .expect(200)
          ).body.otherApps;
        // Not the app they use: it has its own page
        expect(await list()).toEqual([
          { appId: "other-app", appName: "Spammy", ...off },
        ]);
        await request(httpServer)
          .put("/api/v1/notifications/settings/other-app")
          .set("Authorization", jwt())
          .send({ dashboard: true, email: true, push: true })
          .expect(200);
        expect(await list()).toEqual([]);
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
