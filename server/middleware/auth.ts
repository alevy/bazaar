import { ErrorTypes } from "../errors/api.ts";
import { createPublicKey } from "node:crypto";
import jwt from "jsonwebtoken";
import { Request, Response } from "@node-oauth/oauth2-server";
import type { AppData } from "../appdata/index.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import type {
  ServerConfig,
  Request as ExpressRequest,
  Response as ExpressResponse,
  NextFunction,
  BazaarSocket,
} from "../types/index.ts";
import type { Socket } from "socket.io";
import type OAuth2Server from "@node-oauth/oauth2-server";
import { isProfileComplete } from "../utils/profile.ts";
import {
  hashSecret,
  isToolToken,
  reaches,
  toolAppMessage,
  toolDataMessage,
  type identity,
  type ToolScope,
} from "../tools/index.ts";
import { managesAppId, toolTokenRefusal } from "../tools/grant-check.ts";
import {
  getProfileStatus,
  profileIncompleteBody,
  profileIncompleteSocketError,
} from "./profile-gate.ts";
/*
 * Express middleware
 */

/** Verified tokens a key keeps, at most */
const MAX_VERIFIED = 10_000;
const verifiers = new Map<string, (token: string) => jwt.JwtPayload>();

/**
 * Verifies JWTs signed with this key. RSA-4096 verification dominates a REST
 * request: a token verified once is trusted until it expires. Logins are
 * revoked by the user's `tokenVersion`, checked in `authenticate`.
 */
export function jwtVerifier(
  publicKeyPem: string,
): (token: string) => jwt.JwtPayload {
  const known = verifiers.get(publicKeyPem);
  if (known != null) return known;
  const key = createPublicKey(publicKeyPem);
  const verified = new Map<string, jwt.JwtPayload>();
  const verify = (token: string) => {
    const hit = verified.get(token);
    if (hit != null && hit.exp! * 1000 > Date.now()) return hit;
    const payload = jwt.verify(token, key) as jwt.JwtPayload;
    if (payload.exp != null) {
      if (verified.size >= MAX_VERIFIED) verified.clear();
      verified.set(token, payload);
    }
    return payload;
  };
  verifiers.set(publicKeyPem, verify);
  return verify;
}

export type AuthenticateOptions = {
  /**
   * Let a user who has not finished onboarding through. Only routes they need
   * to finish their own profile set this (see profile-gate.ts).
   */
  allowIncompleteProfile?: boolean;
  /**
   * Let tool tokens (tools/index.ts) through when they hold this scope (a
   * list: any of them), and, on a route with `:appId`, reach that app;
   * `identity`: any tool token. Unset: the route refuses tool tokens.
   */
  tool?: ToolScope | ToolScope[] | typeof identity;
};

export const toolRefusedMessage = "This route does not take tool tokens";
export const toolTokenInvalidMessage = "Tool token invalid or expired";

/** Write a grant's last use at most this often */
const LAST_USED_MS = 60_000;

export const loggedOutMessage = "Logged out. Log in again.";

export const authenticate = function (
  config: ServerConfig,
  options: AuthenticateOptions = {},
) {
  const stores = config.stores;
  const verify = jwtVerifier(config.jwtPublicKey);
  return async function (
    req: ExpressRequest,
    res: ExpressResponse,
    next: NextFunction,
  ) {
    if (req.headers != null) {
      if (
        req.headers.authorization != null &&
        req.headers.authorization !== ""
      ) {
        const parts = req.headers.authorization.split(" ");
        if (
          parts.length === 2 &&
          parts[0] === "Bearer" &&
          isToolToken(parts[1]!)
        ) {
          await authenticateTool(parts[1]!, options, stores, req, res, next);
          return;
        }
        if (parts.length === 2 && parts[0] === "Bearer") {
          try {
            const payload = verify(parts[1]!);
            // Signed with the same key, but no login (utils/file-url.ts)
            if (typeof payload.sub !== "string") {
              res.status(401).json({ message: "Not a login token" });
              return;
            }
            const userResult = await stores.users.account(payload.sub);
            if (!userResult.success || !userResult.value) {
              res.status(401).json({ message: "User does not exist" });
              return;
            }
            // Logged out everywhere since. No `ver`: issued before versions
            if ((payload.ver ?? 0) !== (userResult.value.tokenVersion ?? 0)) {
              res.status(401).json({ message: loggedOutMessage });
              return;
            }
            if (
              options.allowIncompleteProfile !== true &&
              !isProfileComplete(userResult.value)
            ) {
              res.status(403).json(profileIncompleteBody);
              return;
            }
            req["user"] = payload.sub as string;
            next();
            return;
          } catch (err) {
            res.status(401).json({ message: "Failed to verify JWT:", err });
            return;
          }
        }
      }
    }
    return res.status(401).json({ message: "Cannot find JWT in header" });
  };
};

