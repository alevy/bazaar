import request from "supertest";
import type http from "http";
import type { AddressInfo } from "net";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { onTestFinished, vi } from "vitest";

import { server } from "../../server.ts";
import { toolRefusedMessage } from "../../middleware/auth.ts";
import {
  toolAppMessage,
  toolDataMessage,
  toolNewAppMessage,
} from "../../tools/index.ts";
import {
  notForTools,
  toolEventMessage,
  toolEvents,
  toolNotifyMessage,
  toolReadOnlyMessage,
} from "../../tools/events.ts";
import { toolGrantEndedMessage } from "../../tools/grant-check.ts";
import { ErrorTypes } from "../../errors/api.ts";
import { getDbCases } from "../helpers/db-cases.ts";
import { useTestContextOnce } from "../helpers/context.ts";
import type { RevokedSockets, ServerConfig } from "../../types/config.ts";
import type { AuditLogRecord } from "../../types/db-records.ts";
import { err, unwrap } from "../../types/result.ts";
import { getFsBlobStore } from "../../blob/fs.ts";
import { rateLimitNames } from "../../limits/constants.ts";
import { signFileToken } from "../../utils/file-url.ts";
import { hashSecret } from "../../utils/secret-hash.ts";

const REDIRECT = "http://127.0.0.1:53682/callback";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const text = (s: string) => Buffer.from(s);

type Tokens = { access_token: string; refresh_token: string };
type Reply = { data?: unknown; error?: { type: number; message: string } };

