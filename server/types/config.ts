import type { AppSelection } from "../tools/index.ts";
import type express from "express";
import type { AppData } from "../appdata/index.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { CspSources } from "../middleware/csp.ts";
import type { ShownFields } from "../utils/shown.ts";
import type { Server as SocketServer } from "socket.io";
import type { TableDB } from "../db/table/types.ts";
import type { Watchdog } from "../utils/watchdog.ts";
import type { BytesServed } from "../utils/bytes-served.ts";
import type { EnvType } from "../utils/names.ts";
import type { BlobStore } from "../blob/types.ts";
import type { AuditCategory } from "./db-records.ts";
import type { AuditLogger } from "../audit/logger.ts";
import type { ApiUsage } from "../utils/api-usage.ts";
import type {
  SendEmailOptions,
  DomainVerificationResult,
} from "../email/types.ts";

// Email handler interface
export interface EmailHandler {
  /** From address of emails users send through the email API */
  userFrom: string;
  sendBzrEmail: (
    toEmail: string,
    subject: string,
    message: string,
  ) => Promise<unknown>;
  createContact: (
    email: string,
    name: string,
    handle: string,
  ) => Promise<unknown>;
  sendUserEmail: (opts: SendEmailOptions) => Promise<void>;
  addDomain: (domain: string) => Promise<DomainVerificationResult>;
  checkDomainVerification: (
    domain: string,
  ) => Promise<DomainVerificationResult>;
  removeDomain: (domain: string) => Promise<void>;
}

export interface WorkOSConfig {
  apiKey: string;
  clientId: string;
  redirectUri: string;
}

export interface AuditLogConfig {
  /** Which categories to log. Default: ["mutation"] */
  categories: AuditCategory[];
  /** Whether to log failed operations. Default: true */
  logFailures: boolean;
  /** Internal sink retention in days. Default: 90 */
  internalRetentionDays: number;
  /** Cleanup interval in milliseconds. Default: 6 hours */
  cleanupIntervalMs: number;
  /** Offload interval in milliseconds. Default: 1 hour */
  offloadIntervalMs: number;
  /** Name of the audit database. Default: "audit" */
  auditDbName: string;
}

/** A user's sockets of an app, or only those of one of its tokens */
export interface RevokedSockets {
  userId: string;
  appId: string;
  accessToken?: string;
}

/** What a deployment adds to core's routes */
export interface Extensions {
  /** Routes at the root, before the dashboard and body parsing */
  root?(app: express.Express): void;
  /** Routers under /api/v1, before core's */
  api?(api: express.Router): void;
  /** Socket.IO middleware, after core's authentication */
  socket?(io: SocketServer): void;
  /** Sources the dashboard's CSP allows besides its own */
  csp?: CspSources;
  /** Record fields clients see besides core's */
  shown?: ShownFields;
  /** The audit category of a request to a deployment's own routes (method uppercase) */
  auditCategory?(method: string, path: string): AuditCategory | undefined;
  /**
   * Before core handles a request about an org or team, after
   * authentication (`ownerId`: its ID, or a new team's owner): may answer it
   * instead, e.g. where that owner's data is. Calls `next()` otherwise
   */
  atOwner?(
    ownerId: string,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void | Promise<void>;
  /** After core closed this server's sockets of a revoked app or token, e.g. to close them elsewhere too */
  onRevoked?(revoked: RevokedSockets): void | Promise<void>;
}

export interface ServerConfig {
  env: EnvType;
  /** The bazaar system DB's tables */
  stores: BazaarStores;
  appData: AppData;
  /** Audit log DB, when audit logging is on */
  auditDb?: TableDB;
  watchdog: Watchdog;
  email: EmailHandler;
  jwtPublicKey: string;
  jwtPrivateKey: string;
  frontendDir: string;
  version: string;
  workos?: WorkOSConfig;
  /** Enables /auth/dev-login in prod, gated by the X-Dev-Login-Secret header. */
  devLoginSecret?: string;
  /** The API URL that serves `ownerId`'s data when it isn't this server */
  getDataLocation: (opts: { ownerId: string }) => Promise<string | undefined>;
  /** This server's public API URL (asked each time), for answers that tell clients which API to use and URLs it hands out */
  publicUrl?: () => string | undefined;
  /** The dashboard's URL (`DASHBOARD_URL`), for links in emails. Emails name no link without it */
  dashboardUrl?: string;
  /** Where users ask for more (`SUPPORT_EMAIL`), named in limit errors when set */
  supportEmail?: string;
  blobStore: BlobStore;
  auditLog?: AuditLogConfig;
  auditBlobStore?: BlobStore;
  auditLogger?: AuditLogger;
  /** Counts each user's API calls. Not counted without it */
  apiUsage?: ApiUsage;
  /** Counts bytes served per user, app and owner, and checks the monthly limit. Neither without it */
  bytesServed?: BytesServed;
  /** Routes a deployment adds */
  extensions?: Extensions;
  /** Close a user's sockets on this server. Set by `server()` */
  disconnectUser?: (userId: string) => void;
  /** Close these sockets on this server. Set by `server()` */
  disconnectSockets?: (socketIds: string[]) => void;
  /** Close a user's sockets of a revoked app or token on this server. Set by `server()` */
  disconnectRevoked?: (revoked: RevokedSockets) => void | Promise<void>;
  /**
   * Close a user's sockets of app tokens a tool swapped for (its grant's,
   * of apps `apps` no longer reaches when given; no grant: every grant's) on
   * this server. Set by `server()`. Elsewhere each next event finds the
   * grant changed (routes/api.ts)
   */
  disconnectToolSockets?: (
    userId: string,
    grantId?: string,
    apps?: AppSelection,
  ) => void;
}
