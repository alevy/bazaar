import { vi } from "vitest";
import request from "supertest";
import http from "http";

import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext, createAppDB } from "./helpers/context.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import { collectionNames, getDbName } from "../db/names.ts";
import { ErrorTypes } from "../errors/api.ts";
import { unwrap } from "../types/result.ts";
import { server } from "../server.ts";
import { ioEvents } from "../routes/api.ts";
import { rateLimitNames, socketEventLimit } from "../limits/constants.ts";
import { socketEventsTotal } from "../metrics.ts";
import { createApiUsage } from "../utils/api-usage.ts";
import { createBytesServed, type BytesServed } from "../utils/bytes-served.ts";
import { usageMonth } from "../utils/api-usage.ts";
import { signFileToken } from "../utils/file-url.ts";
import { rateLimitWatchdog, type WatchdogMode } from "../utils/watchdog.ts";
import type { BlobStore } from "../blob/types.ts";
import type { ApiCallback, BazaarSocket } from "../types/api.ts";
import type { ServerConfig } from "../types/config.ts";
import { errorsTotal } from "../metrics.ts";
import { counted } from "./helpers/metrics.ts";

const me = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const appId = "limits-app";
const gb = 1024 ** 3;

function memoryBlobStore(): BlobStore {
  const blobs = new Map<string, { data: Buffer; contentType: string }>();
  return {
    put: async (key, data, contentType) => {
      blobs.set(key, { data, contentType });
    },
    putIfAbsent: async () => true,
    get: async (key) => blobs.get(key) ?? null,
    delete: async (key) => {
      blobs.delete(key);
    },
    exists: async (key) => blobs.has(key),
  };
}

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("rate limits", () => {
      const ctx = useTestContext({ factory });
      let httpServer: http.Server | undefined;
      let bytesServed: BytesServed;

      beforeEach(async () => {
        const { dbs, db } = ctx();
        for (const [id, handle] of [
          [me, "me"],
          [other, "other"],
        ] as const) {
          unwrap(
            await db.insertOne(collectionNames.users, {
              id,
              handle,
              name: handle,
              email: `${handle}@example.com`,
            }),
          );
          unwrap(
            await db.insertOne(collectionNames.teams, {
              id,
              name: "Me",
              ownerType: "user",
              ownerId: id,
              primary: true,
              admins: [id],
              members: [],
              requests: [],
              invites: [],
            }),
          );
          await createAppDB(dbs, getDbName(id, appId), id);
          const inAnHour = new Date(Date.now() + 3600_000);
          await bazaarDb(dbs).insertOne(collectionNames.sessions, {
            userId: id,
            appId,
            accessToken: `access-${id}`,
            accessTokenExpiresAt: inAnHour,
            refreshToken: `refresh-${id}`,
            refreshTokenExpiresAt: inAnHour,
            scope: "openid",
            created: new Date(),
          });
        }
        unwrap(
          await db.insertOne(collectionNames.apps, {
            id: appId,
            ownerId: me,
            name: "Limits App",
            url: "http://localhost:5199",
            redirectUris: [],
          }),
        );
      });

      afterEach(() => {
        httpServer?.close();
        httpServer = undefined;
      });

      function withWatchdog(mode: WatchdogMode) {
        const { dbs, serverConfig } = ctx();
        bytesServed = createBytesServed(dbs.stores);
        return {
          ...serverConfig,
          watchdog: rateLimitWatchdog(mode),
          blobStore: memoryBlobStore(),
          bytesServed,
          frontendDir: "./",
          getDataLocation: async () => undefined,
        } as unknown as ServerConfig;
      }

      it("names no client can pick become metric labels", async () => {
        const emit = socketClient(withWatchdog("log"));
        const made = `made-up-${Date.now()}`;
        // No such handler, so no answer
        void emit(made, {});
        const { values } = await socketEventsTotal.get();
        expect(values.some((v) => v.labels.event === made)).toBe(false);
        expect(values.some((v) => v.labels.event === "unknown")).toBe(true);
      });

      function socketClient(config: ServerConfig) {
        const middlewares: ((p: unknown[], next: () => void) => void)[] = [];
        const handlers: Record<
          string,
          (payload: unknown, cb: ApiCallback) => unknown
        > = {};
        const socket = {
          id: "socket-1",
          userId: me,
          appId,
          changefeeds: {},
          join: () => {},
          use: (fn: (p: unknown[], next: () => void) => void) =>
            middlewares.push(fn),
          on: (
            event: string,
            fn: (payload: unknown, cb: ApiCallback) => unknown,
          ) => (handlers[event] = fn),
        };
        ioEvents(config)(socket as unknown as BazaarSocket);

        /** The first answer, and whether the handler ran */
        return (event: string, payload: unknown, noAck = false) => {
          const packet: unknown[] = [event, payload];
          return new Promise<{
            response?: Parameters<ApiCallback>[0];
            handled: boolean;
          }>((resolve) => {
            if (!noAck) {
              packet[2] = ((response) =>
                resolve({ response, handled })) as ApiCallback;
            }
            let handled = false;
            let i = 0;
            const next = () => {
              const mw = middlewares[i++];
              if (mw) {
                mw(packet, next);
              } else {
                handled = true;
                void handlers[event]?.call(
                  socket,
                  packet[1],
                  packet[2] as ApiCallback,
                );
              }
            };
            next();
            if (noAck) resolve({ handled });
          });
        };
      }

      describe("socket events", () => {
        const event = "v1:contacts:list";
        const max = socketEventLimit[0]!.max;

        it("answers RequestLimit past the limit, without running the handler or counting usage", async () => {
          const { dbs } = ctx();
          const apiUsage = createApiUsage(dbs.stores);
          const config = withWatchdog("enforce");
          const emit = socketClient({ ...config, apiUsage });

          for (let i = 0; i < max; i++) {
            config.watchdog.inc(event, me, appId);
          }
          const { response, handled } = await emit(event, {});
          expect(handled).toBe(false);
          expect(response?.error).toEqual({
            type: ErrorTypes.RequestLimit,
            message: expect.stringContaining(
              `You reached your request limit for ${event} (1200 per minute)`,
            ),
          });
          await apiUsage.flush();
          expect(unwrap(await dbs.stores.apiUsage.of(me))).toEqual([]);

          // Other events still answer
          const open = await emit("v1:notifications:list", {});
          expect(open.handled).toBe(true);
        });

        it("survives a refusal of a call without an ack", async () => {
          const config = withWatchdog("enforce");
          const emit = socketClient(config);
          for (let i = 0; i < max; i++) config.watchdog.inc(event, me, appId);
          expect((await emit(event, {}, true)).handled).toBe(false);
        });

        it("makes made-up event names share a limit", async () => {
          const config = withWatchdog("enforce");
          const emit = socketClient(config);
          for (let i = 0; i < max; i++) {
            config.watchdog.inc("unknown", me, appId);
          }
          const { response } = await emit("v1:made:up", {});
          expect(response?.error?.type).toBe(ErrorTypes.RequestLimit);
          expect(response?.error?.message).toContain("unknown");
        });

        it("refuses nothing in log mode", async () => {
          const config = withWatchdog("log");
          const emit = socketClient(config);
          for (let i = 0; i < max; i++) config.watchdog.inc(event, me, appId);
          const { handled, response } = await emit(event, {});
          expect(handled).toBe(true);
          expect(response?.error).toBeUndefined();
        });
      });

      describe("email", () => {
        function mailConfig(mode: WatchdogMode) {
          const config = withWatchdog(mode);
          const sendUserEmail = vi.fn(async () => ({ success: true }));
          const sendBzrEmail = vi.fn(async () => ({ success: true }));
          return {
            config: {
              ...config,
              email: { ...config.email, sendUserEmail, sendBzrEmail },
            } as unknown as ServerConfig,
            sendUserEmail,
            sendBzrEmail,
          };
        }
        const message = { subject: "Hi", text: "Hello" };
        // `other` trusts me, so may be emailed
        beforeEach(async () => {
          unwrap(
            await ctx().db.insertOne(collectionNames.contacts, {
              userId: me,
              contactUserId: other,
              connected: true,
            }),
          );
        });

        it("counts recipients, not events, and refuses before sending", async () => {
          const { config, sendUserEmail } = mailConfig("enforce");
          const emit = socketClient(config);
          config.watchdog.inc(rateLimitNames.email, me, appId, 99);

          const twoOver = await emit("v1:email:sendMessage", {
            ...message,
            toUserIds: [me, other],
          });
          expect(twoOver.response?.error).toEqual({
            type: ErrorTypes.RequestLimit,
            message: expect.stringContaining(
              `You reached your request limit for email (100 recipients per hour)`,
            ),
          });
          expect(sendUserEmail).not.toHaveBeenCalled();

          const one = await emit("v1:email:sendMessage", {
            ...message,
            toUserIds: [other],
          });
          expect(one.response?.error).toBeUndefined();
          expect(sendUserEmail).toHaveBeenCalledTimes(1);

          const invite = await emit("v1:email:sendCalendarInvite", {
            userIds: [other],
            eventName: "Lunch",
            startTs: new Date(),
            endTs: new Date(),
            message: "Lunch",
          });
          expect(invite.response?.error?.type).toBe(ErrorTypes.RequestLimit);
          expect(sendUserEmail).toHaveBeenCalledTimes(1);
        });

        it("keeps a granted permission when its email is over the limit", async () => {
          const { dbs } = ctx();
          const { config, sendBzrEmail } = mailConfig("enforce");
          const emit = socketClient(config);
          config.watchdog.inc(rateLimitNames.email, me, appId, 100);

          const { response } = await emit("v1:permissions:create", {
            permission: {
              collectionName: "notes",
              granteeType: "user",
              granteeId: other,
              types: ["read"],
            },
            notification: { createNotification: true, sendMessage: "always" },
          });
          expect(response?.error).toBeUndefined();
          expect(sendBzrEmail).not.toHaveBeenCalled();
          expect(unwrap(await dbs.stores.notifications.of(other))).toHaveLength(
            1,
          );
        });

        it("sends in log mode past the limit", async () => {
          const { config, sendUserEmail } = mailConfig("log");
          const emit = socketClient(config);
          config.watchdog.inc(rateLimitNames.email, me, appId, 100);
          const { response } = await emit("v1:email:sendMessage", {
            ...message,
            toUserIds: [other],
          });
          expect(response?.error).toBeUndefined();
          expect(sendUserEmail).toHaveBeenCalledTimes(1);
        });
      });

      describe("file routes", () => {
        const auth = `Bearer access-${me}`;
        const content = Buffer.from("hello file");

        /** A file of mine, whose metadata can claim another size */
        async function addFile(config: ServerConfig, size = content.length) {
          const { appData } = ctx();
          const id = "file-1";
          const dbName = getDbName(me, appId);
          const appDb = unwrap(await appData.open(dbName)).db;
          unwrap(
            await appDb.insertOne(collectionNames.files, {
              id,
              filename: "a.txt",
              contentType: "text/plain",
              size,
              path: "",
              createdAt: new Date().toISOString(),
              createdBy: me,
            }),
          );
          await config.blobStore.put(`${dbName}/${id}`, content, "text/plain");
          return `/sdk-api/v1/files/${id}`;
        }

        async function served(userId = me) {
          const { dbs } = ctx();
          await bytesServed.flush();
          return unwrap(await dbs.stores.bytesServed.of(userId));
        }

        function expectRefused(res: request.Response, limit: string) {
          expect(res.status).toBe(429);
          expect(res.body.type).toBe(ErrorTypes.RequestLimit);
          expect(res.body.message).toContain(
            `You reached your request limit for ${limit}`,
          );
          expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
        }

        it("a malformed upload is 400 and counts no error", async () => {
          const config = withWatchdog("log");
          const before = await counted(errorsTotal, { source: "http" });
          const url = await addFile(config);
          httpServer = server(config);
          const answers = [
            await request(httpServer)
              .post("/sdk-api/v1/files")
              .set("Authorization", auth)
              .attach("wrong", content, "b.txt"),
            await request(httpServer)
              .put(url)
              .set("Authorization", auth)
              .attach("wrong", content, "b.txt"),
            await request(httpServer)
              .post("/sdk-api/v1/files")
              .set("Authorization", auth)
              .set("Content-Type", "multipart/form-data; boundary=XX")
              .send('--XX\r\nContent-Disposition: form-data; name="file"'),
          ];
          for (const res of answers) {
            expect(res.status).toBe(400);
            expect(res.body).toEqual({ message: "Invalid request" });
          }
          expect(await counted(errorsTotal, { source: "http" })).toBe(before);
        });

        it("refuses downloads past the count limit with a typed 429", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          httpServer = server(config);
          for (let i = 0; i < 1000; i++) {
            config.watchdog.inc(rateLimitNames.download, me, appId);
          }
          expectRefused(
            await request(httpServer).get(url).set("Authorization", auth),
            "sdk:files:download (1000 per hour)",
          );
          // Another user of the app isn't affected
          const res = await request(httpServer)
            .get(`${url}?ownerId=${me}`)
            .set("Authorization", `Bearer access-${other}`);
          expect(res.status).not.toBe(429);
          expect(await served()).toEqual([]);
        });

        it("refuses a download that would pass the bytes limit, without reading the blob", async () => {
          const config = withWatchdog("enforce");
          const get = vi.spyOn(config.blobStore, "get");
          const url = await addFile(config, 6 * gb);
          httpServer = server(config);
          expectRefused(
            await request(httpServer).get(url).set("Authorization", auth),
            "sdk:files:download:bytes (5 GB per hour)",
          );
          expect(get).not.toHaveBeenCalled();
          expect(await served()).toEqual([]);
        });

        it("refuses uploads and replaces past their limits, before reading the file", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          httpServer = server(config);
          for (let i = 0; i < 300; i++) {
            config.watchdog.inc(rateLimitNames.upload, me, appId);
            config.watchdog.inc(rateLimitNames.replace, me, appId);
          }
          expectRefused(
            await request(httpServer)
              .post("/sdk-api/v1/files")
              .set("Authorization", auth)
              .attach("file", content, "b.txt"),
            "sdk:files:upload (300 per hour)",
          );
          expectRefused(
            await request(httpServer)
              .put(url)
              .set("Authorization", auth)
              .attach("file", content, "b.txt"),
            "sdk:files:replace (300 per hour)",
          );
        });

        it("refuses nothing in log mode, and still meters", async () => {
          const config = withWatchdog("log");
          const url = await addFile(config, 6 * gb);
          httpServer = server(config);
          // Within the monthly limit, which always refuses
          for (let i = 0; i < 1000; i++) {
            config.watchdog.inc(rateLimitNames.download, me, appId);
          }
          const res = await request(httpServer)
            .get(url)
            .set("Authorization", auth);
          expect(res.status).toBe(200);
          expect((await served())[0]?.bytes).toBe(content.length);
        });

        it("meters a download per user, owner, app and month, in bytes served", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          httpServer = server(config);
          for (let i = 0; i < 2; i++) {
            // Not revalidating: both send the body
            const res = await request(httpServer)
              .get(url)
              .set("Authorization", auth);
            expect(res.status).toBe(200);
            expect(res.text).toBe(content.toString());
          }
          expect(await served()).toEqual([
            {
              id: `${me}_${usageMonth()}_${appId}_${me}`,
              userId: me,
              ownerId: me,
              month: usageMonth(),
              appId,
              bytes: 2 * content.length,
            },
          ]);
        });

        it("meters nothing for a 304, a HEAD or a missing blob, and gives their bytes back", async () => {
          const config = withWatchdog("enforce");
          // Fills the 5 GB with what the first download sends
          const url = await addFile(config, 5 * gb - content.length);
          httpServer = server(config);

          // All reserved and given back each time, so the next isn't refused
          const first = await request(httpServer)
            .get(url)
            .set("Authorization", auth);
          expect(first.status).toBe(200);
          const etag = first.headers.etag as string;
          expect(etag).toBeTruthy();
          const metered = (await served())[0]!.bytes;

          const notModified = await request(httpServer)
            .get(url)
            .set("Authorization", auth)
            .set("If-None-Match", etag);
          expect(notModified.status).toBe(304);

          const head = await request(httpServer)
            .head(url)
            .set("Authorization", auth);
          expect(head.status).toBe(200);

          await config.blobStore.delete(`${getDbName(me, appId)}/file-1`);
          const missing = await request(httpServer)
            .get(url)
            .set("Authorization", auth);
          expect(missing.status).toBe(404);

          expect((await served())[0]?.bytes).toBe(metered);
          expect(
            config.watchdog.inc(
              rateLimitNames.downloadBytes,
              me,
              appId,
              5 * gb - metered,
            ),
          ).toBeNull();
        });

        it("counts a download against the downloader, with the data owner", async () => {
          const { dbs, appData } = ctx();
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          const appDb = unwrap(await appData.open(getDbName(me, appId))).db;
          unwrap(
            await appDb.insertOne(collectionNames.permissions, {
              collectionName: collectionNames.files,
              granteeType: "user",
              granteeId: other,
              types: ["read"],
              filter: {},
            }),
          );
          httpServer = server(config);
          const res = await request(httpServer)
            .get(`${url}?ownerId=${me}`)
            .set("Authorization", `Bearer access-${other}`);
          expect(res.status).toBe(200);
          expect(await served()).toEqual([]);
          expect(unwrap(await dbs.stores.bytesServed.of(other))).toEqual([
            {
              id: `${other}_${usageMonth()}_${appId}_${me}`,
              userId: other,
              ownerId: me,
              month: usageMonth(),
              appId,
              bytes: content.length,
            },
          ]);
        });

        /** What was given back of the bytes limit */
        function givenBack(config: ServerConfig) {
          const dec = vi.spyOn(config.watchdog, "dec");
          return () =>
            dec.mock.calls
              .filter(([name]) => name === rateLimitNames.downloadBytes)
              .reduce((total, call) => total + call[3], 0);
        }

        it("meters a part by its length, and gives back the rest", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          const back = givenBack(config);
          httpServer = server(config);
          const res = await request(httpServer)
            .get(url)
            .set("Authorization", auth)
            .set("Range", "bytes=1-3");
          expect(res.status).toBe(206);
          expect(res.text).toBe(content.subarray(1, 4).toString());
          expect((await served())[0]?.bytes).toBe(3);
          expect(back()).toBe(content.length - 3);
        });

        it("meters a whole file when If-Range names another version", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          const back = givenBack(config);
          httpServer = server(config);
          const res = await request(httpServer)
            .get(url)
            .set("Authorization", auth)
            .set("Range", "bytes=1-3")
            .set("If-Range", '"old"');
          expect(res.status).toBe(200);
          expect((await served())[0]?.bytes).toBe(content.length);
          expect(back()).toBe(0);
        });

        it("meters nothing for a 416, and gives its bytes back", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          const back = givenBack(config);
          httpServer = server(config);
          const res = await request(httpServer)
            .get(url)
            .set("Authorization", auth)
            .set("Range", `bytes=${content.length}-`);
          expect(res.status).toBe(416);
          expect(await served()).toEqual([]);
          expect(back()).toBe(content.length);
        });

        it("meters what a client that hangs up took, and gives back the rest", async () => {
          const config = withWatchdog("enforce");
          const big = Buffer.alloc(10 * 1024 * 1024, "x");
          const url = await addFile(config, big.length);
          await config.blobStore.put(
            `${getDbName(me, appId)}/file-1`,
            big,
            "text/plain",
          );
          const back = givenBack(config);
          httpServer = server(config).listen(0);
          const { port } = httpServer.address() as { port: number };
          await new Promise<void>((resolve, reject) => {
            http
              .get(
                {
                  port,
                  path: url,
                  headers: { Authorization: auth, Range: "bytes=0-" },
                },
                (res) => {
                  res.once("data", () => {
                    res.destroy();
                    resolve();
                  });
                },
              )
              .on("error", reject);
          });

          await vi.waitFor(() => expect(back()).toBeGreaterThan(0));
          const bytes = (await served())[0]!.bytes;
          expect(bytes).toBeGreaterThan(0);
          expect(bytes).toBeLessThan(big.length);
          expect(bytes + back()).toBe(big.length);
        });

        it("counts a file URL as a download, metered to the downloader", async () => {
          const config = withWatchdog("enforce");
          const url = await addFile(config);
          unwrap(
            await ctx().dbs.stores.appAuths.insert({
              id: "auth-other",
              appId,
              userId: other,
            }),
          );
          const dbName = getDbName(me, appId);
          const appDb = unwrap(await ctx().appData.open(dbName));
          unwrap(
            await appDb.stores.permissions.insert({
              id: "grant-other",
              collectionName: collectionNames.files,
              granteeType: "user",
              granteeId: other,
              types: ["read"],
            } as never),
          );
          const token = signFileToken(
            { user: other, app: appId, owner: me, file: "file-1" },
            3600,
            config.jwtPrivateKey,
          );
          const byUrl = `${url}?ownerId=${me}&token=${token}`;
          httpServer = server(config);

          expect((await request(httpServer).get(byUrl)).status).toBe(200);
          expect((await served(other))[0]).toMatchObject({
            userId: other,
            ownerId: me,
            appId,
            bytes: content.length,
          });

          for (let i = 0; i < 999; i++) {
            config.watchdog.inc(rateLimitNames.download, other, appId);
          }
          expectRefused(
            await request(httpServer).get(byUrl),
            "sdk:files:download (1000 per hour)",
          );
        });
      });
    });
  });
}
