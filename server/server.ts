import express from "express";
import { pinoHttp } from "pino-http";
import cors from "cors";
import history from "connect-history-api-fallback";
import OAuth2Server from "@node-oauth/oauth2-server";
import http from "http";
import { Server } from "socket.io";

import {
  model,
  sessionIdleMs,
  touchSession,
  touchStepMs,
} from "./oauth2/model.ts";
import type { SessionStore } from "./bazaar/types.ts";
import { getDbName } from "./db/names.ts";
import { oauth2Router } from "./routes/oauth2.ts";
import { userRouter } from "./routes/users.ts";
import { contactRouter } from "./routes/contacts.ts";
import { connectionRequestRouter } from "./routes/connection_requests.ts";
import { appRouter } from "./routes/apps.ts";
import { databaseRouter } from "./routes/databases.ts";
import { sessionRouter } from "./routes/sessions.ts";
import { toolRouter } from "./routes/tools.ts";
import {
  mcpPath,
  mcpResourceMetadata,
  toolAuthServerMetadata,
} from "./controllers/tools.ts";
import { mcpRouter } from "./routes/mcp.ts";
import { appAuthorizationRouter } from "./routes/app_authorizations.ts";
import { loginRouter } from "./routes/login.ts";
import { workosAuthRouter } from "./routes/workos-auth.ts";
import { errorHandler } from "./middleware/error.ts";
import { authenticateSocket } from "./middleware/auth.ts";
import { ioEvents } from "./routes/api.ts";
import type { BazaarSocket } from "./types/api.ts";
import { linkRouter } from "./routes/links.ts";
import { envType } from "./utils/names.ts";
import { httpLogger, httpLogSerializers } from "./logger.ts";
import {
  httpRequestDuration,
  httpRequestsTotal,
  routeLabel,
  socketConnectionsActive,
} from "./metrics.ts";
import { notificationRouter } from "./routes/notifications.ts";
import { organizationRouter } from "./routes/organizations.ts";
import { teamRouter } from "./routes/teams.ts";
import { listingRouter, profileRouter } from "./routes/profiles.ts";
import { sdkRouter } from "./routes/sdk.ts";
import { auditLogRouter } from "./routes/audit-logs.ts";
import { auditMiddleware } from "./middleware/audit.ts";
import {
  cspHeader,
  cspReportPath,
  cspReportRouter,
  dashboardCsp,
} from "./middleware/csp.ts";

// ServerConfig now lives in types/config.ts — re-export for consumers
export type { ServerConfig } from "./types/config.ts";
import type { ServerConfig } from "./types/config.ts";

/** setTimeout's longest delay; an expiry further off waits in steps */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Tokens are checked when connecting: this ends a connection that outlives
 * its token. An open connection is use: its app login is extended when due
 * (model.ts `touchSession`) while its session still exists, so it ends when
 * revoked even if it missed the revoke.
 */
export function closeAtExpiry(
  socket: BazaarSocket,
  sessions: SessionStore,
  idleMs: number,
): void {
  const slides = socket.sessionId != null && socket.toolGrantId == null;
  let timer: NodeJS.Timeout | undefined;
  let ended = false;
  // A socket told to disconnect wouldn't try again, and find out its token ended
  const close = () => socket.conn.close();
  const extend = async () => {
    const found = await sessions.getById(socket.sessionId!);
    if (ended) return;
    const session = found.success ? found.value : null;
    // Gone (revoked) or unreadable: reconnecting checks the token
    if (session == null) return close();
    const ends =
      touchSession(sessions, session, idleMs) ?? session.accessTokenExpiresAt;
    if (ends == null || new Date(ends).getTime() <= Date.now()) return close();
    socket.accessTokenExpiresAt = new Date(ends);
    wait();
  };
  const wait = () => {
    const expiresAt = new Date(socket.accessTokenExpiresAt).getTime();
    if (Number.isNaN(expiresAt)) return;
    const due = slides ? expiresAt - idleMs + touchStepMs(idleMs) : expiresAt;
    const left = due - Date.now();
    if (left <= 0) {
      if (slides) void extend();
      else close();
      return;
    }
    timer = setTimeout(wait, Math.min(left, MAX_TIMEOUT_MS));
    timer.unref();
  };
  wait();
  socket.on("disconnect", () => {
    ended = true;
    clearTimeout(timer);
  });
}

