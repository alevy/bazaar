/**
 * The Bazaar tools for MCP clients (mcp/, `@bzr/bazaar-mcp`) at /mcp:
 * Streamable HTTP, stateless, with a tool token (tools/index.ts) as the
 * bearer. The tools call this server's API with it, as the tool would, at
 * the address the request came in on (`selfUrl`).
 */
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { TokenAuth, buildServer } from "@bzr/bazaar-mcp";
import type {
  NextFunction,
  Request,
  Response,
  ServerConfig,
} from "../types/index.ts";
import { authenticate } from "../middleware/auth.ts";
import { mcpPath, serverUrl } from "../controllers/tools.ts";

/**
 * This server, where this request came in: the tools call its API there.
 * Never a URL from the request (`Host`), which would let a caller point the
 * server, and the token, at any host it can reach. Core serves plain HTTP;
 * TLS ends in front of it.
 */
export function selfUrl(req: Request): string {
  const { localAddress, localPort } = req.socket;
  const ip = (localAddress ?? "127.0.0.1").replace(/^::ffff:(?=\d+\.)/, "");
  return `http://${ip.includes(":") ? `[${ip}]` : ip}:${localPort}`;
}

const bearer = (req: Request): string | undefined => {
  const m = /^Bearer (\S+)$/i.exec(req.get("authorization") ?? "");
  return m?.[1];
};

export const mcpRouter = (config: ServerConfig): express.Router => {
  const router = express.Router();
  // RFC 9728 5.1: a client without a (good) token learns where to get one
  const challenge = (req: Request, res: Response, next: NextFunction) => {
    const url = serverUrl(config, req);
    res.setHeader(
      "WWW-Authenticate",
      `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource${mcpPath}"`,
    );
    next();
  };
  const toolOnly = (req: Request, res: Response, next: NextFunction) => {
    // A dashboard login isn't for tools: only a grant the user gave one
    if (req.tokenId == null) {
      res.status(401).json({ message: "/mcp takes tool tokens only" });
      return;
    }
    res.removeHeader("WWW-Authenticate");
    next();
  };
  router.post(
    "/",
    challenge,
    authenticate(config, { tool: "identity" }),
    toolOnly,
    express.json({ limit: "4mb" }),
    async (req: Request, res: Response) => {
      const token = bearer(req);
      const auth = new TokenAuth({
        baseUrl: selfUrl(req),
        token: async () => token,
      });
      const server = buildServer(auth);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (e) {
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: (e as Error).message },
            id: null,
          });
        }
      }
    },
  );
  // Stateless: no stream to open (GET) and no session to end (DELETE)
  router.all("/", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ message: "POST only" });
  });
  return router;
};