/** A tool token: its grant's user, if the route takes it and its scopes do */
async function authenticateTool(
  token: string,
  options: AuthenticateOptions,
  stores: BazaarStores,
  req: ExpressRequest,
  res: ExpressResponse,
  next: NextFunction,
): Promise<void> {
  if (options.tool == null) {
    res.status(403).json({ message: toolRefusedMessage });
    return;
  }
  const found = await stores.toolGrants.byHash(
    "accessTokenHash",
    hashSecret(token),
  );
  if (!found.success) {
    res.status(500).json({ message: found.error.message });
    return;
  }
  const grant = found.value;
  const now = Date.now();
  if (
    grant == null ||
    grant.accessTokenExpiresAt == null ||
    new Date(grant.accessTokenExpiresAt).getTime() <= now
  ) {
    res.status(401).json({ message: toolTokenInvalidMessage });
    return;
  }
  const needs = options.tool === "identity" ? [] : [options.tool].flat();
  if (needs.length > 0 && !needs.some((s) => grant.scopes.includes(s))) {
    res.status(403).json({
      message: `This tool token lacks the ${needs.join(" or ")} scope`,
    });
    return;
  }
  const appId = req.params?.appId;
  if (appId != null && !reaches(grant.apps, appId)) {
    res.status(403).json({ message: toolAppMessage(appId) });
    return;
  }
  const userResult = await stores.users.account(grant.userId);
  if (!userResult.success || !userResult.value) {
    res.status(401).json({ message: "User does not exist" });
    return;
  }
  if (
    options.allowIncompleteProfile !== true &&
    !isProfileComplete(userResult.value)
  ) {
    res.status(403).json(profileIncompleteBody);
    return;
  }
  if (
    grant.lastUsedAt == null ||
    now - new Date(grant.lastUsedAt).getTime() >= LAST_USED_MS
  ) {
    void stores.toolGrants.update({
      id: grant.id,
      userId: grant.userId,
      lastUsedAt: new Date(now),
      lastUsedIp: req.ip,
    });
  }
  req["user"] = grant.userId;
  req["tokenId"] = grant.id;
  req["toolGrant"] = grant;
  next();
}

/*
 * Socket.IO middleware
 */

/** The connection failed on our side, not because of who is connecting. */
function serverSocketError(message: string) {
  const error = new Error(message) as Error & { data: { type: number } };
  error.data = { type: ErrorTypes.Unspecified };
  return error;
}

export const authenticateSocket = (
  oauth2Server: OAuth2Server,
  stores: BazaarStores,
  appData: AppData,
  getDbName: (userId: string, appId: string) => string,
) => {
  return async (socket: Socket, next: (err?: Error) => void) => {
    const token = (socket.handshake.auth as Record<string, string>).token;

    if (token == null || token === "") {
      return next(new Error("No token provided"));
    }

    const req = new Request({
      method: "GET",
      query: {},
      headers: { authorization: "Bearer " + token },
    });
    const resp = new Response();

    let session;
    try {
      session = await oauth2Server.authenticate(req, resp);
    } catch (e) {
      // The token is fine as far as anyone knows: the SDK tries again
      if ((e as { code?: number }).code === 503) {
        return next(serverSocketError(String(e)));
      }
      return next(new Error(String(e)));
    }

    // A tool's app token: its grant still reaches an app the user manages
    const toolGrantId = (session as { toolGrantId?: string }).toolGrantId;
    if (toolGrantId != null) {
      const refusal =
        (await toolTokenRefusal(
          stores,
          toolGrantId,
          session.user.id,
          session.client.id,
        )) ??
        ((await managesAppId(stores, session.client.id, session.user.id))
          ? undefined
          : toolDataMessage);
      if (refusal != null) return next(new Error(refusal));
    }

    // An app token for a user who has not finished onboarding (issued before
    // authorize checked profiles) stops working here, before any DB exists.
    const status = await getProfileStatus(stores, session.user.id);
    if (status instanceof Error) return next(serverSocketError(status.message));
    if (status === "missing") return next(new Error("User does not exist"));
    if (status === "incomplete") return next(profileIncompleteSocketError());

    // Acquire user's own app CollectionDB (auto-creates if owner). One this
    // server doesn't keep isn't needed to connect for others' DBs.
    const dbName = getDbName(session.user.id, session.client.id);
    const acqResult = await appData.acquire(dbName, socket.id, {
      createFor: session.user.id,
    });
    if (
      !acqResult.success &&
      acqResult.error.type !== ErrorTypes.DatabaseDoesNotExist
    ) {
      return next(serverSocketError(acqResult.error.message));
    }

    // Provide necessary info for API
    const s = socket as BazaarSocket;
    s.userId = session.user.id;
    s.appId = session.client.id;
    s.scope = Array.isArray(session.scope)
      ? session.scope
      : String(session.scope).split(" ");
    s.accessTokenExpiresAt = session.accessTokenExpiresAt ?? new Date();
    if (toolGrantId != null) {
      s.toolGrantId = toolGrantId;
      s.readOnly = (session as { readOnly?: boolean }).readOnly === true;
    }

    // For tracking subscription cursors and acquired DBs
    (socket as BazaarSocket).changefeeds = {};
    (socket as BazaarSocket).acquiredDBs = new Set();

    next();
  };
};
