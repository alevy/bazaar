import request from "supertest";
import type http from "http";
import jwt from "jsonwebtoken";

import { server } from "../server.ts";
import { loggedOutMessage } from "../middleware/auth.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import type { ServerConfig } from "../types/config.ts";
import { unwrap } from "../types/result.ts";
import { hashSecret } from "../utils/secret-hash.ts";

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("log out everywhere", () => {
      const ctx = useTestContextOnce({ factory });
      let httpServer: http.Server;

      beforeAll(() => {
        const { serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        httpServer = server(serverConfig as unknown as ServerConfig);
      });

      async function login(email: string): Promise<string> {
        const handle = email.split("@")[0];
        const res = await request(httpServer)
          .post("/api/v1/auth/dev-login")
          .send({ email, handle, name: handle });
        expect(res.status).toBe(200);
        return res.body.token as string;
      }

      const me = (token: string) =>
        request(httpServer)
          .get("/api/v1/users")
          .set("Authorization", `Bearer ${token}`);

      it("ends every login issued before, and only those", async () => {
        const laptop = await login("stolen@example.com");
        const phone = await login("stolen@example.com");
        const other = await login("bystander@example.com");
        expect((await me(laptop)).status).toBe(200);
        expect((await me(phone)).status).toBe(200);

        const out = await request(httpServer)
          .post("/api/v1/users/logout-everywhere")
          .set("Authorization", `Bearer ${phone}`);
        expect(out.status).toBe(204);

        for (const token of [laptop, phone]) {
          const res = await me(token);
          expect(res.status).toBe(401);
          expect(res.body).toEqual({ message: loggedOutMessage });
        }
        // Another user's logins stay
        expect((await me(other)).status).toBe(200);
        // A new login works
        const again = await login("stolen@example.com");
        expect((await me(again)).status).toBe(200);
      });

      it("ends the user's app logins and stops their pushes", async () => {
        const mine = await login("appowner@example.com");
        const theirs = await login("appother@example.com");
        const idOf = async (t: string) => (await me(t)).body.id as string;
        const userIds = [await idOf(mine), await idOf(theirs)];
        const { stores } = ctx();
        for (const userId of userIds) {
          for (const appId of ["app1", "app2"]) {
            const s = unwrap(
              await stores.sessions.insert({
                userId,
                appId,
                accessTokenHash: hashSecret(`${userId}-${appId}`),
                accessTokenExpiresAt: new Date(Date.now() + 60_000),
              }),
            );
            unwrap(
              await stores.pushSubscriptions.insert({
                userId,
                appId,
                sessionId: s.id,
                endpoint: `https://push.example/${userId}-${appId}`,
                p256dh: "k",
                auth: "a",
                serverKey: "v",
                createdAt: new Date(),
              }),
            );
          }
        }
        const revoked: unknown[] = [];
        const config = ctx().serverConfig as unknown as ServerConfig;
        const before = config.disconnectRevoked;
        config.disconnectRevoked = (r) => void revoked.push(r);

        await request(httpServer)
          .post("/api/v1/users/logout-everywhere")
          .set("Authorization", `Bearer ${mine}`)
          .expect(204);
        config.disconnectRevoked = before;

        const [me1, them] = userIds as [string, string];
        expect(unwrap(await stores.sessions.of(me1))).toEqual([]);
        expect(unwrap(await stores.pushSubscriptions.of(me1))).toEqual([]);
        expect(unwrap(await stores.sessions.of(them))).toHaveLength(2);
        expect(unwrap(await stores.pushSubscriptions.of(them))).toHaveLength(2);
        expect(revoked).toEqual(
          expect.arrayContaining([
            { userId: me1, appId: "app1" },
            { userId: me1, appId: "app2" },
          ]),
        );
        expect(revoked).toHaveLength(2);
      });

      it("ends logins issued before token versions existed", async () => {
        const token = await login("oldtoken@example.com");
        const { sub } = jwt.decode(token) as { sub: string };
        const old = jwt.sign({ sub }, ctx().serverConfig.jwtPrivateKey, {
          expiresIn: "30d",
          algorithm: "RS256",
        });
        expect((await me(old)).status).toBe(200);

        await request(httpServer)
          .post("/api/v1/users/logout-everywhere")
          .set("Authorization", `Bearer ${token}`)
          .expect(204);

        const res = await me(old);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: loggedOutMessage });
      });
    });
  });
}
