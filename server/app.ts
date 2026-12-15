#!/usr/bin/env node
/** Core: one server, no limits and no payments */
import "dotenv/config";
import parseArgs from "minimist";

import { server } from "./server.ts";
import { metricsApp } from "./metrics.ts";
import { getSqliteDbFactory } from "./db/factory/sqlite.ts";
import { getPostgresDbFactory } from "./db/factory/postgres.ts";
import { AppData } from "./appdata/index.ts";
import { createBazaarStores } from "./bazaar/stores.ts";
import { createLocalStores } from "./bazaar/local.ts";
import type { DBFactory } from "./db/factory/types.ts";
import { checkSpace } from "./utils/space.ts";
import { devSecretSettings, isProductionMode } from "./utils/dev-secrets.ts";
import { envType } from "./utils/names.ts";
import {
  logger,
  httpLogger,
  spaceLogger,
  migrationLogger,
  auditSysLogger,
} from "./logger.ts";

const startupLogger = logger.child({ module: "startup" });
import { dashboardUrl } from "./utils/dashboard-url.ts";
import { emailHandlerFromEnv } from "./email/env.ts";
import { pushFromEnv } from "./push/env.ts";
import { rateLimitWatchdog } from "./utils/watchdog.ts";
import { createBytesServed } from "./utils/bytes-served.ts";
import { createApiUsage } from "./utils/api-usage.ts";
import { migrateBazaar, migrateAuditDb } from "./db/lifecycle/migrate.ts";
import { getS3BlobStore } from "./blob/s3.ts";
import { getFsBlobStore } from "./blob/fs.ts";
import { createAuditLogger } from "./audit/logger.ts";
import { offloadAuditLogs } from "./audit/offload.ts";
import { cleanupAuditLogs } from "./audit/cleanup.ts";
import type { AuditLogConfig, ServerConfig } from "./types/config.ts";
import { fillClaims } from "./bazaar/fill.ts";

const env = process.env.NODE_ENV === "development" ? envType.dev : envType.prod;

// Get command line args
const args = parseArgs(process.argv.slice(2), {
  boolean: "h",
  default: {
    f: "../frontend/dist",
    h: false,
  },
});

if (args.h === true) {
  console.log("bazaar-server [-f path]");
  console.log(
    " -i specify the path to the frontend. It is optional and defaults to '../frontend/dist'.",
  );
  process.exit(0);
}

// Get environment
const port = process.env.PORT ?? 3377;
// Unset: no /metrics. Deployments set it; Prometheus scrapes it internally.
const metricsPort = process.env.METRICS_PORT;

// PEM keys may arrive with escaped newlines (single-line .env files, CI secrets).
// Some deploy tools' env file escaping doubles the backslash, so accept "\n" and "\\n".
const jwtPublicKey = process.env.JWT_PUBLIC_KEY?.replace(/\\+n/g, "\n");
const jwtPrivateKey = process.env.JWT_PRIVATE_KEY?.replace(/\\+n/g, "\n");
if (
  jwtPublicKey == null ||
  jwtPublicKey === "" ||
  jwtPrivateKey == null ||
  jwtPrivateKey === ""
) {
  startupLogger.fatal(
    "Please specify JWT_PUBLIC_KEY & JWT_PRIVATE_KEY environment variables",
  );
  process.exit(1);
}

if (isProductionMode(process.env)) {
  const published = devSecretSettings(process.env, {
    jwtPublicKey,
    jwtPrivateKey,
  });
  if (published.length > 0) {
    startupLogger.fatal(
      `${published.join(", ")}: value published in the repo, refused in production mode. Set your own`,
    );
    process.exit(1);
  }
}

const emailHandlerResult = emailHandlerFromEnv(process.env);
if (!emailHandlerResult.success) {
  startupLogger.fatal(emailHandlerResult.error);
  process.exit(1);
}
const emailHandler = emailHandlerResult.value;
if (process.env.EMAIL_PROVIDER === "mock") {
  startupLogger.info("Using mock email (EMAIL_PROVIDER=mock)");
}

