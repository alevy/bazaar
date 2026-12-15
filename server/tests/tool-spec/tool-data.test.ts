import request from "supertest";
import type http from "http";
import type { AddressInfo } from "net";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { onTestFinished } from "vitest";

import { server } from "../../server.ts";
import { toolRefusedMessage } from "../../middleware/auth.ts";
import { toolSdkRestMessage } from "../../middleware/sdk-auth.ts";
import { toolAppMessage, toolDataMessage } from "../../tools/index.ts";
import {
  notForTools,
  toolEventMessage,
  toolEvents,
  toolReadOnlyMessage,
} from "../../tools/events.ts";
import { toolGrantEndedMessage } from "../../tools/grant-check.ts";
import { ErrorTypes } from "../../errors/api.ts";
import { getDbCases } from "../helpers/db-cases.ts";
import { useTestContextOnce } from "../helpers/context.ts";
import type { ServerConfig } from "../../types/config.ts";

const REDIRECT = "http://127.0.0.1:53682/callback";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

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
      const sockets: Socket[] = [];

      beforeAll(async () => {
        const { serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        httpServer = server(serverConfig as unknown as ServerConfig);
        await new Promise<void>((r) => httpServer.listen(0, r));
      });
      afterAll(async () => {
        for (const s of sockets) s.close();
        await new Promise<void>((r) => httpServer.close(() => r()));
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

      /** A tool's access token, consented with `extra` (scope, apps) */
      async function connect(
        jwt: string,
        extra: Record<string, unknown> = {},
      ): Promise<string> {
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
        return t.body.access_token as string;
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

      async function socketFor(token: string): Promise<Socket> {
        const { port } = httpServer.address() as AddressInfo;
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

      const emit = (s: Socket, event: string, payload: unknown) =>
        new Promise<Reply>((resolve) =>
          s.emit(event, payload, (r: Reply) => resolve(r)),
        );

      const grantOf = async (jwt: string) =>
        (await request(httpServer).get("/api/v1/tools/grants").set(as(jwt)))
          .body[0] as { id: string; apps: unknown };

      it("only these apps: lists, reaches and joins the ones it makes", async () => {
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

        const made = await newApp(tool, "Made by the tool");
        expect((await ids(tool)).sort()).toEqual([a, made].sort());
        expect((await grantOf(jwt)).apps).toEqual({ only: [a, made] });
        const changed = await request(httpServer)
          .put(`/api/v1/apps/${made}`)
          .set(as(tool))
          .send({ name: "Renamed", url: "http://localhost:5173" });
        expect(changed.status).toBe(200);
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
        const files = await request(httpServer)
          .post("/sdk-api/v1/files")
          .set(as(got.body.access_token));
        expect(files.status).toBe(403);
        expect(files.body).toEqual({ message: toolSdkRestMessage });
      });

      it("data:read reads; data:write writes; neither mails or sells", async () => {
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
        for (const event of ["v1:email:sendMessage", "v1:products:create"]) {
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

      it("a grant's open sockets close when it ends or leaves their app", async () => {
        const jwt = await login("closing@example.com");
        const kept = await newApp(jwt, "Kept");
        const dropped = await newApp(jwt, "Dropped");
        const tool = await connect(jwt, { scope: "data:read" });
        const open = async (appId: string) => {
          const s = await socketFor(
            (await appToken(tool, appId)).body.access_token,
          );
          const closed = new Promise<void>((r) =>
            s.once("disconnect", () => r()),
          );
          return { s, closed };
        };
        const a = await open(kept);
        const b = await open(dropped);
        let bClosed = false;
        void b.closed.then(() => (bClosed = true));
        const grant = await grantOf(jwt);
        await request(httpServer)
          .patch(`/api/v1/tools/grants/${grant.id}`)
          .set(as(jwt))
          .send({ apps: { except: [dropped] } })
          .expect(200);
        await b.closed;
        expect(bClosed).toBe(true);
        // The other app's socket still answers
        const still = (await a.s
          .timeout(2000)
          .emitWithAck("v1:collections:list", {})) as Reply;
        expect(still.error).toBeUndefined();
        await request(httpServer)
          .delete(`/api/v1/tools/grants/${grant.id}`)
          .set(as(jwt))
          .expect(204);
        await a.closed;
        expect(a.s.connected).toBe(false);
      });

      it("an app token ends when the app leaves the grant, or the grant ends, on every instance", async () => {
        // As on another instance: its sockets hear of the grant only per event
        const config = ctx().serverConfig as unknown as ServerConfig;
        const close = config.disconnectToolSockets;
        delete config.disconnectToolSockets;
        onTestFinished(() => {
          config.disconnectToolSockets = close;
        });
        const jwt = await login("ending@example.com");
        const appId = await newApp(jwt, "Ending");
        const ok = (s: Socket) =>
          emit(s, "v1:collections:list", {}).then((x) => x.error);

        // Removed from the grant: the open socket's next call, a new one
        const tool = await connect(jwt, { scope: "data:write" });
        const token = (await appToken(tool, appId)).body.access_token;
        const s = await socketFor(token);
        expect(await ok(s)).toBeUndefined();
        const grant = await grantOf(jwt);
        await request(httpServer)
          .patch(`/api/v1/tools/grants/${grant.id}`)
          .set(as(jwt))
          .send({ apps: { except: [appId] } })
          .expect(200);
        expect(await ok(s)).toEqual({
          type: ErrorTypes.NoPermission,
          message: toolGrantEndedMessage,
        });
        await expect(socketFor(token)).rejects.toThrow(toolGrantEndedMessage);

        // Grant revoked in the dashboard
        const t2 = await connect(jwt, { scope: "data:write" });
        const s2 = await socketFor(
          (await appToken(t2, appId)).body.access_token,
        );
        expect(await ok(s2)).toBeUndefined();
        const g2 = (
          (await request(httpServer).get("/api/v1/tools/grants").set(as(jwt)))
            .body as { id: string; scopes: string[] }[]
        ).find((g) => g.id !== grant.id)!;
        await request(httpServer)
          .delete(`/api/v1/tools/grants/${g2.id}`)
          .set(as(jwt))
          .expect(204);
        expect((await ok(s2))?.message).toBe(toolGrantEndedMessage);

        // Logged out everywhere
        const t3 = await connect(jwt, { scope: "data:write" });
        const token3 = (await appToken(t3, appId)).body.access_token;
        const s3 = await socketFor(token3);
        await request(httpServer)
          .post("/api/v1/users/logout-everywhere")
          .set(as(jwt))
          .expect(204);
        expect((await ok(s3))?.message).toBe(toolGrantEndedMessage);
        await expect(socketFor(token3)).rejects.toThrow(toolGrantEndedMessage);
      });
    });
  });
}