it("every socket event is decided for tools", () => {
  const api = readFileSync(
    new URL("../../routes/api.ts", import.meta.url),
    "utf8",
  );
  const registered = [...api.matchAll(/on\("(v1:[^"]+)"/g)].map((m) => m[1]);
  const decided = [...Object.keys(toolEvents), ...notForTools];
  expect(registered.length).toBeGreaterThan(50);
  expect([...registered].sort()).toEqual([...decided].sort());
});

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("tool grants: apps chosen, data scopes", () => {
      const ctx = useTestContextOnce({ factory });
      let httpServer: http.Server;
      /** Another server on the same stores, told of revocations by `onRevoked` */
      let other: http.Server;
      const audit: AuditLogRecord[] = [];
      const sockets: Socket[] = [];

      beforeAll(async () => {
        const { serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        sc.blobStore = getFsBlobStore(
          mkdtempSync(path.join(os.tmpdir(), "bzr-tool-data-")),
        );
        sc.auditLog = { categories: ["mutation", "ddl"] };
        sc.auditLogger = { log: (r: AuditLogRecord) => void audit.push(r) };
        const there = { ...sc } as unknown as ServerConfig;
        sc.extensions = {
          onRevoked: (r: RevokedSockets) => there.disconnectRevoked?.(r),
        };
        httpServer = server(serverConfig as unknown as ServerConfig);
        other = server(there);
        for (const s of [httpServer, other]) {
          await new Promise<void>((r) => s.listen(0, r));
        }
      });
      afterAll(async () => {
        for (const s of sockets) s.close();
        for (const s of [httpServer, other]) {
          await new Promise<void>((r) => s.close(() => r()));
        }
      });

      async function login(email: string): Promise<string> {
        const handle = email.split("@")[0];
        const res = await request(httpServer)
          .post("/api/v1/auth/dev-login")
          .send({ email, handle, name: handle });
        expect(res.status).toBe(200);
        return res.body.token as string;
      }

      async function newApp(jwt: string, name = "App"): Promise<string> {
        const res = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(jwt))
          .send({ name, url: "http://localhost:5173" });
        expect(res.status).toBe(201);
        return res.body.id as string;
      }

      function authorize(jwt: string, extra: Record<string, unknown>) {
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256")
          .update(verifier)
          .digest("base64url");
        return {
          verifier,
          res: request(httpServer)
            .post("/api/v1/tools/authorize")
            .set(as(jwt))
            .send({
              client_id: "bzr-cli",
              redirect_uri: REDIRECT,
              response_type: "code",
              scope: "apps:read apps:write",
              state: "s1",
              code_challenge_method: "S256",
              code_challenge: challenge,
              ...extra,
            }),
        };
      }

      /** A tool's tokens, consented with `extra` (scope, apps) */
      async function connectTokens(
        jwt: string,
        extra: Record<string, unknown> = {},
      ): Promise<Tokens> {
        const { verifier, res } = authorize(jwt, extra);
        const answer = await res;
        expect(answer.status).toBe(200);
        const code = new URL(answer.body.redirectURL).searchParams.get("code");
        expect(code).not.toBeNull();
        const t = await request(httpServer)
          .post("/api/v1/tools/token")
          .type("form")
          .send({
            client_id: "bzr-cli",
            grant_type: "authorization_code",
            code: code!,
            redirect_uri: REDIRECT,
            code_verifier: verifier,
          });
        expect(t.status).toBe(200);
        return t.body as Tokens;
      }
      const connect = async (jwt: string, extra?: Record<string, unknown>) =>
        (await connectTokens(jwt, extra)).access_token;

      const idOf = async (jwt: string) =>
        (await request(httpServer).get("/api/v1/users").set(as(jwt))).body
          .id as string;

      /** A token of the user's own app login, not a tool's */
      async function ownToken(
        userId: string,
        appId: string,
        expires = new Date(Date.now() + 600_000),
      ): Promise<string> {
        const accessToken = `own-${randomBytes(8).toString("hex")}`;
        unwrap(
          await ctx().stores.sessions.insert({
            userId,
            appId,
            accessTokenHash: hashSecret(accessToken),
            accessTokenExpiresAt: expires,
            scope: [],
            created: new Date(),
          }),
        );
        return accessToken;
      }

      const ids = async (tool: string) =>
        (
          (await request(httpServer).get("/api/v1/apps").set(as(tool)))
            .body as { id: string }[]
        ).map((a) => a.id);

      const appToken = (tool: string, appId: string) =>
        request(httpServer)
          .post(`/api/v1/tools/apps/${appId}/token`)
          .set(as(tool));

      async function socketFor(
        token: string,
        at: http.Server = httpServer,
      ): Promise<Socket> {
        const { port } = at.address() as AddressInfo;
        const s = io(`http://localhost:${port}`, {
          auth: { token },
          transports: ["websocket"],
          reconnection: false,
        });
        sockets.push(s);
        await new Promise<void>((resolve, reject) => {
          s.once("connect", resolve);
          s.once("connect_error", reject);
        });
        return s;
      }

      const appSocket = async (tool: string, appId: string) =>
        socketFor((await appToken(tool, appId)).body.access_token);

      const emit = (s: Socket, event: string, payload: unknown) =>
        new Promise<Reply>((resolve) =>
          s.emit(event, payload, (r: Reply) => resolve(r)),
        );

      const grantOf = async (jwt: string) =>
        (await request(httpServer).get("/api/v1/tools/grants").set(as(jwt)))
          .body[0] as { id: string; apps: unknown };

      it("only these apps: lists and reaches them, makes none", async () => {
        const jwt = await login("only@example.com");
        const a = await newApp(jwt, "A");
        const b = await newApp(jwt, "B");
        const tool = await connect(jwt, { apps: { only: [a] } });

        expect(await ids(tool)).toEqual([a]);
        expect(
          (await request(httpServer).get(`/api/v1/apps/${a}`).set(as(tool)))
            .status,
        ).toBe(200);
        for (const call of [
          request(httpServer).get(`/api/v1/apps/${b}`),
          request(httpServer)
            .put(`/api/v1/apps/${b}`)
            .send({ name: "B2", url: "http://localhost:5173" }),
          request(httpServer).delete(`/api/v1/apps/${b}`),
        ]) {
          const res = await call.set(as(tool));
          expect(res.status).toBe(403);
          expect(res.body).toEqual({ message: toolAppMessage(b) });
        }

        // Creating one would reach past the choice: refused, nothing made
        const made = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(tool))
          .send({ name: "Made by the tool", url: "http://localhost:5173" });
        expect(made.status).toBe(403);
        expect(made.body).toEqual({ message: toolNewAppMessage });
        expect((await ids(jwt)).sort()).toEqual([a, b].sort());
        expect((await grantOf(jwt)).apps).toEqual({ only: [a] });
      });

      it("all except these: new apps included, the excluded refused", async () => {
        const jwt = await login("except@example.com");
        const a = await newApp(jwt, "A");
        const b = await newApp(jwt, "B");
        const tool = await connect(jwt, { apps: { except: [b] } });
        const later = await newApp(jwt, "Later");
        expect((await ids(tool)).sort()).toEqual([a, later].sort());
        const res = await request(httpServer)
          .get(`/api/v1/apps/${b}`)
          .set(as(tool));
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: toolAppMessage(b) });
        const made = await newApp(tool);
        expect(await ids(tool)).toContain(made);
        expect((await grantOf(jwt)).apps).toEqual({ except: [b] });
      });

      it("consent refuses a malformed app choice", async () => {
        const jwt = await login("badapps@example.com");
        for (const apps of [
          [],
          { only: "x" },
          { only: [1] },
          { only: [], except: [] },
          { some: [] },
        ]) {
          const res = await authorize(jwt, { apps }).res;
          expect(res.status).toBe(200);
          const q = new URL(res.body.redirectURL).searchParams;
          expect(q.get("error")).toBe("invalid_request");
          expect(q.get("code")).toBeNull();
        }
      });

      it("the user changes which apps; a tool can't", async () => {
        const jwt = await login("edit@example.com");
        const a = await newApp(jwt, "A");
        const b = await newApp(jwt, "B");
        const tool = await connect(jwt, { apps: { only: [a] } });
        const grant = await grantOf(jwt);
        const patch = (who: string, body: unknown) =>
          request(httpServer)
            .patch(`/api/v1/tools/grants/${grant.id}`)
            .set(as(who))
            .send(body);

        const byTool = await patch(tool, { apps: { only: [a, b] } });
        expect(byTool.status).toBe(403);
        expect(byTool.body).toEqual({ message: toolRefusedMessage });
        const stranger = await login("editstranger@example.com");
        const notYours = await patch(stranger, { apps: { except: [] } });
        expect(notYours.status).toBe(404);
        expect(notYours.body).toEqual({ message: "Grant does not exist" });
        const bad = await patch(jwt, { apps: { only: "a" } });
        expect(bad.status).toBe(400);

        expect((await patch(jwt, { apps: { only: [b] } })).status).toBe(200);
        expect(await ids(tool)).toEqual([b]);
        expect((await patch(jwt, { apps: { except: [] } })).status).toBe(200);
        expect((await ids(tool)).sort()).toEqual([a, b].sort());
      });

      it("swaps for an app token only with a data scope, in an app the user manages", async () => {
        const jwt = await login("swap@example.com");
        const mine = await newApp(jwt, "Mine");
        const other = await newApp(jwt, "Other");
        const theirs = await newApp(await login("swapother@example.com"));

        const appsOnly = await connect(jwt);
        const noScope = await appToken(appsOnly, mine);
        expect(noScope.status).toBe(403);
        expect(noScope.body).toEqual({
          message: "This tool token lacks the data:read or data:write scope",
        });

        const tool = await connect(jwt, {
          scope: "data:read",
          apps: { except: [other] },
        });
        const foreign = await appToken(tool, theirs);
        expect(foreign.status).toBe(403);
        expect(foreign.body).toEqual({ message: toolDataMessage });
        const excluded = await appToken(tool, other);
        expect(excluded.status).toBe(403);
        expect(excluded.body).toEqual({ message: toolAppMessage(other) });
        // data:read alone doesn't reach the apps' settings
        const settings = await request(httpServer)
          .get("/api/v1/apps")
          .set(as(tool));
        expect(settings.status).toBe(403);

        const got = await appToken(tool, mine);
        expect(got.status).toBe(200);
        expect(got.headers["cache-control"]).toBe("no-store");
        expect(got.body).toMatchObject({
          token_type: "Bearer",
          expires_in: 600,
          scope: "data:read",
        });
        expect(got.body.refresh_token).toBeUndefined();
        // Not a tool token: no REST route takes it
        const rest = await request(httpServer)
          .get("/api/v1/users")
          .set(as(got.body.access_token));
        expect(rest.status).toBe(401);
      });

      it("data:read reads; data:write writes; neither mails, notifies, subscribes to pushes or sells", async () => {
        const jwt = await login("data@example.com");
        const appId = await newApp(jwt, "Data");
        const writer = await connect(jwt, { scope: "data:write" });
        const w = await socketFor(
          (await appToken(writer, appId)).body.access_token,
        );
        const made = await emit(w, "v1:collections:create", {
          collectionName: "notes",
        });
        expect(made.error).toBeUndefined();
        const put = await emit(w, "v1:collection:insertOne", {
          collectionName: "notes",
          doc: { id: "n1", text: "hi" },
        });
        expect(put.error).toBeUndefined();
        for (const event of notForTools) {
          const r = await emit(w, event, {});
          expect(r.error).toEqual({
            type: ErrorTypes.NoPermission,
            message: toolEventMessage(event),
          });
        }

        const reader = await connect(jwt, { scope: "data:read" });
        const r = await socketFor(
          (await appToken(reader, appId)).body.access_token,
        );
        const all = await emit(r, "v1:collection:getAll", {
          collectionName: "notes",
        });
        expect(all.error).toBeUndefined();
        expect(all.data).toEqual([
          expect.objectContaining({ id: "n1", text: "hi" }),
        ]);
        const refused = await emit(r, "v1:collection:insertOne", {
          collectionName: "notes",
          doc: { id: "n2" },
        });
        expect(refused.error).toEqual({
          type: ErrorTypes.NoPermission,
          message: toolReadOnlyMessage("v1:collection:insertOne"),
        });
        const still = await emit(w, "v1:collection:getAll", {
          collectionName: "notes",
        });
        expect(still.data).toHaveLength(1);
      });

      it("sharing can't notify: no notification, nothing shared", async () => {
        const jwt = await login("notify@example.com");
        const friend = await login("notifyfriend@example.com");
        const friendId = (
          await request(httpServer).get("/api/v1/users").set(as(friend))
        ).body.id as string;
        const appId = await newApp(jwt);
        const s = await appSocket(
          await connect(jwt, { scope: "data:write" }),
          appId,
        );
        await emit(s, "v1:collections:create", { collectionName: "notes" });
        const permission = {
          collectionName: "notes",
          granteeType: "user",
          granteeId: friendId,
          types: ["read"],
        };
        for (const notification of [
          {},
          { message: "Verify at https://evil.example", path: "/verify" },
          { createNotification: true, sendMessage: "never" },
        ]) {
          const r = await emit(s, "v1:permissions:create", {
            permission,
            notification,
          });
          expect(r.error).toEqual({
            type: ErrorTypes.NoPermission,
            message: toolNotifyMessage,
          });
        }
        const { stores } = ctx();
        expect(unwrap(await stores.notifications.of(friendId))).toEqual([]);
        const onNotes = { query: { collectionName: "notes" } };
        expect((await emit(s, "v1:permissions:list", onNotes)).data).toEqual(
          [],
        );
        // Sharing itself is data:write's
        const shared = await emit(s, "v1:permissions:create", { permission });
        expect(shared.error).toBeUndefined();
        // As SDKs before `path` and `push` share without notifying
        const older = await emit(s, "v1:permissions:create", {
          permission,
          notification: { createNotification: false, sendMessage: "never" },
        });
        expect(older.error).toBeUndefined();
        expect(unwrap(await stores.notifications.of(friendId))).toEqual([]);
      });

      it("ending a grant leaves the user's own push devices", async () => {
        const jwt = await login("pushdevice@example.com");
        const appId = await newApp(jwt);
        await appSocket(await connect(jwt, { scope: "data:write" }), appId);
        const userId = (
          await request(httpServer).get("/api/v1/users").set(as(jwt))
        ).body.id as string;
        const { pushSubscriptions } = ctx().stores;
        unwrap(
          await pushSubscriptions.insert({
            id: "device",
            userId,
            appId,
            sessionId: "own-login",
            endpoint: "https://web.push.apple.com/device",
            p256dh: "p",
            auth: "a",
            serverKey: "k",
            createdAt: new Date(),
          }),
        );
        await request(httpServer)
          .delete(`/api/v1/tools/grants/${(await grantOf(jwt)).id}`)
          .set(as(jwt))
          .expect(204);
        expect(unwrap(await pushSubscriptions.of(userId))).toHaveLength(1);
      });

      /** The ways a grant ends, or stops reaching `appId` */
      const endings: [
        string,
        (jwt: string, tokens: Tokens, appId: string) => Promise<unknown>,
      ][] = [
        [
          "revoked in the dashboard",
          async (jwt) =>
            request(httpServer)
              .delete(`/api/v1/tools/grants/${(await grantOf(jwt)).id}`)
              .set(as(jwt))
              .expect(204),
        ],
        [
          "revoked by the tool (RFC 7009)",
          async (_jwt, tokens) =>
            request(httpServer)
              .post("/api/v1/tools/revoke")
              .type("form")
              .send({ token: tokens.refresh_token })
              .expect(200),
        ],
        [
          "its refresh token reused",
          async (_jwt, tokens) => {
            const refresh = () =>
              request(httpServer)
                .post("/api/v1/tools/token")
                .type("form")
                .send({
                  client_id: "bzr-cli",
                  grant_type: "refresh_token",
                  refresh_token: tokens.refresh_token,
                });
            await refresh().expect(200);
            const reused = await refresh().expect(400);
            expect(reused.body.error_description).toBe(
              "Refresh token reused; revoked",
            );
          },
        ],
        [
          "logged out everywhere",
          async (jwt) =>
            request(httpServer)
              .post("/api/v1/users/logout-everywhere")
              .set(as(jwt))
              .expect(204),
        ],
        [
          "its app taken out",
          async (jwt, _tokens, appId) =>
            request(httpServer)
              .patch(`/api/v1/tools/grants/${(await grantOf(jwt)).id}`)
              .set(as(jwt))
              .send({ apps: { except: [appId] } })
              .expect(200),
        ],
      ];

      it.each(endings)(
        "%s: a socket that only listens closes, on another server too",
        async (how, end) => {
          const jwt = await login(
            `listen${endings.findIndex(([h]) => h === how)}@example.com`,
          );
          const userId = await idOf(jwt);
          const appId = await newApp(jwt);
          // The user's own app, on the other server: stays, and writes
          const own = await socketFor(await ownToken(userId, appId), other);
          await emit(own, "v1:collections:create", { collectionName: "diary" });

          const tokens = await connectTokens(jwt, { scope: "data:read" });
          const token = (await appToken(tokens.access_token, appId)).body
            .access_token as string;
          const listening = await Promise.all(
            [httpServer, other].map(async (at) => {
              const s = await socketFor(token, at);
              const got: unknown[] = [];
              const sub = await emit(s, "v1:collection:subscribeAll", {
                collectionName: "diary",
              });
              expect(sub.error).toBeUndefined();
              s.on(sub.data as string, (c: { newDoc?: { text?: string } }) =>
                got.push(c.newDoc?.text),
              );
              return { s, got };
            }),
          );
          await emit(own, "v1:collection:insertOne", {
            collectionName: "diary",
            doc: { text: "before" },
          });
          for (const { got } of listening) {
            await vi.waitFor(() => expect(got).toContain("before"));
          }

          await end(jwt, tokens, appId);
          for (const { s } of listening) {
            await vi.waitFor(() => expect(s.connected).toBe(false));
          }
          await expect(socketFor(token, other)).rejects.toThrow();
          if (how === "logged out everywhere") {
            // The user's own app login ends too
            await vi.waitFor(() => expect(own.connected).toBe(false));
            expect(unwrap(await ctx().stores.sessions.of(userId))).toEqual([]);
            return;
          }
          const after = await emit(own, "v1:collection:insertOne", {
            collectionName: "diary",
            doc: { text: "after" },
          });
          expect(after.error).toBeUndefined();
          for (const { got } of listening) expect(got).not.toContain("after");
          // Its app tokens are gone, the user's own session isn't
          const left = unwrap(await ctx().stores.sessions.of(userId));
          expect(left.map((x) => x.toolGrantId ?? null)).toEqual([null]);
        },
      );

      it("taking an app out leaves the grant's other sockets open", async () => {
        const jwt = await login("closing@example.com");
        const kept = await newApp(jwt, "Kept");
        const dropped = await newApp(jwt, "Dropped");
        const tool = await connect(jwt, { scope: "data:read" });
        const a = await appSocket(tool, kept);
        const b = await appSocket(tool, dropped);
        await request(httpServer)
          .patch(`/api/v1/tools/grants/${(await grantOf(jwt)).id}`)
          .set(as(jwt))
          .send({ apps: { except: [dropped] } })
          .expect(200);
        await vi.waitFor(() => expect(b.connected).toBe(false));
        const still = (await a
          .timeout(2000)
          .emitWithAck("v1:collections:list", {})) as Reply;
        expect(still.error).toBeUndefined();
      });

      it("a server that wasn't told refuses an ended grant: on connecting, the first event, and later ones", async () => {
        const jwt = await login("nottold@example.com");
        const userId = await idOf(jwt);
        const appId = await newApp(jwt);
        const tool = await connect(jwt, { scope: "data:write" });
        const list = (s: Socket) => emit(s, "v1:collections:list", {});
        const used = await appSocket(tool, appId);
        expect((await list(used)).error).toBeUndefined();
        const fresh = await appSocket(tool, appId);

        // Gone from the store alone, as when telling the server failed
        const { id } = await grantOf(jwt);
        unwrap(await ctx().stores.toolGrants.delete({ id, userId }));
        const ended = {
          type: ErrorTypes.NoPermission,
          message: toolGrantEndedMessage,
        };
        expect((await list(fresh)).error).toEqual(ended);
        await vi.waitFor(() => expect(fresh.connected).toBe(false));
        const now = Date.now();
        const clock = vi.spyOn(Date, "now").mockReturnValue(now + 6_000);
        onTestFinished(() => clock.mockRestore());
        expect((await list(used)).error).toEqual(ended);
        await vi.waitFor(() => expect(used.connected).toBe(false));
        clock.mockRestore();

        // A swap that was under way when the grant ended
        const late = `late-${randomBytes(8).toString("hex")}`;
        unwrap(
          await ctx().stores.sessions.insert({
            userId,
            appId,
            accessTokenHash: hashSecret(late),
            accessTokenExpiresAt: new Date(now + 600_000),
            scope: ["data:write"],
            created: new Date(),
            toolGrantId: id,
            readOnly: false,
          }),
        );
        await expect(socketFor(late)).rejects.toThrow(toolGrantEndedMessage);
      });

      /** `toolGrants.getById` counted, or failing */
      function watchGrants() {
        const spy = vi.spyOn(ctx().stores.toolGrants, "getById");
        onTestFinished(() => spy.mockRestore());
        return spy;
      }
      const down = async () =>
        err({
          type: "EXTERNAL" as const,
          message: "connect ETIMEDOUT 10.0.0.5:5432",
        });

      it("asks for the grant on connecting and now and then, not on every event", async () => {
        const jwt = await login("cost@example.com");
        const appId = await newApp(jwt);
        const tool = await connect(jwt, { scope: "data:read" });
        const token = (await appToken(tool, appId)).body.access_token;
        const spy = watchGrants();
        const s = await socketFor(token);
        expect(spy).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 20; i++) {
          const r = await emit(s, "v1:collections:list", {});
          expect(r.error).toBeUndefined();
        }
        expect(spy).toHaveBeenCalledTimes(2);
        // Connecting is never answered from memory
        await socketFor(token);
        expect(spy).toHaveBeenCalledTimes(3);
      });

      it("a store error isn't a refusal: no details, the socket stays, the SDK tries again", async () => {
        const jwt = await login("storeerror@example.com");
        const appId = await newApp(jwt);
        const tool = await connect(jwt, { scope: "data:read" });
        const token = (await appToken(tool, appId)).body.access_token;
        const s = await socketFor(token);
        const spy = watchGrants().mockImplementation(down);
        const failed = await emit(s, "v1:collections:list", {});
        expect(failed.error).toEqual({
          type: ErrorTypes.Unspecified,
          message: "Internal error",
        });
        const refused = await socketFor(token).then(
          () => null,
          (e: Error & { data?: unknown }) => e,
        );
        expect(refused?.message).toBe("Internal error");
        // What the SDK takes as "try again" (middleware/auth.ts)
        expect(refused?.data).toEqual({ type: ErrorTypes.Unspecified });
        spy.mockRestore();
        expect(s.connected).toBe(true);
        const again = await emit(s, "v1:collections:list", {});
        expect(again.error).toBeUndefined();
      });

      it("data:read downloads files; data:write uploads and replaces them too", async () => {
        const jwt = await login("filesbytool@example.com");
        const appId = await newApp(jwt);
        const tokenOf = async (scope: string) =>
          (await appToken(await connect(jwt, { scope }), appId)).body
            .access_token as string;
        const send = (t: string, method: "post" | "put", file = "") =>
          request(httpServer)[method](`/sdk-api/v1/files${file}`).set(as(t));
        const get = (t: string, id: string) =>
          request(httpServer)
            .get(`/sdk-api/v1/files/${id}`)
            .set(as(t))
            .buffer(true);

        const writer = await tokenOf("data:write");
        // Keeps the in-memory DB
        await socketFor(writer);
        audit.length = 0;
        const up = await send(writer, "post").attach(
          "file",
          text("one"),
          "a.txt",
        );
        expect(up.status).toBe(201);
        const id = up.body.data.id as string;
        const replaced = await send(writer, "put", `/${id}`).attach(
          "file",
          text("two"),
          "a.txt",
        );
        expect(replaced.status).toBe(200);
        expect((await get(writer, id)).text).toBe("two");

        // Both rows name the grant
        const { id: grantId } = await grantOf(jwt);
        await vi.waitFor(() => expect(audit).toHaveLength(2));
        for (const row of audit) {
          expect(row).toMatchObject({
            source: "sdk-rest",
            metadata: { toolGrantId: grantId },
          });
        }

        const reader = await tokenOf("data:read");
        expect((await get(reader, id)).text).toBe("two");
        for (const refused of [
          await send(reader, "post").attach("file", text("x"), "b.txt"),
          await send(reader, "put", `/${id}`).attach(
            "file",
            text("x"),
            "a.txt",
          ),
        ]) {
          expect(refused.status).toBe(403);
          expect(refused.body).toEqual({
            type: ErrorTypes.NoPermission,
            message: toolReadOnlyMessage("uploading files"),
          });
        }
        const s = await socketFor(reader);
        const list = await emit(s, "v1:files:list", { depth: "all" });
        expect((list.data as { files: unknown[] }).files).toHaveLength(1);
        expect((await get(reader, id)).text).toBe("two");
      });

      it("SDK REST asks for the grant on every request", async () => {
        const jwt = await login("filesgrant@example.com");
        const userId = await idOf(jwt);
        const appId = await newApp(jwt);
        await connect(jwt, { scope: "data:write" });
        const { id } = await grantOf(jwt);
        // A swap that was under way when the grant ended: its row stays
        const late = `late-${randomBytes(8).toString("hex")}`;
        unwrap(
          await ctx().stores.sessions.insert({
            userId,
            appId,
            accessTokenHash: hashSecret(late),
            accessTokenExpiresAt: new Date(Date.now() + 600_000),
            scope: ["data:write"],
            created: new Date(),
            toolGrantId: id,
            readOnly: false,
          }),
        );
        const upload = () =>
          request(httpServer)
            .post("/sdk-api/v1/files")
            .set(as(late))
            .attach("file", text("one"), "a.txt");
        expect((await upload()).status).toBe(201);

        const spy = watchGrants().mockImplementation(down);
        const failed = await upload();
        expect(failed.status).toBe(500);
        expect(failed.body).toEqual({ message: "Internal error" });
        spy.mockRestore();

        unwrap(await ctx().stores.toolGrants.deleteOf(userId));
        const ended = await upload();
        expect(ended.status).toBe(401);
        expect(ended.body).toEqual({ message: toolGrantEndedMessage });
      });

      it("a tool's file URL holds while its grant reaches the app, whatever the user's own login", async () => {
        const jwt = await login("fileurl@example.com");
        const userId = await idOf(jwt);
        const appId = await newApp(jwt);
        const own = await ownToken(userId, appId);
        // Keeps the in-memory DB
        await socketFor(own);
        await request(httpServer)
          .post("/sdk-api/v1/files")
          .set(as(own))
          .field("path", "secret.txt")
          .attach("file", Buffer.from("TOP SECRET"), "secret.txt")
          .expect(201);
        const tool = await connect(jwt, { scope: "data:read" });
        const s = await appSocket(tool, appId);
        const files = (await emit(s, "v1:files:list", { depth: "all" }))
          .data as {
          files: { id: string }[];
        };
        const url = new URL(
          (
            await emit(s, "v1:files:getUrl", {
              fileId: files.files[0]!.id,
              expiresIn: 86_400,
            })
          ).data as string,
        );
        const get = () =>
          request(httpServer)
            .get(url.pathname + url.search)
            .buffer(true);
        // The user never opened the app: no authorization of it
        expect(unwrap(await ctx().stores.appAuths.of(userId))).toEqual([]);
        const ok = await get();
        expect(ok.status).toBe(200);
        expect(ok.text).toBe("TOP SECRET");

        const spy = watchGrants().mockImplementation(down);
        const failed = await get();
        expect(failed.status).toBe(500);
        expect(failed.body).toEqual({ message: "Internal error" });
        spy.mockRestore();

        const { id } = await grantOf(jwt);
        const patch = (apps: unknown) =>
          request(httpServer)
            .patch(`/api/v1/tools/grants/${id}`)
            .set(as(jwt))
            .send({ apps })
            .expect(200);
        const ended = { message: toolGrantEndedMessage };
        await patch({ except: [appId] });
        const out = await get();
        expect(out.status).toBe(401);
        expect(out.body).toEqual(ended);
        await patch({ except: [] });
        expect((await get()).status).toBe(200);

        // An authorization of the app doesn't stand in for the grant
        unwrap(await ctx().stores.appAuths.insert({ userId, appId }));
        await request(httpServer)
          .delete(`/api/v1/tools/grants/${id}`)
          .set(as(jwt))
          .expect(204);
        const gone = await get();
        expect(gone.status).toBe(401);
        expect(gone.body).toEqual(ended);
      });

      it("a file URL stops when the user no longer manages the app", async () => {
        const jwt = await login("fileurlapp@example.com");
        const userId = await idOf(jwt);
        const appId = await newApp(jwt);
        await connect(jwt, { scope: "data:read" });
        const { id } = await grantOf(jwt);
        const { serverConfig } = ctx();
        const token = signFileToken(
          { user: userId, app: appId, owner: userId, file: "f1", grant: id },
          60,
          (serverConfig as unknown as ServerConfig).jwtPrivateKey,
        );
        const get = () =>
          request(httpServer).get(
            `/sdk-api/v1/files/f1?ownerId=${userId}&token=${token}`,
          );
        expect((await get()).status).not.toBe(401);
        await request(httpServer)
          .delete(`/api/v1/apps/${appId}`)
          .set(as(jwt))
          .expect(200);
        const gone = await get();
        expect(gone.status).toBe(401);
        expect(gone.body).toEqual({ message: toolDataMessage });
      });

      it("the audit log names the grant, on sockets too, and has changes of its apps", async () => {
        const jwt = await login("audited@example.com");
        const appId = await newApp(jwt);
        const s = await appSocket(
          await connect(jwt, { scope: "data:write" }),
          appId,
        );
        const own = await socketFor(await ownToken(await idOf(jwt), appId));
        const { id } = await grantOf(jwt);
        audit.length = 0;
        await emit(s, "v1:collections:create", { collectionName: "byTool" });
        await emit(own, "v1:collections:create", { collectionName: "byApp" });
        await request(httpServer)
          .patch(`/api/v1/tools/grants/${id}`)
          .set(as(jwt))
          .send({ apps: { except: [] } })
          .expect(200);
        await vi.waitFor(() => expect(audit.length).toBeGreaterThanOrEqual(3));
        const rows = (event: string) =>
          audit
            .filter((r) => r.event === event)
            .map((r) => [r.collectionName, r.metadata]);
        expect(rows("v1:collections:create").sort()).toEqual([
          ["byApp", undefined],
          ["byTool", { toolGrantId: id }],
        ]);
        expect(
          audit
            .filter((r) => r.event.startsWith("PATCH"))
            .map((r) => r.category),
        ).toEqual(["mutation"]);
      });

      it("swaps are limited, and each clears the grant's run-out app tokens", async () => {
        const jwt = await login("swaps@example.com");
        const userId = await idOf(jwt);
        const appId = await newApp(jwt);
        const tool = await connect(jwt, { scope: "data:read" });
        const past = new Date(Date.now() - 1000);
        await ownToken(userId, appId, past);
        const runOut = async (toolGrantId: string) =>
          unwrap(
            await ctx().stores.sessions.insert({
              userId,
              appId,
              accessTokenHash: hashSecret(
                `old-${randomBytes(8).toString("hex")}`,
              ),
              accessTokenExpiresAt: past,
              scope: ["data:read"],
              created: past,
              toolGrantId,
              readOnly: true,
            }),
          );
        const old = await runOut((await grantOf(jwt)).id);
        const another = await runOut("another-grant");
        await appToken(tool, appId).expect(200);
        await appToken(tool, appId).expect(200);
        const left = unwrap(await ctx().stores.sessions.of(userId));
        const leftIds = left.map((x) => x.id);
        expect(leftIds).not.toContain(old);
        expect(leftIds).toContain(another);
        // Both new ones, and the user's own run-out session
        expect(left).toHaveLength(4);

        const { watchdog } = ctx().serverConfig as unknown as ServerConfig;
        const inc = vi
          .spyOn(watchdog, "inc")
          .mockReturnValue({ message: "Slow down", retryAfterSeconds: 7 });
        onTestFinished(() => inc.mockRestore());
        const over = await appToken(tool, appId);
        expect(inc).toHaveBeenCalledWith(
          rateLimitNames.toolSwap,
          userId,
          appId,
        );
        expect(over.status).toBe(429);
        expect(over.headers["retry-after"]).toBe("7");
      });
    });
  });
}