const pushResult = pushFromEnv(process.env);
if (!pushResult.success) {
  startupLogger.fatal(pushResult.error);
  process.exit(1);
}

function getDbFactory(dbType: string, usage: "bazaar" | "app"): DBFactory {
  switch (dbType) {
    case "sqlite":
      return getSqliteDbFactory({
        path: process.env.SQLITE_PATH ?? ".db/sqlite/",
      });
    case "postgres":
      return getPostgresDbFactory({
        host: process.env.POSTGRES_HOST ?? "localhost",
        port: Number(process.env.POSTGRES_PORT) || 5432,
        database: process.env.POSTGRES_DB ?? "bazaar",
        user: process.env.POSTGRES_USER ?? "bazaar",
        password: process.env.POSTGRES_PASSWORD ?? "bazaar",
        namespaceMode: usage === "bazaar" ? "schema" : "prefix",
      });
    default:
      startupLogger.fatal(
        `Unknown CollectionDB type "${dbType}". Supported: sqlite, postgres`,
      );
      process.exit(1);
  }
}

const bazaarDbType = process.env.BAZAAR_DB_TYPE ?? "sqlite";
const appDbType = process.env.APP_DB_TYPE ?? "sqlite";
const bazaarFactory = getDbFactory(bazaarDbType, "bazaar");
const appFactory = getDbFactory(appDbType, "app");

// WorkOS (optional, production only)
const workosApiKey = process.env.WORKOS_API_KEY;
const workosClientId = process.env.WORKOS_CLIENT_ID;
const workosRedirectUri = process.env.WORKOS_REDIRECT_URI;
const workosConfig =
  workosApiKey !== undefined &&
  workosApiKey !== "" &&
  workosClientId !== undefined &&
  workosClientId !== "" &&
  workosRedirectUri !== undefined &&
  workosRedirectUri !== ""
    ? {
        apiKey: workosApiKey,
        clientId: workosClientId,
        redirectUri: workosRedirectUri,
      }
    : undefined;

const devLoginSecret =
  process.env.DEV_LOGIN_SECRET !== undefined &&
  process.env.DEV_LOGIN_SECRET !== ""
    ? process.env.DEV_LOGIN_SECRET
    : undefined;

// Audit log configuration
const auditLogConfig: AuditLogConfig = {
  categories: ["mutation"],
  logFailures: true,
  internalRetentionDays: 90,
  cleanupIntervalMs: 6 * 60 * 60 * 1000,
  offloadIntervalMs: 60 * 60 * 1000,
  auditDbName: process.env.AUDIT_DB_NAME ?? "audit",
};

// Initialize and start
process.on("uncaughtException", (err) => {
  startupLogger.fatal(err, "Uncaught exception");
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  startupLogger.fatal(err, "Unhandled rejection");
  process.exit(1);
});

