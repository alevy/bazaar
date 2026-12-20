import request from "supertest";
import type http from "http";

import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames } from "../db/names.ts";
import { ErrorTypes } from "../errors/api.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import type { ServerConfig } from "../types/config.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import { emailKey } from "../utils/email-key.ts";
import { hashSecret } from "../utils/secret-hash.ts";

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    /**
     * A user without a handle or name can only finish or manage their own
     * profile. Everything else, and all app access, waits for onboarding.
     */
    describe("profile gate", () => {
      const ctx = useTestContextOnce({ factory });
      const api = "/api/v1";
      const appId = "gate-app";
      const completeId = "gate-complete";
      const incompleteId = "gate-incomplete";
      const onboardingId = "gate-onboarding";
      let httpServer: http.Server;

      const jwtFor = (userId: string) =>
        `Bearer ${genAuthToken(userId, ctx().serverConfig.jwtPrivateKey)}`;

      beforeAll(async () => {
        const { dbs, serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        httpServer = server(serverConfig as unknown as ServerConfig);

        const users = [
          { id: completeId, handle: "gatecomplete", name: "Complete" },
          { id: incompleteId, name: "No Handle Yet" },
          { id: onboardingId },
        ];
        for (const u of users) {
          await bazaarDb(dbs).insertOne(collectionNames.users, {
            ...u,
            email: `${u.id}@gate.test`,
            emailVerified: true,
          });
          // The email claims, which search finds emails in
          await bazaarDb(dbs).insertOne(collectionNames.emails, {
            id: emailKey(`${u.id}@gate.test`),
            userId: u.id,
          });
        }
        await bazaarDb(dbs).insertOne(collectionNames.apps, {
          id: appId,
          ownerId: completeId,
          name: "Gate App",
          redirectUris: ["http://localhost:3000/callback"],
          url: "http://localhost:3000",
        });
        const inAnHour = new Date(Date.now() + 3600_000);
        for (const userId of [completeId, incompleteId]) {
          await bazaarDb(dbs).insertOne(collectionNames.sessions, {
            userId,
            appId,
            accessTokenHash: hashSecret(`access-${userId}`),
            accessTokenExpiresAt: inAnHour,
            refreshTokenHash: hashSecret(`refresh-${userId}`),
            refreshTokenExpiresAt: inAnHour,
            scope: "openid",
            created: new Date(),
          });
        }
      });

      afterAll(() => {
        httpServer?.close();
      });

      function expectProfileIncomplete(res: request.Response) {
        expect(res.status).toBe(403);
        expect(res.body.type).toBe(ErrorTypes.ProfileIncomplete);
      }

      describe("JWT REST routes an incomplete user still needs", () => {
        it("allows reading yourself", async () => {
          const res = await request(httpServer)
            .get(`${api}/users`)
            .set("Authorization", jwtFor(incompleteId));
          expect(res.status).toBe(200);
        });
      });

      describe("JWT REST routes that need a finished profile", () => {
        it.each([
          ["get", "/organizations", undefined],
          ["post", "/organizations", { name: "Org", handle: "gateorg" }],
          ["post", "/users/find", { query: "gatecomplete" }],
          ["get", `/users/${completeId}`, undefined],
          ["put", "/users", { name: "Renamed" }],
          ["get", "/sessions", undefined],
          ["get", "/app_authorizations", undefined],
          ["get", "/databases", undefined],
          ["get", "/contacts", undefined],
          ["post", "/contacts", { userId: completeId }],
          ["get", "/teams", undefined],
          ["get", "/notifications", undefined],
          ["get", "/apps", undefined],
          ["put", "/links/some-link", undefined],
          ["get", `/oauth2/app_authorization/${appId}`, undefined],
          [
            "post",
            "/oauth2/authorize",
            { client_id: appId, response_type: "code", state: "s" },
          ],
        ] as const)("refuses %s %s", async (method, path, body) => {
          const req = request(httpServer)
            [method](`${api}${path}`)
            .set("Authorization", jwtFor(incompleteId));
          expectProfileIncomplete(await (body ? req.send(body) : req));
        });

        it("lets a complete profile through", async () => {
          const res = await request(httpServer)
            .get(`${api}/organizations`)
            .set("Authorization", jwtFor(completeId));
          expect(res.status).toBe(200);
        });
      });

      describe("visibility", () => {
        it("leaves users without a handle or name out of search", async () => {
          const byEmail = await request(httpServer)
            .post(`${api}/users/find`)
            .set("Authorization", jwtFor(completeId))
            .send({ query: `${incompleteId}@gate.test` });
          expect(byEmail.status).toBe(200);
          expect(byEmail.body).toEqual([]);

          const found = await request(httpServer)
            .post(`${api}/users/find`)
            .set("Authorization", jwtFor(completeId))
            .send({ query: `${completeId}@gate.test` });
          expect(found.body.map((u: { id: string }) => u.id)).toEqual([
            completeId,
          ]);
        });
      });

      describe("SDK REST", () => {
        it("refuses an app token of an incomplete user", async () => {
          const res = await request(httpServer)
            .get("/sdk-api/v1/files/missing")
            .set("Authorization", `Bearer access-${incompleteId}`);
          expectProfileIncomplete(res);
        });

        it("authenticates an app token of a complete user", async () => {
          const res = await request(httpServer)
            .get("/sdk-api/v1/files/missing")
            .set("Authorization", `Bearer access-${completeId}`);
          expect([401, 403]).not.toContain(res.status);
        });
      });

      describe("onboarding", () => {
        it("works end to end and then unlocks the rest of the API", async () => {
          const auth = jwtFor(onboardingId);

          const me = await request(httpServer)
            .get(`${api}/users`)
            .set("Authorization", auth);
          expect(me.status).toBe(200);
          expect(me.body.handle ?? "").toBe("");

          const free = await request(httpServer)
            .post(`${api}/auth/check-handle`)
            .send({ handle: "gateonboard" });
          expect(free.status).toBe(200);
          expect(free.body.valid).toBe(true);

          expectProfileIncomplete(
            await request(httpServer)
              .get(`${api}/organizations`)
              .set("Authorization", auth),
          );

          const saved = await request(httpServer)
            .post(`${api}/auth/complete-profile`)
            .set("Authorization", auth)
            .send({ handle: "gateonboard", name: "Onboarded" });
          expect(saved.status).toBe(200);

          const orgs = await request(httpServer)
            .get(`${api}/organizations`)
            .set("Authorization", auth);
          expect(orgs.status).toBe(200);
        });
      });
    });
  });
}
