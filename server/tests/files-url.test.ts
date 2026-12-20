import { Writable } from "node:stream";
import type http from "http";
import express from "express";
import jwt from "jsonwebtoken";
import pino from "pino";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { filesGetUrl } from "../api/files.ts";
import { permissionsCreate, permissionsDelete } from "../api/permissions.ts";
import { genAuthToken } from "../controllers/login.ts";
import { collectionNames, getDbName } from "../db/names.ts";
import { ErrorTypes } from "../errors/api.ts";
import { httpLogSerializers, logRedact } from "../logger.ts";
import { server } from "../server.ts";
import type { ServerConfig } from "../types/config.ts";
import { unwrap } from "../types/result.ts";
import {
  fileUrlExpiry,
  MAX_EXPIRES_IN,
  signFileToken,
} from "../utils/file-url.ts";
import { useTestContext, createAppDB } from "./helpers/context.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { hashSecret } from "../utils/secret-hash.ts";

const HOUR = 60 * 60;

describe("file URL expiry", () => {
  const now = 1_800_000_123;

  it("gives at least what was asked for, and little more", () => {
    for (const asked of [1, 60, HOUR, 6 * HOUR]) {
      const left = fileUrlExpiry(asked, now) - now;
      expect(left).toBeGreaterThanOrEqual(asked);
      expect(left).toBeLessThanOrEqual(asked + Math.max(asked / 4, 1));
    }
  });

  it("stays the same over repeat calls", () => {
    const start = Math.ceil(now / 900) * 900;
    const expiry = fileUrlExpiry(HOUR, start + 1);
    expect(fileUrlExpiry(HOUR, start + 899)).toBe(expiry);
    expect(fileUrlExpiry(HOUR, start + 900)).toBe(expiry);
    expect(fileUrlExpiry(HOUR, start + 901)).toBe(expiry + 900);
  });

  it("never passes the maximum", () => {
    for (let t = now; t < now + 2000; t += 37) {
      const left = fileUrlExpiry(MAX_EXPIRES_IN, t) - t;
      expect(left).toBeLessThanOrEqual(MAX_EXPIRES_IN);
      expect(left).toBeGreaterThan(MAX_EXPIRES_IN - 900);
    }
  });
});

describe("request logs", () => {
  it("leave out a file URL's token", async () => {
    const lines: string[] = [];
    const logger = pino(
      { redact: logRedact },
      new Writable({
        write(chunk, _enc, done) {
          lines.push(String(chunk));
          done();
        },
      }),
    );
    const app = express();
    app.use(pinoHttp({ logger, serializers: httpLogSerializers }));
    app.get("/f", (_req, res) => res.send("ok"));

    await request(app).get("/f?ownerId=me&token=eyJ.secret.sig&x=1");

    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("secret");
    const { req } = JSON.parse(lines[0]!) as {
      req: { url: string; query: Record<string, string> };
    };
    expect(req.url).toBe("/f?ownerId=me&token=[REDACTED]&x=1");
    expect(req.query.ownerId).toBe("me");
  });
});