void (async () => {
  const bazaarDbName = process.env.BAZAAR_DB_NAME ?? "bazaar";
  const bazaar = await bazaarFactory.openTable(bazaarDbName);
  const auditDb = await bazaarFactory.openTable(auditLogConfig.auditDbName);

  const bazaarMigrateResult = await migrateBazaar(bazaar);
  if (!bazaarMigrateResult.success) {
    migrationLogger.error(
      { error: bazaarMigrateResult.error },
      "Bazaar migrate error",
    );
    // Retry once. Serving without every table and column would fail requests: stop.
    const retryResult = await migrateBazaar(bazaar);
    if (!retryResult.success) {
      migrationLogger.fatal(
        { error: retryResult.error },
        "Bazaar migrate retry error",
      );
      process.exit(1);
    }
  }

  const local = createLocalStores(bazaar);
  // Links open app DBs through `appData`, made from the stores below
  const stores = createBazaarStores(local, () => appData);
  const filled = await fillClaims(local);
  if (!filled.success) {
    migrationLogger.fatal({ error: filled.error }, "Claims fill error");
    process.exit(1);
  }
  const appData = new AppData(appFactory, stores);

  // Audit DB migration
  const auditResult = await migrateAuditDb(auditDb);
  if (!auditResult.success) {
    migrationLogger.error(
      { error: auditResult.error },
      "Audit DB migrate error",
    );
  }

  // Workers
  const checkDbSpace = checkSpace(stores, appData);
  setInterval(
    () => {
      spaceLogger.info("Check space started");
      void checkDbSpace().then(() => spaceLogger.info("Check space done"));
    },
    60 * 60 * 1000,
  ); // Every hour

  // Blob storage
  const blobStore =
    process.env.S3_BUCKET != null && process.env.S3_BUCKET !== ""
      ? getS3BlobStore({
          bucket: process.env.S3_BUCKET,
          region: process.env.S3_REGION,
          endpoint: process.env.S3_ENDPOINT,
          accessKeyId: process.env.S3_ACCESS_KEY_ID,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
        })
      : getFsBlobStore(process.env.BLOB_STORE_PATH ?? ".db/blobs/");

  // Audit logging setup
  const auditLogger = createAuditLogger(auditDb, auditLogConfig);

  // Audit blob store for cold storage offload (reuse same S3 config or filesystem)
  const auditBlobStore =
    process.env.S3_BUCKET != null && process.env.S3_BUCKET !== ""
      ? getS3BlobStore({
          bucket: process.env.AUDIT_S3_BUCKET ?? process.env.S3_BUCKET,
          region: process.env.S3_REGION,
          endpoint: process.env.S3_ENDPOINT,
          accessKeyId: process.env.S3_ACCESS_KEY_ID,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
        })
      : getFsBlobStore(process.env.AUDIT_BLOB_STORE_PATH ?? ".db/audit-blobs/");

  // Offload job (hourly)
  const runOffload = offloadAuditLogs(auditDb, auditBlobStore);
  setInterval(() => {
    auditSysLogger.info("Audit log offload started");
    void runOffload().then(() => auditSysLogger.info("Audit log offload done"));
  }, auditLogConfig.offloadIntervalMs);

  // Cleanup job (every 6 hours)
  const runCleanup = cleanupAuditLogs(auditDb, auditLogConfig);
  setInterval(() => {
    auditSysLogger.info("Audit log cleanup started");
    void runCleanup().then(() => auditSysLogger.info("Audit log cleanup done"));
  }, auditLogConfig.cleanupIntervalMs);

  // Limits only log until RATE_LIMITS=enforce
  const rateLimitMode =
    process.env.RATE_LIMITS === "enforce" ? "enforce" : "log";

  // Counted calls and bytes are saved every minute, and on shutdown
  const apiUsage = createApiUsage(stores);
  const bytesServed = createBytesServed(stores);
  process.once("SIGTERM", () => {
    void Promise.all([apiUsage.flush(), bytesServed.flush()]).finally(() =>
      process.exit(0),
    );
  });

  // Start server
  const serverConfig: ServerConfig = {
    env: env,
    stores,
    appData,
    auditDb,
    watchdog: rateLimitWatchdog(rateLimitMode),
    email: emailHandler,
    push: pushResult.value,
    dashboardUrl: dashboardUrl(),
    supportEmail:
      process.env.SUPPORT_EMAIL != null && process.env.SUPPORT_EMAIL !== ""
        ? process.env.SUPPORT_EMAIL
        : undefined,
    jwtPublicKey: jwtPublicKey,
    jwtPrivateKey: jwtPrivateKey,
    frontendDir: args.f,
    // Empty when the image was built without it
    version:
      process.env.APP_VERSION != null && process.env.APP_VERSION !== ""
        ? process.env.APP_VERSION
        : "VERSION_PLACEHOLDER",
    workos: workosConfig,
    devLoginSecret: devLoginSecret,
    blobStore: blobStore,
    auditLog: auditLogConfig,
    auditBlobStore: auditBlobStore,
    auditLogger: auditLogger,
    apiUsage,
    bytesServed,
    getDataLocation: async () => undefined,
  };
  server(serverConfig).listen(port, () => {
    httpLogger.info({ port }, "Bazaar server running");
  });

  if (metricsPort != null && metricsPort !== "") {
    metricsApp().listen(metricsPort, () => {
      httpLogger.info({ port: metricsPort }, "Metrics on /metrics");
    });
  }
})();
