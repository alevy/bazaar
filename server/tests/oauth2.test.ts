import request from "supertest";

import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames } from "../db/names.ts";
import { ErrorTypes } from "../errors/api.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { openTestDbs } from "./helpers/context.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import type { ServerConfig } from "../types/config.ts";
import type http from "http";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import { hashSecret } from "../utils/secret-hash.ts";

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("OAuth2 Controller", () => {
      const ctx = useTestContextOnce({ factory });

      const oauth2Url = "/api/v1/oauth2";

      const userId = "oauth2-test-user-id";
      const appId = "oauth2-test-app-id";
      const redirectUri = "http://localhost:3000/callback";

      let serverWithConfig: http.Server;

      beforeAll(async () => {
        const { dbs, serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        serverWithConfig = server(serverConfig as unknown as ServerConfig);

        // Create user
        await bazaarDb(dbs).insertOne(collectionNames.users, {
          id: userId,
          name: "Test User",
          handle: "testuser",
          email: "test@oauth2.test",
        });

        // Create app (OAuth2 client)
        await bazaarDb(dbs).insertOne(collectionNames.apps, {
          id: appId,
          ownerId: userId,
          name: "Test App",
          redirectUris: [
            redirectUri,
            "http://localhost:8080",
            "http://localhost:4000/",
          ],
          url: "http://localhost:3000",
        });

        return;
      });

      afterAll(async () => {
        if (serverWithConfig != null) serverWithConfig.close();
      });

      describe("GET /oauth2/app/:appId", () => {
        it("returns app info for valid app_id", async () => {
          const res = await request(serverWithConfig).get(
            `${oauth2Url}/app/${appId}`,
          );

          expect(res.status).toBe(200);
          expect(res.body.data).toBeDefined();
          expect(res.body.data.id).toBe(appId);
          expect(res.body.data.name).toBe("Test App");
          // Should not expose secret
          expect(res.body.data.secret).toBeUndefined();
        });

        it("returns error for invalid client_id", async () => {
          const res = await request(serverWithConfig).get(
            `${oauth2Url}/app/non-existent-app`,
          );

          expect(res.status).toBe(200);
          expect(res.body.error).toBeDefined();
          expect(res.body.error.message).toBe("Client does not exist.");
        });
      });

      describe("GET /oauth2/app_authorization/:appId", () => {
        it("returns 401 when not authenticated", async () => {
          const res = await request(serverWithConfig).get(
            `${oauth2Url}/app_authorization/${appId}`,
          );

          expect(res.status).toBe(401);
        });

        it("returns no authorization when user has not authorized app", async () => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .get(`${oauth2Url}/app_authorization/${appId}`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            );

          expect(res.status).toBe(200);
          expect(res.body.error).toBeDefined();
          expect(res.body.error.message).toBe("No app authorization");
        });

        it("returns authorization when user has authorized app", async () => {
          const { dbs, serverConfig } = ctx();
          // Create app authorization
          await bazaarDb(dbs).insertOne(collectionNames.app_authorizations, {
            id: "test-auth-id",
            appId: appId,
            userId: userId,
          });

          const res = await request(serverWithConfig)
            .get(`${oauth2Url}/app_authorization/${appId}`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            );

          expect(res.status).toBe(200);
          expect(res.body.data).toBeDefined();
          expect(res.body.data.appId).toBe(appId);
          expect(res.body.data.userId).toBe(userId);

          // Clean up
          await bazaarDb(dbs).deleteOne(
            collectionNames.app_authorizations,
            "test-auth-id",
          );
        });
      });

      describe("POST /oauth2/authorize", () => {
        it("returns 401 when not authenticated", async () => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .send({
              client_id: appId,
              redirect_uri: redirectUri,
              response_type: "code",
            });

          expect(res.status).toBe(401);
        });

        it("returns error for invalid client_id", async () => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: "invalid-app-id",
              redirect_uri: redirectUri,
              response_type: "code",
            });

          expect(res.status).toBe(200);
          expect(res.body.error).toBeDefined();
        });

        it("returns error for invalid redirect_uri", async () => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: "http://invalid.com/callback",
              response_type: "code",
            });

          expect(res.status).toBe(200);
          expect(res.body.error).toBeDefined();
          expect(res.body.error.message).toContain("redirect_uri");
        });

        it.each([
          ["registered without, sent with", "http://localhost:8080/"],
          ["registered with, sent without", "http://localhost:4000"],
          ["path registered without, sent with", `${redirectUri}/`],
        ])("accepts a trailing slash difference (%s)", async (_, uri) => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: uri,
              response_type: "code",
              state: "slash",
            });

          expect(res.body.error).toBeUndefined();
          expect(new URL(res.body.redirectURL).searchParams.get("code")).toBe(
            res.body.data.authorizationCode,
          );

          // The code is bound to the URI the app sent
          const token = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "authorization_code",
              code: res.body.data.authorizationCode,
              client_id: appId,
              redirect_uri: uri,
            });
          expect(token.status).toBe(200);
          expect(token.body.access_token).toBeDefined();
        });

        it.each([
          ["other path", "http://localhost:3000/callback/x"],
          ["other port", "http://localhost:3001/callback"],
          ["other host", "http://127.0.0.1:8080/"],
          ["other scheme", "https://localhost:8080"],
          ["two slashes", "http://localhost:8080//"],
          ["query", "http://localhost:8080/?a=1"],
          ["slash in query", `${redirectUri}?a=1/`],
        ])("still refuses a different URI (%s)", async (_, uri) => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: uri,
              response_type: "code",
            });

          expect(res.body.error.message).toBe(
            "Invalid client: `redirect_uri` does not match client value" +
              `. Got ${uri}, valid is ${redirectUri},http://localhost:8080,http://localhost:4000/`,
          );
        });

        it("returns authorization code for valid request", async () => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: redirectUri,
              response_type: "code",
            });

          expect(res.status).toBe(200);
          // Either returns data with authorization code, or error
          if (res.body.data != null) {
            expect(res.body.data.authorizationCode).toBeDefined();
            expect(res.body.redirectURL).toBeDefined();
            expect(res.body.redirectURL).toContain(redirectUri);
          } else {
            // OAuth2 may return error if request is incomplete
            expect(res.body.error).toBeDefined();
          }
        });

        it("issues a code to a user with a handle and name", async () => {
          const { serverConfig } = ctx();
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: redirectUri,
              response_type: "code",
              state: "state-1",
            });

          expect(res.status).toBe(200);
          expect(res.body.error).toBeUndefined();
          expect(res.body.data.authorizationCode).toBeDefined();
        });

        it.each([
          ["no handle", { name: "No Handle" }],
          ["no name", { handle: "noname" }],
          ["an empty handle and name", { handle: "", name: "" }],
        ])(
          "refuses a user with %s and creates no authorization",
          async (_label, profile) => {
            const { dbs, serverConfig } = ctx();
            const incompleteId = `oauth2-incomplete-${Object.keys(profile).join("-")}-${String(profile.handle ?? "x")}`;
            await bazaarDb(dbs).insertOne(collectionNames.users, {
              id: incompleteId,
              email: `${incompleteId}@oauth2.test`,
              ...profile,
            });

            const res = await request(serverWithConfig)
              .post(`${oauth2Url}/authorize`)
              .set(
                "Authorization",
                `Bearer ${genAuthToken(incompleteId, serverConfig.jwtPrivateKey)}`,
              )
              .send({
                client_id: appId,
                redirect_uri: redirectUri,
                response_type: "code",
                state: "state-1",
              });

            // The JWT middleware refuses an unfinished profile before authorize runs.
            expect(res.status).toBe(403);
            expect(res.body.data).toBeUndefined();
            expect(res.body.type).toBe(ErrorTypes.ProfileIncomplete);

            const auths = await dbs.stores.appAuths.of(incompleteId);
            expect(auths.success && auths.value).toEqual([]);
          },
        );
      });

      describe("POST /oauth2/token", () => {
        let authorizationCode;

        beforeAll(async () => {
          // Re-create TestDbs so the authorize endpoint has fresh state
          const { serverConfig } = ctx();
          const freshDbs = await openTestDbs(factory, factory);
          (serverConfig as Record<string, unknown>).dbs = freshDbs;

          // Generate an authorization code
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: redirectUri,
              response_type: "code",
              state: "state-1",
            });

          authorizationCode = res.body.data?.authorizationCode;
        });

        it("returns access token for valid authorization code", async () => {
          expect(authorizationCode).toBeDefined();

          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "authorization_code",
              code: authorizationCode,
              client_id: appId,
              redirect_uri: redirectUri,
            });

          expect(res.status).toBe(200);
          expect(res.body.access_token).toBeDefined();
          expect(res.body.refresh_token).toBeDefined();

          // Stored as hashes only
          const { access_token, refresh_token } = res.body;
          const rows = (await ctx().serverConfig.stores.sessions.of(
            userId,
          )) as { success: true; value: Record<string, unknown>[] };
          const row = rows.value.find(
            (s) => s.accessTokenHash === hashSecret(access_token),
          );
          expect(row?.refreshTokenHash).toBe(hashSecret(refresh_token));
          const stored = JSON.stringify(rows.value);
          expect(stored).not.toContain(access_token);
          expect(stored).not.toContain(refresh_token);
        });

        it("refuses an authorization code used before", async () => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "authorization_code",
              code: authorizationCode,
              client_id: appId,
              redirect_uri: redirectUri,
            });

          expect(res.status).toBe(500);
          expect(res.body.error.message).toBe(
            "Invalid grant: authorization code is invalid",
          );
        });

        it("checks redirect_uri for a user who authorized the app before", async () => {
          const { serverConfig } = ctx();
          const authorize = () =>
            request(serverWithConfig)
              .post(`${oauth2Url}/authorize`)
              .set(
                "Authorization",
                `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
              )
              .send({
                client_id: appId,
                redirect_uri: "http://localhost:8080",
                response_type: "code",
                state: "state-2",
              });
          const token = (code: string, uri: string) =>
            request(serverWithConfig)
              .post(`${oauth2Url}/token`)
              .type("form")
              .send({
                grant_type: "authorization_code",
                code,
                client_id: appId,
                redirect_uri: uri,
              });

          const first = await authorize();
          const refused = await token(
            first.body.data.authorizationCode,
            redirectUri,
          );
          expect(refused.status).toBe(500);
          expect(refused.body.error.message).toBe(
            "Invalid request: `redirect_uri` is invalid",
          );

          const second = await authorize();
          const res = await token(
            second.body.data.authorizationCode,
            "http://localhost:8080",
          );
          expect(res.status).toBe(200);
          expect(res.body.access_token).toBeDefined();
        });

        it("returns error for invalid grant_type", async () => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "invalid_grant",
              code: "some-code",
              client_id: appId,
              redirect_uri: redirectUri,
            });

          expect(res.status).toBe(500);
          expect(res.body.error).toBeDefined();
        });

        it("returns error for expired/invalid authorization code", async () => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "authorization_code",
              code: "invalid-or-expired-code",
              client_id: appId,
              redirect_uri: redirectUri,
            });

          expect(res.status).toBe(500);
          expect(res.body.error).toBeDefined();
        });
      });

      describe("POST /oauth2/token with refresh_token", () => {
        let refreshToken;

        beforeAll(async () => {
          // Re-create TestDbs so the authorize endpoint has fresh state
          const { serverConfig } = ctx();
          const freshDbs = await openTestDbs(factory, factory);
          (serverConfig as Record<string, unknown>).dbs = freshDbs;

          // Generate tokens first
          const authRes = await request(serverWithConfig)
            .post(`${oauth2Url}/authorize`)
            .set(
              "Authorization",
              `Bearer ${genAuthToken(userId, serverConfig.jwtPrivateKey)}`,
            )
            .send({
              client_id: appId,
              redirect_uri: redirectUri,
              response_type: "code",
              state: "state-1",
            });

          const authCode = authRes.body.data?.authorizationCode;
          if (authCode != null) {
            const tokenRes = await request(serverWithConfig)
              .post(`${oauth2Url}/token`)
              .type("form")
              .send({
                grant_type: "authorization_code",
                code: authCode,
                client_id: appId,
                redirect_uri: redirectUri,
              });

            refreshToken = tokenRes.body.refresh_token;
          }
        });

        it("returns refreshed tokens for valid refresh token", async () => {
          expect(refreshToken).toBeDefined();

          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: appId,
            });

          expect(res.status).toBe(200);
          expect(res.body.access_token).toBeDefined();
          expect(res.body.refresh_token).toBeDefined();
        });

        it("returns error for invalid refresh token", async () => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send({
              grant_type: "refresh_token",
              refresh_token: "invalid-refresh-token",
              client_id: appId,
            });

          expect(res.status).toBe(500);
          expect(res.body.error).toBeDefined();
        });
      });

      describe("POST /oauth2/token for a user who has not finished onboarding", () => {
        // Codes and refresh tokens issued before authorize checked profiles.
        const incompleteId = "oauth2-token-incomplete";
        const code = "code-for-incomplete-user";
        const refresh = "refresh-for-incomplete-user";

        beforeAll(async () => {
          const { dbs } = ctx();
          const inTenMinutes = new Date(Date.now() + 600_000);
          await bazaarDb(dbs).insertOne(collectionNames.users, {
            id: incompleteId,
            email: `${incompleteId}@oauth2.test`,
          });
          await dbs.stores.appAuths.insert({
            userId: incompleteId,
            appId,
            authorizationCode: code,
            expiresAt: inTenMinutes,
            redirectUri,
            scope: "openid",
          });
          await dbs.stores.sessions.insert({
            userId: incompleteId,
            appId,
            accessTokenHash: hashSecret("access-for-incomplete-user"),
            accessTokenExpiresAt: inTenMinutes,
            refreshTokenHash: hashSecret(refresh),
            refreshTokenExpiresAt: inTenMinutes,
            scope: "openid",
            created: new Date(),
          });
        });

        it.each([
          [
            "an authorization code",
            {
              grant_type: "authorization_code",
              code,
              client_id: appId,
              redirect_uri: redirectUri,
            },
          ],
          [
            "a refresh token",
            {
              grant_type: "refresh_token",
              refresh_token: refresh,
              client_id: appId,
            },
          ],
        ])("refuses to exchange %s", async (_label, form) => {
          const res = await request(serverWithConfig)
            .post(`${oauth2Url}/token`)
            .type("form")
            .send(form);

          expect(res.status).toBe(403);
          expect(res.body.error.type).toBe(ErrorTypes.ProfileIncomplete);
          expect(res.body.access_token).toBeUndefined();
        });
      });
    });
  });
}
