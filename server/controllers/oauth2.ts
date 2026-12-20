import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
  ServerConfig,
} from "../types/index.ts";

import type OAuth2Server from "@node-oauth/oauth2-server";
import { Request, Response } from "@node-oauth/oauth2-server";
import { getErrorMessage } from "../errors/api.ts";
import { hashSecret } from "../utils/secret-hash.ts";
import {
  getProfileStatus,
  profileIncompleteBody,
} from "../middleware/profile-gate.ts";

export const getApp = function (config: ServerConfig) {
  const stores = config.stores;
  return async (req: ExpressRequest, res: ExpressResponse) => {
    const appId = req.params.appId!;

    const appResult = await stores.apps.getById(appId);
    if (!appResult.success) {
      return res
        .status(500)
        .send({ error: { message: appResult.error.message } });
    }
    const app = appResult.value;
    if (app) {
      return res.send({
        data: {
          id: app.id,
          name: app.name,
        },
      }); // TODO add redirect URIs?
    }
    return res.send({ error: { message: "Client does not exist." } });
  };
};

export const getAppAuthorization = function (config: ServerConfig) {
  const stores = config.stores;
  return async (req: ExpressRequest, res: ExpressResponse) => {
    const userId = req.user;
    const appId = req.params.appId!;

    const authorizationsResult = await stores.appAuths.of(userId!, {
      filter: { appId },
    });
    if (!authorizationsResult.success) {
      return res
        .status(500)
        .send({ error: { message: authorizationsResult.error.message } });
    }
    if (authorizationsResult.value.length > 0) {
      return res.send({
        data: authorizationsResult.value[0],
      });
    }

    return res.send({ error: { message: "No app authorization" } });
  };
};

// Throws an error if authenticateHandler fails to return user
export const authorize = (config: ServerConfig, oauth2Server: unknown) => {
  const stores = config.stores;
  return async (req: ExpressRequest, res: ExpressResponse) => {
    const userId = req.user;
    const userIp = req.ip;

    const request = new Request(req);
    const response = new Response(res);

    try {
      const code = await (oauth2Server as OAuth2Server).authorize(
        request,
        response,
        {
          authenticateHandler: {
            handle: () => {
              return {
                id: userId,
                ip: userIp,
              };
            },
          },
        },
      );

      const location = response.headers?.location;

      return res.send({
        data: code,
        redirectURL: location,
      });
    } catch (e) {
      if (
        getErrorMessage(e) ===
        "Invalid client: `redirect_uri` does not match client value"
      ) {
        const appResult = await stores.apps.getById(req.body.client_id);
        const app = appResult.success ? appResult.value : null;
        return res.send({
          error: {
            message:
              getErrorMessage(e) +
              `. Got ${req.body.redirect_uri}, valid is ${app?.redirectUris}`,
          },
        });
      }
      return res.send({
        error: { message: getErrorMessage(e) },
      });
    }
  };
};

/**
 * The user an authorization-code or refresh-token grant would issue a token
 * for, or null when the code or token is unknown (the OAuth2 library then
 * rejects the grant itself).
 */
async function grantUserId(
  stores: ServerConfig["stores"],
  body: Record<string, unknown>,
): Promise<string | null | Error> {
  if (body.grant_type === "authorization_code") {
    if (typeof body.code !== "string" || body.code === "") return null;
    const result = await stores.appAuths.byCode(body.code);
    if (!result.success) return new Error(result.error.message);
    return result.value?.userId ?? null;
  }
  if (body.grant_type === "refresh_token") {
    if (typeof body.refresh_token !== "string" || body.refresh_token === "") {
      return null;
    }
    const result = await stores.sessions.byRefreshTokenHash(
      hashSecret(body.refresh_token),
    );
    if (!result.success) return new Error(result.error.message);
    return result.value?.userId ?? null;
  }
  return null;
}

export const token = (config: ServerConfig, oauth2Server: unknown) => {
  const stores = config.stores;
  return async (req: ExpressRequest, res: ExpressResponse) => {
    // No new or refreshed app token for a user who has not finished
    // onboarding, including codes and refresh tokens issued before the check.
    const userId = await grantUserId(
      stores,
      (req.body ?? {}) as Record<string, unknown>,
    );
    if (userId instanceof Error) {
      return res.status(500).send({ error: { message: userId.message } });
    }
    if (userId != null) {
      const status = await getProfileStatus(stores, userId);
      if (status instanceof Error) {
        return res.status(500).send({ error: { message: status.message } });
      }
      if (status === "incomplete") {
        return res.status(403).send({ error: profileIncompleteBody });
      }
    }

    const request = new Request(req);
    const response = new Response(res);

    try {
      const token = await (oauth2Server as OAuth2Server).token(
        request,
        response,
        {
          requireClientAuthentication: {
            // whether client needs to provide client_secret
            authorization_code: false,
            refresh_token: false,
          },
        },
      );

      const body = {
        access_token: token.accessToken,
        refresh_token: token.refreshToken,
        // The API the app talks to with the token, when it isn't the one it asked
        ...(config.publicUrl?.() != null && { api_uri: config.publicUrl() }),
        /**
         * expires_in
         *
         * The [oauth2-client]{@link https://github.com/badgateway/oauth2-client} used in the SDK (and the OAuth2 spec, as far as I can see) expects the token response body to optionally contain an `expires_in` property {@link https://github.com/badgateway/oauth2-client/blob/dc075038663cfe346e70c91ee4c81fccb185e65a/src/client.ts#L360}. However, our Token does not contain an equivalent property. The closest matching property is `accessTokenExpiresAt`.
         *
         * Intentionally exclude `expires_in` for now.
         */
      };
      return res.send(body);
    } catch (e) {
      return res.status(500).send({
        error: { message: getErrorMessage(e) },
      });
    }
  };
};
