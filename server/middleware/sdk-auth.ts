import { Request, Response } from "@node-oauth/oauth2-server";
import type OAuth2Server from "@node-oauth/oauth2-server";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
  NextFunction,
  ServerConfig,
} from "../types/index.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import { fileClaims, type FileUrlClaims } from "../utils/file-url.ts";
import { jwtVerifier } from "./auth.ts";
import { getProfileStatus, profileIncompleteBody } from "./profile-gate.ts";

/** Sets req.user and req.appId, unless the user can't make requests. */
async function admit(
  stores: BazaarStores,
  userId: string,
  appId: string,
  req: ExpressRequest,
  res: ExpressResponse,
  next: NextFunction,
) {
  const status = await getProfileStatus(stores, userId);
  if (status instanceof Error) {
    res.status(500).json({ message: status.message });
    return;
  }
  if (status === "missing") {
    res.status(401).json({ message: "User does not exist" });
    return;
  }
  if (status === "incomplete") {
    res.status(403).json(profileIncompleteBody);
    return;
  }

  req["user"] = userId;
  (req as ExpressRequest & { appId: string }).appId = appId;

  next();
}

/**
 * Express middleware for SDK REST endpoints.
 * Authenticates using OAuth2 access tokens (same as Socket.IO)
 * and sets req.userId and req.appId on the request.
 */
export const authenticateSdkRequest = function (
  config: ServerConfig,
  oauth2Server: OAuth2Server,
) {
  return async function (
    req: ExpressRequest,
    res: ExpressResponse,
    next: NextFunction,
  ) {
    const oauthReq = new Request({
      method: req.method,
      query: {},
      headers: { authorization: req.headers.authorization ?? "" },
    });
    const oauthResp = new Response();

    let session;
    try {
      session = await oauth2Server.authenticate(oauthReq, oauthResp);
    } catch (_e) {
      res.status(401).json({ message: "Invalid or expired OAuth2 token" });
      return;
    }

    // A tool's app token reaches the socket API only (tools/events.ts)
    if ((session as { toolGrantId?: string }).toolGrantId != null) {
      res.status(403).json({ message: toolSdkRestMessage });
      return;
    }

    await admit(
      config.stores,
      session.user.id,
      session.client.id,
      req,
      res,
      next,
    );
  };
};

export const toolSdkRestMessage = "Tool tokens reach the socket API only";

/**
 * For a file's GET: the token of its URL (`files.getUrl`) in place of the
 * Authorization header, which wins when both are sent. Only that file and
 * owner, and only while the user still has the app. What the user may read
 * is the handler's normal permission check, on every request.
 */
export const authenticateFileRequest = function (
  config: ServerConfig,
  oauth2Server: OAuth2Server,
) {
  const stores = config.stores;
  const byHeader = authenticateSdkRequest(config, oauth2Server);
  const verify = jwtVerifier(config.jwtPublicKey);
  return async function (
    req: ExpressRequest,
    res: ExpressResponse,
    next: NextFunction,
  ) {
    const token = req.query.token;
    if (
      req.method !== "GET" ||
      typeof token !== "string" ||
      (req.headers.authorization ?? "") !== ""
    ) {
      await byHeader(req, res, next);
      return;
    }

    let claims: FileUrlClaims | null = null;
    try {
      claims = fileClaims(verify(token));
    } catch (_e) {
      // Answered below
    }
    if (claims == null) {
      res.status(401).json({ message: "Invalid or expired file URL" });
      return;
    }
    if (
      claims.file !== req.params.fileId ||
      claims.owner !== req.query.ownerId
    ) {
      res.status(403).json({ message: "This URL is for another file" });
      return;
    }

    const auths = await stores.appAuths.of(claims.user, {
      filter: { appId: claims.app },
    });
    if (!auths.success) {
      res.status(500).json({ message: auths.error.message });
      return;
    }
    if (auths.value.length === 0) {
      res.status(401).json({ message: "The app no longer has access" });
      return;
    }

    await admit(stores, claims.user, claims.app, req, res, next);
  };
};
