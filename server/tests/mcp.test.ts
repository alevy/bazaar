import request from "supertest";
import type http from "http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { server } from "../server.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContextOnce } from "./helpers/context.ts";
import type { ServerConfig } from "../types/config.ts";

const CLAUDE = "https://claude.example/api/mcp/auth_callback";

for (const { factory, name } of getDbCases()) {
  describe(name, () => {
    describe("MCP clients", () => {
      const ctx = useTestContextOnce({ factory });
      let httpServer: http.Server;
      /** Where the server listens: the tools call its API there */
      let base: string;

      beforeAll(async () => {
        const { serverConfig } = ctx();
        const sc = serverConfig as Record<string, unknown>;
        sc.frontendDir = "./";
        sc.getDataLocation = async () => undefined;
        httpServer = server(serverConfig as unknown as ServerConfig);
        await new Promise<void>((r) => httpServer.listen(0, "127.0.0.1", r));
        base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
      });
      afterAll(async () => {
        await new Promise((r) => httpServer.close(r));
      });

      async function login(email: string): Promise<string> {
        const handle = email.split("@")[0];
        const res = await request(base)
          .post("/api/v1/auth/dev-login")
          .send({ email, handle, name: handle });
        expect(res.status).toBe(200);
        return res.body.token as string;
      }

      const register = (body: Record<string, unknown>) =>
        request(base).post("/api/v1/tools/register").send(body);

      async function registered(redirect = CLAUDE): Promise<string> {
        const res = await register({
          client_name: "Claude",
          redirect_uris: [redirect],
          token_endpoint_auth_method: "client_secret_post",
        });
        expect(res.status).toBe(201);
        return res.body.client_id as string;
      }

      /** A registered client's tokens, through consent and the token endpoint */
      async function connect(
        jwt: string,
        o: { scope?: string; redirect?: string; clientId?: string } = {},
      ) {
        const redirect = o.redirect ?? CLAUDE;
        const clientId = o.clientId ?? (await registered(redirect));
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256")
          .update(verifier)
          .digest("base64url");
        const consent = await request(base)
          .post("/api/v1/tools/authorize")
          .set("Authorization", `Bearer ${jwt}`)
          .send({
            client_id: clientId,
            redirect_uri: redirect,
            response_type: "code",
            scope: o.scope ?? "apps:read apps:write data:read data:write",
            state: "s",
            code_challenge: challenge,
            code_challenge_method: "S256",
            resource: `${base}/mcp`,
          });
        expect(consent.status).toBe(200);
        const code = new URL(consent.body.redirectURL).searchParams.get("code");
        expect(code).not.toBeNull();
        const res = await request(base)
          .post("/api/v1/tools/token")
          .type("form")
          .send({
            client_id: clientId,
            grant_type: "authorization_code",
            code: code!,
            redirect_uri: redirect,
            code_verifier: verifier,
          });
        expect(res.status).toBe(200);
        return res.body.access_token as string;
      }

      async function mcp(token: string) {
        const client = new Client({ name: "test", version: "0" });
        await client.connect(
          new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
            requestInit: { headers: { Authorization: `Bearer ${token}` } },
          }),
        );
        const call = async (name: string, args: Record<string, unknown>) => {
          const r = (await client.callTool({ name, arguments: args })) as {
            isError?: boolean;
            content: { text: string }[];
          };
          return { isError: r.isError === true, text: r.content[0]!.text };
        };
        return { client, call };
      }

      it("registers clients without storing them; only its own IDs count", async () => {
        const res = await register({
          client_name: "Claude",
          redirect_uris: [CLAUDE, "http://127.0.0.1:33418/callback"],
          token_endpoint_auth_method: "client_secret_post",
        });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
          client_name: "Claude",
          redirect_uris: [CLAUDE, "http://127.0.0.1:33418/callback"],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
        });
        expect(res.body.client_secret).toBeUndefined();
        const id = res.body.client_id as string;
        const ask = (clientId: string, uri: string) =>
          request(base).get(
            `/api/v1/tools/clients/${encodeURIComponent(clientId)}?redirect_uri=${encodeURIComponent(uri)}`,
          );
        expect((await ask(id, CLAUDE)).body).toEqual({
          id,
          name: "Claude",
          registered: true,
        });
        // A loopback redirect may come back on another port (RFC 8252)
        expect((await ask(id, "http://127.0.0.1:50000/callback")).status).toBe(
          200,
        );
        expect((await ask(id, "https://claude.example/other")).status).toBe(
          400,
        );
        // Another name with the same signature is no client of ours
        const [payload, sig] = id.slice("reg_".length).split(".");
        const forged = Buffer.from(
          JSON.stringify({ n: "Bazaar CLI", r: [CLAUDE] }),
        ).toString("base64url");
        expect(payload).not.toBe(forged);
        expect((await ask(`reg_${forged}.${sig}`, CLAUDE)).status).toBe(400);
      });

      it("refuses registrations that could send codes anywhere", async () => {
        for (const body of [
          { client_name: "X", redirect_uris: ["http://evil.example/cb"] },
          { client_name: "X", redirect_uris: ["https://a.example/#x"] },
          { client_name: "X", redirect_uris: ["cursor://callback"] },
          { client_name: "X", redirect_uris: [] },
          { client_name: "", redirect_uris: [CLAUDE] },
          { redirect_uris: [CLAUDE] },
        ]) {
          const res = await register(body);
          expect(res.status, JSON.stringify(body)).toBe(400);
          expect(res.body.error).toMatch(
            /^invalid_(redirect_uri|client_metadata)$/,
          );
        }
      });

      it("lists a registered client's grant under its name", async () => {
        const jwt = await login("mcpgrants@example.com");
        await connect(jwt);
        const grants = await request(base)
          .get("/api/v1/tools/grants")
          .set("Authorization", `Bearer ${jwt}`);
        expect(
          grants.body.map((g: { clientName: string }) => g.clientName),
        ).toEqual(["Claude"]);
      });

      it("tells clients without a tool token where to get one (RFC 9728)", async () => {
        const none = await request(base).post("/mcp").send({});
        expect(none.status).toBe(401);
        expect(none.headers["www-authenticate"]).toBe(
          `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
        );
        // A dashboard login is not a grant to a tool
        const jwt = await login("mcpjwt@example.com");
        const dash = await request(base)
          .post("/mcp")
          .set("Authorization", `Bearer ${jwt}`)
          .send({});
        expect(dash.status).toBe(401);
        expect((await request(base).get("/mcp")).status).toBe(405);

        const meta = await request(base).get(
          "/.well-known/oauth-protected-resource/mcp",
        );
        expect(meta.body).toMatchObject({
          resource: `${base}/mcp`,
          authorization_servers: [base],
          scopes_supported: [
            "apps:read",
            "apps:write",
            "data:read",
            "data:write",
          ],
        });
      });

      it("serves the tools with a tool token: apps, then the app's data", async () => {
        const jwt = await login("mcptools@example.com");
        const { client, call } = await mcp(await connect(jwt));
        const names = (await client.listTools()).tools.map((t) => t.name);
        expect(names).toContain("apps_create");
        expect(names).toContain("collection_insert_many");
        // Nothing on this server's disk, and the client logs in itself
        expect(names).not.toContain("collection_export");
        expect(names).not.toContain("bazaar_connect");

        expect((await call("bazaar_whoami", {})).text).toContain(
          "Name: mcptools",
        );
        const created = await call("apps_create", {
          name: "MCP app",
          url: "http://localhost:5174/",
        });
        expect(created.isError).toBe(false);
        const appId = (
          JSON.parse((await call("apps_list", {})).text) as {
            id: string;
            name: string;
          }[]
        ).find((a) => a.name === "MCP app")!.id;
        const put = await call("collection_insert_many", {
          appId,
          collection: "notes",
          docs: [{ id: "n1", text: "hello" }],
        });
        expect(put.isError, put.text).toBe(false);
        const got = await call("collection_get", {
          appId,
          collection: "notes",
          id: "n1",
        });
        expect(got.text).toContain("hello");
        await client.close();
      });

      it("calls its own API, never the host a request names", async () => {
        const seen: string[] = [];
        const capture = createServer((req, res) => {
          seen.push(`${req.method} ${req.url}`);
          res.end("{}");
        });
        await new Promise<void>((r) => capture.listen(0, "127.0.0.1", r));
        const port = (capture.address() as AddressInfo).port;
        try {
          const token = await connect(await login("mcphost@example.com"));
          const res = await request(base)
            .post("/mcp")
            .set("Host", `127.0.0.1:${port}`)
            .set("Authorization", `Bearer ${token}`)
            .set("Accept", "application/json, text/event-stream")
            .send({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "bazaar_whoami", arguments: {} },
            });
          expect(res.status).toBe(200);
          expect(JSON.stringify(res.body)).toContain("Name: mcphost");
          expect(seen).toEqual([]);
        } finally {
          await new Promise((r) => capture.close(r));
        }
      });

      it("a data:read grant reads through the tools but can't write", async () => {
        const jwt = await login("mcpread@example.com");
        const owner = await mcp(await connect(jwt));
        await owner.call("apps_create", {
          name: "Read app",
          url: "http://localhost:5176/",
        });
        const appId = (
          JSON.parse((await owner.call("apps_list", {})).text) as {
            id: string;
            name: string;
          }[]
        ).find((a) => a.name === "Read app")!.id;
        await owner.call("collection_insert_many", {
          appId,
          collection: "notes",
          docs: [{ id: "n1", text: "hello" }],
        });
        await owner.client.close();

        const { client, call } = await mcp(
          await connect(jwt, { scope: "apps:read data:read" }),
        );
        const got = await call("collection_get", {
          appId,
          collection: "notes",
          id: "n1",
        });
        expect(got.isError, got.text).toBe(false);
        expect(got.text).toContain("hello");
        const put = await call("collection_insert_many", {
          appId,
          collection: "notes",
          docs: [{ id: "n2", text: "no" }],
        });
        // Reported per document, as any failed insert
        expect(put.text).toContain("Inserted 0 of 1");
        expect(put.text).toContain("needs data:write");
        await client.close();
      });
    });
  });
}
