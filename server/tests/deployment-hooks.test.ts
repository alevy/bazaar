import request from "supertest";
import type http from "http";

import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames } from "../db/names.ts";
import { unwrap } from "../types/result.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import type { ServerConfig } from "../types/config.ts";
import { hashSecret } from "../utils/secret-hash.ts";

for (const { factory, name } of getDbCases()) {
  describe(`Deployment hooks - ${name}`, () => {
    const ctx = useTestContextOnce({ factory });
    const me = "at-owner-me";
    let app: http.Server;
    let token: string;
    const asked: string[] = [];
    const revokes: unknown[] = [];

    beforeAll(async () => {
      const { dbs, serverConfig } = ctx();
      const config = {
        ...serverConfig,
        frontendDir: "./",
        extensions: {
          onRevoked: (revoked: unknown) => {
            revokes.push(revoked);
          },
          // Answers every request it's asked about
          atOwner: (ownerId: string, _req: unknown, res: unknown) => {
            asked.push(ownerId);
            (res as { status(n: number): { json(b: unknown): void } })
              .status(299)
              .json({ ownerId });
          },
        },
      } as unknown as ServerConfig;
      app = server(config);
      token = genAuthToken(me, config.jwtPrivateKey);
      unwrap(
        await bazaarDb(dbs).insertOne(collectionNames.users, {
          id: me,
          email: "me@bazaar.test",
          handle: "atownerme",
          name: "Me",
        }),
      );
    });

    afterAll(() => {
      app?.close();
    });

    beforeEach(() => {
      asked.length = 0;
    });

    const send = (
      method: "get" | "post" | "put" | "delete",
      path: string,
      body?: object,
    ) =>
      request(app)
        [method](`/api/v1${path}`)
        .set("Authorization", `Bearer ${token}`)
        .send(body ?? {});

    it("asks before every route about an org or team", async () => {
      const cases: [
        method: "get" | "post" | "put",
        path: string,
        owner: string,
        body?: object,
      ][] = [
        ["get", "/organizations/o1", "o1"],
        ["put", "/organizations/o1/addAdmin", "o1"],
        ["put", "/organizations/o1/removeAdmin", "o1"],
        ["get", "/organizations/o1/domains", "o1"],
        ["post", "/teams", "o1", { ownerId: "o1", name: "T" }],
        ["put", "/teams/t1/inviteMember", "t1"],
        ["put", "/teams/t1/leaveMembership", "t1"],
        ["get", "/teams/t1/permissions", "t1"],
        ["get", "/audit-logs/org/o1", "o1"],
      ];
      for (const [method, path, owner, body] of cases) {
        const res = await send(method, path, body);
        expect([path, res.status, res.body]).toEqual([
          path,
          299,
          { ownerId: owner },
        ]);
      }
      expect(asked).toEqual(cases.map(([, , owner]) => owner));
    });

    it("isn't asked about lists, finding, or a request without login", async () => {
      await send("get", "/organizations");
      await send("post", "/organizations/find", { handle: "nobody" });
      await send("get", "/teams");
      const anonymous = await request(app).get("/api/v1/organizations/o1");
      expect(anonymous.status).toBe(401);
      expect(asked).toEqual([]);
    });
    it("onRevoked hears of a session ended", async () => {
      const { dbs } = ctx();
      unwrap(
        await bazaarDb(dbs).insertOne(collectionNames.sessions, {
          id: "s1",
          appId: "app1",
          userId: me,
          accessTokenHash: hashSecret("token-s1"),
        }),
      );
      const res = await send("delete", "/sessions/s1");
      expect(res.status).toBe(200);
      expect(revokes).toEqual([{ userId: me, appId: "app1", sessionId: "s1" }]);
    });
  });
}