export const server = function (config: ServerConfig): http.Server {
  const idleMs = sessionIdleMs(config.env === envType.prod);
  /*
   * OAuth2 Stuff
   */
  const oauth2Server = new OAuth2Server({
    model: model(
      config.stores,
      idleMs,
    ) as unknown as OAuth2Server.AuthorizationCodeModel,
    // Seconds. Unused this long, a login ends; use extends it (model.ts)
    accessTokenLifetime: idleMs / 1000,
    // allowEmptyState: true,
    // allowExtendedTokenAttributes: true,
  });

  /*
   * Bazaar App
   */
  const app = express();

  // A reverse proxy is one hop in front of deployments. Tests and local
  // dev connect directly, so they keep Express's default (socket address).
  if (config.env === envType.prod) {
    app.set("trust proxy", 1);
  }
  app.disable("x-powered-by");

  // No includeSubDomains: not every subdomain is known to serve HTTPS
  app.use((req, res, next) => {
    if (req.secure) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    next();
  });

  app.use(
    pinoHttp({
      logger: httpLogger,
      serializers: httpLogSerializers,
      autoLogging: {
        ignore: (req) =>
          req.url === "/health" ||
          req.url === "/version" ||
          req.url === "/metrics",
      },
    }),
  );

  // HTTP timing metrics
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
      const labels = {
        method: req.method,
        route: routeLabel(req),
        status_code: String(res.statusCode),
      };
      httpRequestDuration.observe(labels, durationSec);
      httpRequestsTotal.inc(labels);
    });
    next();
  });

  app.use(cors());

  httpLogger.info(
    { env: config.env, version: config.version },
    "Server starting",
  );
  app.get("/version", (req, res) => {
    res.send(config.version);
    return;
  });
  app.get("/health", (req, res) => {
    res.status(200).json({ status: "ok", version: config.version });
    return;
  });
  // Served on METRICS_PORT only (metricsApp); not the dashboard either
  app.get("/metrics", (_req, res) => {
    res.status(404).end();
  });

  // A deployment's own routes
  config.extensions?.root?.(app);

  // RFC 8414: where tools get a grant (controllers/tools.ts)
  app.get(
    "/.well-known/oauth-authorization-server",
    toolAuthServerMetadata(config),
  );
  // RFC 9728, and the MCP tools it's for (routes/mcp.ts)
  for (const path of ["", mcpPath]) {
    app.get(
      `/.well-known/oauth-protected-resource${path}`,
      mcpResourceMetadata(config),
    );
  }
  app.use(mcpPath, mcpRouter(config));

  app.use(
    history({
      rewrites: [
        // API requests (e.g. SDK fetches with `Accept: */*`) are not SPA routes
        {
          from: /^\/(api|sdk-api)\//,
          to: (context) => context.parsedUrl.path ?? "/",
        },
        // Allow for dots in profile URLs
        { from: /\/p\/.*/, to: "/index.html" },
      ],
    }) as unknown as express.RequestHandler,
  );
  app.use(express.urlencoded({ extended: false }));

  // Routes
  const api = express.Router();
  api.use(express.json());
  api.use(auditMiddleware(config, "rest"));
  // First: a deployment's routes may answer before core's
  config.extensions?.api?.(api);
  api.use("/users", userRouter(config));
  api.use("/contacts", contactRouter(config));
  api.use("/organizations", organizationRouter(config));
  api.use("/teams", teamRouter(config));
  api.use("/connection_requests", connectionRequestRouter(config));
  api.use("/notifications", notificationRouter(config));
  api.use("/apps", appRouter(config));
  api.use("/databases", databaseRouter(config));
  api.use("/sessions", sessionRouter(config));
  api.use("/tools", toolRouter(config));
  api.use("/app_authorizations", appAuthorizationRouter(config));
  api.use("/links", linkRouter(config)); // Handle links
  api.use("/oauth2", oauth2Router(config, oauth2Server));
  api.use("/profiles", profileRouter(config));
  api.use("/listings", listingRouter(config));
  api.use("/", loginRouter(config));
  api.use("/auth", workosAuthRouter(config));
  api.use("/audit-logs", auditLogRouter(config));

  app.use(cspReportPath, cspReportRouter());
  app.use("/api/v1", api);
  app.use("/sdk-api/v1", sdkRouter(config, oauth2Server));
  // After the API: static would stat the frontend dir for every API request
  const csp = dashboardCsp(config.extensions?.csp);
  app.use(
    express.static(config.frontendDir, {
      setHeaders: (res, path) => {
        if (!path.endsWith(".html")) return;
        res.setHeader(cspHeader, csp);
        // No other site may frame a page and trick the user into clicking Allow
        // or Buy. Not frame-ancestors: browsers ignore it in a report-only CSP
        res.setHeader("X-Frame-Options", "DENY");
      },
    }),
  );
  app.use(errorHandler());

  /*
   * Bazaar API
   */
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: true,
    },
  });
  io.use((socket, next) => {
    void authenticateSocket(
      oauth2Server,
      config.stores,
      config.appData,
      getDbName,
    )(socket, next);
  });
  config.extensions?.socket?.(io);
  io.on("connection", (socket) => {
    socketConnectionsActive.inc();
    socket.on("disconnect", () => socketConnectionsActive.dec());
    void socket.join(`user:${(socket as BazaarSocket).userId}`);
    closeAtExpiry(socket as BazaarSocket, config.stores.sessions, idleMs);
  });
  // Drops the connection: a socket the server disconnects doesn't come back,
  // one that lost its connection does, and hears how the move went
  const disconnect = (socketIds: Iterable<string>) => {
    for (const id of socketIds) io.sockets.sockets.get(id)?.conn.close();
  };
  config.disconnectSockets = disconnect;
  config.disconnectUser = (userId) => {
    disconnect(io.sockets.adapter.rooms.get(`user:${userId}`) ?? []);
  };
  config.disconnectRevoked = ({ userId, appId, sessionId }) => {
    const ids = [...(io.sockets.adapter.rooms.get(`user:${userId}`) ?? [])];
    disconnect(
      ids.filter((id) => {
        const socket = io.sockets.sockets.get(id) as unknown as
          BazaarSocket | undefined;
        if (socket?.appId !== appId) return false;
        return sessionId === undefined || socket.sessionId === sessionId;
      }),
    );
  };
  io.on("connection", ioEvents(config) as (socket: unknown) => void);

  return server;
};