for (const { factory, name } of getDbCases()) {
  describe(`File URLs – ${name}`, () => {
    const ctx = useTestContext({ factory });
    const ownerId = "fc8ebcd5-5751-4bd0-9266-2ae5bfdb0587";
    const otherId = "d41e0efe-3455-4df2-9a57-5075ce843f78";
    const appId = "app1";
    const body = Buffer.from("0123456789");
    const blobs = new Map<string, { data: Buffer; contentType: string }>();
    let httpServer: http.Server;

    const socket = (userId: string) => ({
      id: `sock-${userId}`,
      userId,
      appId,
      changefeeds: {},
      emit: vi.fn(),
      handshake: {
        secure: false,
        headers: { host: "files.test", "x-forwarded-proto": "https" },
      },
    });

    type Answer = {
      data?: string;
      error?: { type: number; message: string };
    };
    function emit(
      handler: typeof filesGetUrl,
      userId: string,
      payload: unknown,
    ): Promise<Answer> {
      const fn = handler(ctx().serverConfig).bind(socket(userId) as never);
      return new Promise((resolve) => {
        void fn(payload, resolve as never);
      });
    }
    const getUrl = async (userId: string, payload: unknown) => {
      const { data, error } = await emit(filesGetUrl, userId, payload);
      if (data == null) throw new Error(JSON.stringify(error));
      return new URL(data);
    };
    const path = (url: URL) => url.pathname + url.search;
    const get = (url: URL) => request(httpServer).get(path(url));

    async function insertFile(id: string, contentType = "text/plain") {
      const dbName = getDbName(ownerId, appId);
      const appDb = unwrap(await ctx().appData.open(dbName)).db;
      unwrap(
        await appDb.insertOne(collectionNames.files, {
          id,
          filename: `${id}.txt`,
          contentType,
          size: body.length,
          path: "",
          createdAt: new Date().toISOString(),
          createdBy: ownerId,
        }),
      );
      blobs.set(`${dbName}/${id}`, { data: body, contentType });
    }

    async function grantRead(): Promise<string> {
      const created = (await new Promise((resolve) => {
        void permissionsCreate(ctx().serverConfig).bind(
          socket(ownerId) as never,
        )(
          {
            permission: {
              collectionName: collectionNames.files,
              granteeType: "user",
              granteeId: otherId,
              types: ["read"],
            },
          },
          resolve as never,
        );
      })) as { id: string };
      return created.id;
    }

    beforeEach(async () => {
      const { db, dbs, serverConfig } = ctx();
      blobs.clear();
      Object.assign(serverConfig as unknown as Record<string, unknown>, {
        frontendDir: "./",
        getDataLocation: async () => undefined,
        blobStore: {
          put: async () => {},
          putIfAbsent: async () => true,
          get: async (key: string) => blobs.get(key) ?? null,
          delete: async () => {},
          exists: async (key: string) => blobs.has(key),
        },
      });
      await createAppDB(dbs, getDbName(ownerId, appId), ownerId);
      for (const id of [ownerId, otherId]) {
        unwrap(
          await db.insertOne(collectionNames.users, {
            id,
            name: "U",
            handle: `h${id.slice(0, 6)}`,
            email: `${id}@test.com`,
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
        unwrap(
          await ctx().stores.appAuths.insert({
            id: `auth-${id}`,
            appId,
            userId: id,
          }),
        );
      }
      await insertFile("f1");
      await insertFile("f2");
      httpServer = server(serverConfig as unknown as ServerConfig).listen(0);
    });

    afterEach(() => {
      httpServer?.close();
    });

    describe("files:getUrl", () => {
      it("answers a URL naming the owner, with a token naming user, app, owner and file", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        expect(url.origin).toBe("https://files.test");
        expect(url.pathname).toBe("/sdk-api/v1/files/f1");
        expect(url.searchParams.get("ownerId")).toBe(ownerId);

        const claims = jwt.decode(
          url.searchParams.get("token")!,
        ) as jwt.JwtPayload;
        expect(claims).toMatchObject({
          user: ownerId,
          app: appId,
          owner: ownerId,
          file: "f1",
        });
        expect(claims.sub).toBeUndefined();
        const left = claims.exp! - Date.now() / 1000;
        expect(left).toBeGreaterThan(HOUR - 5);
        expect(left).toBeLessThanOrEqual(HOUR + 900);
      });

      it("answers the same URL when called again", async () => {
        const t = new Date(1_800_000_060_000);
        vi.useFakeTimers({ now: t, toFake: ["Date"] });
        try {
          const a = await getUrl(ownerId, { fileId: "f1" });
          vi.setSystemTime(new Date(t.getTime() + 60_000));
          const b = await getUrl(ownerId, { fileId: "f1" });
          expect(b.href).toBe(a.href);
        } finally {
          vi.useRealTimers();
        }
      });

      it("answers FileDoesNotExist for a missing file", async () => {
        expect(await emit(filesGetUrl, ownerId, { fileId: "none" })).toEqual({
          error: {
            type: ErrorTypes.FileDoesNotExist,
            message: "File not found",
          },
        });
      });

      it("answers NoPermission without a grant", async () => {
        expect(
          await emit(filesGetUrl, otherId, { fileId: "f1", ownerId }),
        ).toEqual({
          error: {
            type: ErrorTypes.NoPermission,
            message: `No (read) permissions set for this user and this collection (${collectionNames.files})`,
          },
        });
      });

      it("refuses an expiry past the maximum", async () => {
        const { error } = await emit(filesGetUrl, ownerId, {
          fileId: "f1",
          expiresIn: MAX_EXPIRES_IN + 1,
        });
        expect(error?.type).toBe(ErrorTypes.BadRequest);
        expect(error?.message).toContain("expiresIn");
      });
    });

    describe("GET with the token", () => {
      it("serves the file, as an attachment", async () => {
        const res = await get(await getUrl(ownerId, { fileId: "f1" }));
        expect(res.status).toBe(200);
        expect(res.text).toBe(body.toString());
        expect(res.headers).toMatchObject({
          "content-disposition": 'attachment; filename="f1.txt"',
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "cache-control": "private, max-age=60",
          "accept-ranges": "bytes",
        });
      });

      it("keeps HTML an attachment", async () => {
        await insertFile("page", "text/html");
        const res = await get(await getUrl(ownerId, { fileId: "page" }));
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toContain("text/html");
        expect(res.headers["content-disposition"]).toBe(
          'attachment; filename="page.txt"',
        );
      });

      it("refuses it for another file", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const res = await request(httpServer).get(
          `/sdk-api/v1/files/f2${url.search}`,
        );
        expect(res.status).toBe(403);
        expect(res.body.message).toBe("This URL is for another file");
      });

      it("refuses it for another owner", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        url.searchParams.set("ownerId", otherId);
        const res = await get(url);
        expect(res.status).toBe(403);
        expect(res.body.message).toBe("This URL is for another file");
      });

      it("refuses it on PUT and HEAD", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const put = await request(httpServer)
          .put(path(url))
          .attach("file", Buffer.from("changed"), "f1.txt");
        expect(put.status).toBe(401);
        expect(put.body.message).toBe("Invalid or expired OAuth2 token");
        expect(blobs.get(`${getDbName(ownerId, appId)}/f1`)?.data).toBe(body);

        const head = await request(httpServer).head(path(url));
        expect(head.status).toBe(401);
      });

      it("refuses an expired token", async () => {
        const { jwtPrivateKey } = ctx().serverConfig;
        const token = jwt.sign(
          {
            aud: "bazaar-file",
            user: ownerId,
            app: appId,
            owner: ownerId,
            file: "f1",
            exp: Math.floor(Date.now() / 1000) - 1,
          },
          jwtPrivateKey,
          { algorithm: "RS256", noTimestamp: true },
        );
        const res = await request(httpServer).get(
          `/sdk-api/v1/files/f1?ownerId=${ownerId}&token=${token}`,
        );
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("Invalid or expired file URL");
      });

      it("refuses a token signed with another key", async () => {
        const { generateKeyPairSync } = await import("node:crypto");
        const { privateKey } = generateKeyPairSync("rsa", {
          modulusLength: 2048,
          privateKeyEncoding: { type: "pkcs8", format: "pem" },
          publicKeyEncoding: { type: "spki", format: "pem" },
        });
        const token = signFileToken(
          { user: ownerId, app: appId, owner: ownerId, file: "f1" },
          HOUR,
          privateKey,
        );
        const res = await request(httpServer).get(
          `/sdk-api/v1/files/f1?ownerId=${ownerId}&token=${token}`,
        );
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("Invalid or expired file URL");
      });

      it("refuses a token for another audience", async () => {
        const token = jwt.sign(
          {
            aud: "something-else",
            user: ownerId,
            app: appId,
            owner: ownerId,
            file: "f1",
          },
          ctx().serverConfig.jwtPrivateKey,
          { algorithm: "RS256", expiresIn: 60 },
        );
        const res = await request(httpServer).get(
          `/sdk-api/v1/files/f1?ownerId=${ownerId}&token=${token}`,
        );
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("Invalid or expired file URL");
      });

      it("takes no login token as one", async () => {
        const login = genAuthToken(ownerId, ctx().serverConfig.jwtPrivateKey);
        const res = await request(httpServer).get(
          `/sdk-api/v1/files/f1?ownerId=${ownerId}&token=${login}`,
        );
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("Invalid or expired file URL");
      });

      it("is no login itself", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const token = url.searchParams.get("token")!;

        const dashboard = await request(httpServer)
          .get("/api/v1/users/")
          .set("Authorization", `Bearer ${token}`);
        expect(dashboard.status).toBe(401);
        expect(dashboard.body.message).toBe("Not a login token");

        const sdk = await request(httpServer)
          .get(`/sdk-api/v1/files/f1?ownerId=${ownerId}`)
          .set("Authorization", `Bearer ${token}`);
        expect(sdk.status).toBe(401);
        expect(sdk.body.message).toBe("Invalid or expired OAuth2 token");
      });

      it("stops working on the same URL when the grant is removed", async () => {
        const permissionId = await grantRead();
        const url = await getUrl(otherId, { fileId: "f1", ownerId });
        expect((await get(url)).status).toBe(200);

        const removed = await new Promise((resolve) => {
          void permissionsDelete(ctx().serverConfig).bind(
            socket(ownerId) as never,
          )({ permissionId }, resolve as never);
        });
        expect(removed).not.toHaveProperty("error");

        const res = await get(url);
        expect(res.status).toBe(403);
        expect(res.body.message).toBe(
          `No (read) permissions set for this user and this collection (${collectionNames.files})`,
        );
      });

      it("stops working when the user removes the app", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        expect((await get(url)).status).toBe(200);

        unwrap(
          await ctx().stores.appAuths.delete({
            id: `auth-${ownerId}`,
            userId: ownerId,
          }),
        );

        const res = await get(url);
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("The app no longer has access");
      });
    });

    describe("Range", () => {
      const ranged = async (header: string) =>
        get(await getUrl(ownerId, { fileId: "f1" })).set("Range", header);

      it("answers a part", async () => {
        const res = await ranged("bytes=2-5");
        expect(res.status).toBe(206);
        expect(res.text).toBe("2345");
        expect(res.headers["content-range"]).toBe("bytes 2-5/10");
        expect(res.headers["content-length"]).toBe("4");
        expect(res.headers["content-disposition"]).toContain("attachment");
      });

      it("answers open and suffix ranges", async () => {
        expect((await ranged("bytes=7-")).text).toBe("789");
        const suffix = await ranged("bytes=-2");
        expect(suffix.text).toBe("89");
        expect(suffix.headers["content-range"]).toBe("bytes 8-9/10");
      });

      it("answers 416 past the end", async () => {
        const res = await ranged("bytes=10-20");
        expect(res.status).toBe(416);
        expect(res.headers["content-range"]).toBe("bytes */10");
      });

      it("answers the whole file for several parts or a malformed header", async () => {
        expect((await ranged("bytes=0-1,5-6")).status).toBe(200);
        expect((await ranged("nonsense")).status).toBe(200);
      });

      it("has one ETag for the file and its parts", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const whole = await get(url);
        const part = await get(url).set("Range", "bytes=0-1");
        expect(whole.headers.etag).toMatch(/^"/);
        expect(part.headers.etag).toBe(whole.headers.etag);
      });

      it("answers a part only of the version If-Range names", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const { etag } = (await get(url)).headers as { etag: string };
        const same = await get(url)
          .set("Range", "bytes=0-1")
          .set("If-Range", etag);
        expect(same.status).toBe(206);
        const other = await get(url)
          .set("Range", "bytes=0-1")
          .set("If-Range", '"old"');
        expect(other.status).toBe(200);
        expect(other.text).toBe(body.toString());
      });

      it("revalidates: 304 while the file is the same, after the permission check", async () => {
        const permissionId = await grantRead();
        const url = await getUrl(otherId, { fileId: "f1", ownerId });
        const { etag } = (await get(url)).headers as { etag: string };
        expect((await get(url).set("If-None-Match", etag)).status).toBe(304);

        await new Promise((resolve) => {
          void permissionsDelete(ctx().serverConfig).bind(
            socket(ownerId) as never,
          )({ permissionId }, resolve as never);
        });
        expect((await get(url).set("If-None-Match", etag)).status).toBe(403);
      });
    });

    describe("GET with the header", () => {
      it("still works, and isn't reused without asking", async () => {
        unwrap(
          await ctx().stores.sessions.insert({
            id: "s1",
            appId,
            userId: ownerId,
            accessTokenHash: hashSecret("header-token"),
            accessTokenExpiresAt: new Date(Date.now() + HOUR * 1000),
            scope: ["openid"],
          }),
        );
        const res = await request(httpServer)
          .get("/sdk-api/v1/files/f1")
          .set("Authorization", "Bearer header-token");
        expect(res.status).toBe(200);
        expect(res.text).toBe(body.toString());
        expect(res.headers["cache-control"]).toBe("private, no-cache");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(res.headers["content-disposition"]).toContain("attachment");
      });

      it("wins over a token", async () => {
        const url = await getUrl(ownerId, { fileId: "f1" });
        const res = await get(url).set("Authorization", "Bearer wrong");
        expect(res.status).toBe(401);
        expect(res.body.message).toBe("Invalid or expired OAuth2 token");
      });
    });
  });
}
