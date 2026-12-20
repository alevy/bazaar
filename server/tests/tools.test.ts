import request from "supertest";
import type http from "http";
import { createHash, randomBytes } from "node:crypto";

import { server } from "../server.ts";
import {
  toolRefusedMessage,
  toolTokenInvalidMessage,
} from "../middleware/auth.ts";
import { toolFeeMessage } from "../controllers/apps.ts";
import { localStores } from "../bazaar/stores.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import type { ServerConfig } from "../types/config.ts";

const REDIRECT = "http://127.0.0.1:53682/callback";

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("tool grants", () => {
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

      function pkce() {
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256")
          .update(verifier)
          .digest("base64url");
        return { verifier, challenge };
      }

      /** What the consent page sends, with `extra` changed */
      function authorize(jwt: string, extra: Record<string, unknown> = {}) {
        return request(httpServer)
          .post("/api/v1/tools/authorize")
          .set("Authorization", `Bearer ${jwt}`)
          .send({
            client_id: "bzr-cli",
            redirect_uri: REDIRECT,
            response_type: "code",
            scope: "apps:read apps:write",
            state: "s1",
            code_challenge_method: "S256",
            ...extra,
          });
      }

      /** The redirect's query, after consent */
      async function consent(
        jwt: string,
        extra: Record<string, unknown> = {},
      ): Promise<URLSearchParams> {
        const res = await authorize(jwt, extra);
        expect(res.status).toBe(200);
        const url = new URL(res.body.redirectURL as string);
        expect(url.origin + url.pathname).toBe(REDIRECT);
        return url.searchParams;
      }

      const token = (form: Record<string, string>) =>
        request(httpServer)
          .post("/api/v1/tools/token")
          .type("form")
          .send({ client_id: "bzr-cli", ...form });

      /** A tool's tokens, as the CLI gets them */
      async function connect(jwt: string, scope = "apps:read apps:write") {
        const { verifier, challenge } = pkce();
        const q = await consent(jwt, { scope, code_challenge: challenge });
        expect(q.get("state")).toBe("s1");
        const res = await token({
          grant_type: "authorization_code",
          code: q.get("code")!,
          redirect_uri: REDIRECT,
          code_verifier: verifier,
        });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        return res.body as {
          access_token: string;
          refresh_token: string;
          expires_in: number;
          scope: string;
        };
      }

      const as = (t: string) => ({ Authorization: `Bearer ${t}` });

      it("a granted tool reads the user and manages apps", async () => {
        const jwt = await login("tooluser@example.com");
        const t = await connect(jwt);
        expect(t.access_token.startsWith("bzr_at_")).toBe(true);
        expect(t.expires_in).toBe(3600);
        expect(t.scope).toBe("apps:read apps:write");

        const me = await request(httpServer)
          .get("/api/v1/users")
          .set(as(t.access_token));
        expect(me.status).toBe(200);
        expect(me.body.handle).toBe("tooluser");
        expect(
          (
            await request(httpServer)
              .get("/api/v1/organizations")
              .set(as(t.access_token))
          ).status,
        ).toBe(200);

        const created = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(t.access_token))
          .send({
            name: "Tool app",
            url: "http://localhost:5173",
            redirectUris: ["http://localhost:5173/"],
          });
        expect(created.status).toBe(201);
        const appId = created.body.id as string;
        const listed = await request(httpServer)
          .get("/api/v1/apps")
          .set(as(t.access_token));
        expect(listed.body.map((a: { id: string }) => a.id)).toContain(appId);
        const updated = await request(httpServer)
          .put(`/api/v1/apps/${appId}`)
          .set(as(t.access_token))
          .send({
            name: "Tool app 2",
            url: "http://localhost:5173",
            redirectUris: ["https://example.github.io/app/"],
          });
        expect(updated.status).toBe(200);
        expect(updated.body.redirectUris).toEqual([
          "https://example.github.io/app/",
        ]);
        expect(
          (
            await request(httpServer)
              .delete(`/api/v1/apps/${appId}`)
              .set(as(t.access_token))
          ).status,
        ).toBe(200);
      });

      it("refuses tool tokens on every route that names no scope", async () => {
        const jwt = await login("unmapped@example.com");
        const t = await connect(jwt);
        const app = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(jwt))
          .send({ name: "A", url: "http://localhost:1" });
        const calls = [
          request(httpServer).get("/api/v1/sessions"),
          request(httpServer).post("/api/v1/users/logout-everywhere"),
          request(httpServer).put("/api/v1/users").send({ name: "x" }),
          request(httpServer).get("/api/v1/users/api-usage"),
          request(httpServer).get("/api/v1/app_authorizations"),
          request(httpServer).post("/api/v1/organizations").send({}),
          request(httpServer).get(`/api/v1/apps/${app.body.id}/transfer`),
          // A tool can't grant tools, list or end grants
          request(httpServer).post("/api/v1/tools/authorize").send({}),
          request(httpServer).get("/api/v1/tools/grants"),
        ];
        for (const call of calls) {
          const res = await call.set(as(t.access_token));
          expect(res.status).toBe(403);
          expect(res.body).toEqual({ message: toolRefusedMessage });
        }
      });

      it("a tool gets only its scopes, and never the fee", async () => {
        const jwt = await login("readonly@example.com");
        const read = await connect(jwt, "apps:read");
        expect(
          (
            await request(httpServer)
              .get("/api/v1/apps")
              .set(as(read.access_token))
          ).status,
        ).toBe(200);
        const refused = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(read.access_token))
          .send({ name: "A", url: "http://localhost:1" });
        expect(refused.status).toBe(403);
        expect(refused.body).toEqual({
          message: "This tool token lacks the apps:write scope",
        });
        // The orgs to create apps under go with reading apps
        const writeOnly = await connect(jwt, "apps:write");
        const orgs = await request(httpServer)
          .get("/api/v1/organizations")
          .set(as(writeOnly.access_token));
        expect(orgs.status).toBe(403);
        expect(orgs.body).toEqual({
          message: "This tool token lacks the apps:read scope",
        });

        const write = await connect(jwt);
        const fee = await request(httpServer)
          .post("/api/v1/apps")
          .set(as(write.access_token))
          .send({ name: "A", url: "http://localhost:1", feePercent: 5 });
        expect(fee.status).toBe(403);
        expect(fee.body).toEqual({ message: toolFeeMessage });
      });

      it("consent: only known clients, loopback redirects, PKCE, known scopes", async () => {
        const jwt = await login("consent@example.com");
        const unknown = await authorize(jwt, { client_id: "evil" });
        expect(unknown.status).toBe(400);
        expect(unknown.body).toEqual({ message: "Unknown client_id" });
        for (const uri of [
          "https://evil.example/cb",
          "http://evil.example:8080/cb",
          "http://user@127.0.0.1:1/cb",
        ]) {
          const res = await authorize(jwt, { redirect_uri: uri });
          expect(res.status).toBe(400);
          expect(res.body).toEqual({
            message: "redirect_uri is not allowed for Bazaar CLI",
          });
        }
        const clientUrl = `/api/v1/tools/clients/bzr-cli?redirect_uri=${encodeURIComponent(REDIRECT)}`;
        // Logged in only: describing a client may fetch its document
        expect((await request(httpServer).get(clientUrl)).status).toBe(401);
        const client = await request(httpServer)
          .get(clientUrl)
          .set("Authorization", `Bearer ${jwt}`);
        expect(client.body).toEqual({ id: "bzr-cli", name: "Bazaar CLI" });

        expect((await consent(jwt)).get("error")).toBe("invalid_request");
        const { challenge } = pkce();
        const plain = await consent(jwt, {
          code_challenge: challenge,
          code_challenge_method: "plain",
        });
        expect(plain.get("error")).toBe("invalid_request");
        const scope = await consent(jwt, {
          code_challenge: challenge,
          scope: "apps:read files:write",
        });
        expect(scope.get("error")).toBe("invalid_scope");
        expect(scope.get("code")).toBeNull();
        // Another server's tool: told on the consent page, not to the client
        const target = await authorize(jwt, {
          code_challenge: challenge,
          resource: "https://other.example",
        });
        expect(target.status).toBe(400);
        expect(target.body.message).toMatch(
          /^Your account is on http:\/\/\S+, not https:\/\/other\.example\. Set the tool up with http:\/\/\S+\/mcp \(MCP clients\)/,
        );
        expect(target.body.redirectURL).toBeUndefined();
        const denied = await consent(jwt, { deny: true });
        expect(denied.get("error")).toBe("access_denied");
        expect(denied.get("state")).toBe("s1");
      });

      it("a code works once, with its verifier and redirect, before it expires", async () => {
        const jwt = await login("codes@example.com");
        const { verifier, challenge } = pkce();
        const code = (await consent(jwt, { code_challenge: challenge })).get(
          "code",
        )!;
        const exchange = (form: Record<string, string>) =>
          token({
            grant_type: "authorization_code",
            code,
            redirect_uri: REDIRECT,
            code_verifier: verifier,
            ...form,
          });
        const wrongVerifier = await exchange({
          code_verifier: pkce().verifier,
        });
        expect(wrongVerifier.status).toBe(400);
        expect(wrongVerifier.body).toEqual({
          error: "invalid_grant",
          error_description: "code_verifier does not match",
        });
        const wrongRedirect = await exchange({
          redirect_uri: "http://127.0.0.1:1/other",
        });
        expect(wrongRedirect.body.error_description).toBe(
          "redirect_uri does not match",
        );
        const otherClient = await exchange({ client_id: "evil" });
        expect(otherClient.body).toEqual({
          error: "invalid_client",
          error_description: "Unknown client_id",
        });
        expect((await exchange({})).status).toBe(200);
        const again = await exchange({});
        expect(again.body).toEqual({
          error: "invalid_grant",
          error_description: "Unknown code",
        });

        // Expired
        const late = pkce();
        const lateCode = (
          await consent(jwt, { code_challenge: late.challenge })
        ).get("code")!;
        const stores = localStores(ctx().serverConfig.stores);
        const pending = (await stores.toolGrants.getAll()).value!.find(
          (g) => g.codeChallenge === late.challenge,
        )!;
        await stores.toolGrants.update({
          id: pending.id,
          expiresAt: new Date(Date.now() - 1000),
        });
        const expired = await token({
          grant_type: "authorization_code",
          code: lateCode,
          redirect_uri: REDIRECT,
          code_verifier: late.verifier,
        });
        expect(expired.body).toEqual({
          error: "invalid_grant",
          error_description: "Code expired",
        });
      });

      it("refresh rotates; an old refresh token again ends the grant", async () => {
        const jwt = await login("refresh@example.com");
        const first = await connect(jwt);
        const refreshed = await token({
          grant_type: "refresh_token",
          refresh_token: first.refresh_token,
        });
        expect(refreshed.status).toBe(200);
        const second = refreshed.body as typeof first;
        expect(second.refresh_token).not.toBe(first.refresh_token);
        const me = (t: string) =>
          request(httpServer).get("/api/v1/users").set(as(t));
        expect((await me(second.access_token)).status).toBe(200);
        const old = await me(first.access_token);
        expect(old.status).toBe(401);
        expect(old.body).toEqual({ message: toolTokenInvalidMessage });

        const reused = await token({
          grant_type: "refresh_token",
          refresh_token: first.refresh_token,
        });
        expect(reused.body).toEqual({
          error: "invalid_grant",
          error_description: "Refresh token reused; revoked",
        });
        expect((await me(second.access_token)).status).toBe(401);
        const dead = await token({
          grant_type: "refresh_token",
          refresh_token: second.refresh_token,
        });
        expect(dead.body.error).toBe("invalid_grant");
      });

      it("ends by revoke, by the dashboard, and by logging out everywhere", async () => {
        const jwt = await login("ends@example.com");
        const me = (t: string) =>
          request(httpServer).get("/api/v1/users").set(as(t));

        const a = await connect(jwt);
        const revoked = await request(httpServer)
          .post("/api/v1/tools/revoke")
          .type("form")
          .send({ token: a.refresh_token });
        expect(revoked.status).toBe(200);
        expect((await me(a.access_token)).status).toBe(401);
        expect(
          (
            await request(httpServer)
              .post("/api/v1/tools/revoke")
              .send({ token: "bzr_rt_unknown" })
          ).status,
        ).toBe(200);

        const b = await connect(jwt);
        const list = await request(httpServer)
          .get("/api/v1/tools/grants")
          .set(as(jwt));
        expect(list.status).toBe(200);
        expect(list.body).toHaveLength(1);
        const grant = list.body[0];
        expect(grant).toMatchObject({
          clientId: "bzr-cli",
          clientName: "Bazaar CLI",
          scopes: ["apps:read", "apps:write"],
        });
        expect(Object.keys(grant).some((k) => k.endsWith("Hash"))).toBe(false);

        const stranger = await login("toolstranger@example.com");
        const notYours = await request(httpServer)
          .delete(`/api/v1/tools/grants/${grant.id}`)
          .set(as(stranger));
        expect(notYours.status).toBe(404);
        expect(notYours.body).toEqual({ message: "Grant does not exist" });
        expect((await me(b.access_token)).status).toBe(200);
        expect(
          (
            await request(httpServer)
              .delete(`/api/v1/tools/grants/${grant.id}`)
              .set(as(jwt))
          ).status,
        ).toBe(204);
        expect((await me(b.access_token)).status).toBe(401);

        const c = await connect(jwt);
        await request(httpServer)
          .post("/api/v1/users/logout-everywhere")
          .set(as(jwt))
          .expect(204);
        expect((await me(c.access_token)).status).toBe(401);
        const refresh = await token({
          grant_type: "refresh_token",
          refresh_token: c.refresh_token,
        });
        expect(refresh.body.error).toBe("invalid_grant");
      });

      it("lists no grant whose refresh token ran out", async () => {
        const jwt = await login("idle@example.com");
        const t = await connect(jwt);
        const list = () =>
          request(httpServer).get("/api/v1/tools/grants").set(as(jwt));
        const [grant] = (await list()).body as { id: string }[];
        expect(grant).toBeDefined();
        await localStores(ctx().serverConfig.stores).toolGrants.update({
          id: grant!.id,
          refreshTokenExpiresAt: new Date(Date.now() - 1000),
        });
        expect((await list()).body).toEqual([]);
        expect(
          (
            await token({
              grant_type: "refresh_token",
              refresh_token: t.refresh_token,
            })
          ).body.error,
        ).toBe("invalid_grant");
      });

      it("publishes its endpoints (RFC 8414)", async () => {
        const res = await request(httpServer).get(
          "/.well-known/oauth-authorization-server",
        );
        expect(res.status).toBe(200);
        const issuer = res.body.issuer as string;
        expect(res.body).toMatchObject({
          authorization_endpoint: `${issuer}/connect`,
          token_endpoint: `${issuer}/api/v1/tools/token`,
          revocation_endpoint: `${issuer}/api/v1/tools/revoke`,
          code_challenge_methods_supported: ["S256"],
          client_id_metadata_document_supported: true,
          scopes_supported: [
            "apps:read",
            "apps:write",
            "data:read",
            "data:write",
          ],
          authorization_response_iss_parameter_supported: true,
        });
        expect(res.body.registration_endpoint).toBeUndefined();
      });

      it("names itself in each consent answer (RFC 9207 iss)", async () => {
        // One host for both (each supertest request gets its own port)
        const host = "bazaar.test";
        const meta = await request(httpServer)
          .get("/.well-known/oauth-authorization-server")
          .set("Host", host);
        expect(meta.body.issuer).toBe(`http://${host}`);
        const jwt = await login("tooliss@example.com");
        const answer = async (extra: Record<string, unknown>) => {
          const res = await authorize(jwt, extra).set("Host", host);
          return new URL(res.body.redirectURL as string).searchParams;
        };
        const { challenge } = pkce();
        const allowed = await answer({ code_challenge: challenge });
        expect(allowed.get("code")).not.toBeNull();
        expect(allowed.get("iss")).toBe(meta.body.issuer);
        const denied = await answer({ deny: true });
        expect(denied.get("error")).toBe("access_denied");
        expect(denied.get("iss")).toBe(meta.body.issuer);
      });
    });
  });
}
