// See https://oauth2-server.readthedocs.io/en/latest/model/spec.html

import debug from "debug";

import { debugPrefix } from "../utils/names.ts";
import { hashSecret } from "../utils/secret-hash.ts";
import type { AppStore, AppAuthStore, SessionStore } from "../bazaar/types.ts";
import type { SessionRecord } from "../types/db-records.ts";

const debugOauth = debug(debugPrefix + "oauth");

interface OAuthClient {
  id: string;
  redirectUris: string[];
  grants: string[];
}

interface OAuthUser {
  id: string;
  ip?: string;
}

interface OAuthCode {
  authorizationCode: string;
  expiresAt: Date;
  redirectUri: string;
  scope: string[];
  codeChallenge?: string | null;
  codeChallengeMethod?: string | null;
}

interface OAuthToken {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  scope: string[];
  id?: string;
}

const DAY_MS = 24 * 60 * 60_000;

/** Unused this long, an app login ends; each use starts it again */
export function sessionIdleMs(prod: boolean): number {
  return prod ? 30 * DAY_MS : DAY_MS;
}

/** How often a login in use is written, at most: daily in production */
export const touchStepMs = (idleMs: number) => idleMs / 30;

/**
 * The login was just used: it ends `idleMs` from now, written once due
 * (`touchStepMs`). A tool's app token never slides: it ends with its
 * grant's short life.
 */
export function touchSession(
  sessions: SessionStore,
  session: Pick<
    SessionRecord,
    "id" | "userId" | "accessTokenExpiresAt" | "toolGrantId"
  >,
  idleMs: number,
): Date | undefined {
  if (session.toolGrantId != null || session.accessTokenExpiresAt == null) {
    return undefined;
  }
  const now = Date.now();
  const ends = new Date(session.accessTokenExpiresAt).getTime();
  if (ends <= now || ends - now > idleMs - touchStepMs(idleMs)) {
    return undefined;
  }
  const accessTokenExpiresAt = new Date(now + idleMs);
  void sessions.update({
    id: session.id,
    userId: session.userId,
    accessTokenExpiresAt,
  });
  return accessTokenExpiresAt;
}

export const model = (
  stores: {
    apps: AppStore;
    appAuths: AppAuthStore;
    sessions: SessionStore;
  },
  idleMs: number,
) => {
  return {
    /**
     * Get an OAuth client object. We build it from the app's information. Return false if not found.
     * Required for authorization and getting a token
     */
    getClient: async (clientId: string): Promise<OAuthClient | false> => {
      const appResult = await stores.apps.getById(clientId);
      if (!appResult.success) return false;
      const app = appResult.value;
      if (app) {
        debugOauth("getClient - app: " + app);
        return {
          id: app.id,
          redirectUris: app.redirectUris,
          grants: ["authorization_code", "refresh_token"],
        };
      }
      return false;
    },

    /**
     * Exact match, except one trailing slash may differ:
     * `https://app.example.com` and `https://app.example.com/` are the same app.
     * Required for authorization
     */
    validateRedirectUri: async (redirectUri: string, client: OAuthClient) => {
      // Drops the slash ending the path, before any query or fragment
      const strip = (uri: string) => uri.replace(/\/?([?#].*)?$/, "$1");
      return client.redirectUris.some(
        (uri) => strip(uri) === strip(redirectUri),
      );
    },

    /**
     * Save a generated authorization code to the CollectionDB
     * Required for authorization
     */
    saveAuthorizationCode: async (
      code: OAuthCode,
      client: OAuthClient,
      user: OAuthUser,
    ) => {
      debugOauth("save auth code - user:", user);
      const authsResult = await stores.appAuths.of(user.id, {
        filter: { appId: client.id },
      });
      if (!authsResult.success) {
        throw new Error(
          "Failed to look up authorization: " + authsResult.error.message,
        );
      }
      if (authsResult.value.length > 0) {
        const auth = authsResult.value[0]!;
        auth.userIp = user.ip;
        auth.authorizationCode = code.authorizationCode;
        auth.expiresAt = code.expiresAt;
        auth.redirectUri = code.redirectUri;
        auth.scope = code.scope;
        auth.codeChallenge = code.codeChallenge ?? undefined;
        auth.codeChallengeMethod = code.codeChallengeMethod ?? undefined;
        const updateResult = await stores.appAuths.update(auth);
        if (!updateResult.success) {
          throw new Error(
            "Failed to update authorization: " + updateResult.error.message,
          );
        }
      } else {
        const insertResult = await stores.appAuths.insert({
          userId: user.id,
          userIp: user.ip,
          appId: client.id,
          authorizationCode: code.authorizationCode,
          expiresAt: code.expiresAt,
          redirectUri: code.redirectUri,
          scope: code.scope,
          codeChallenge: code.codeChallenge ?? undefined,
          codeChallengeMethod: code.codeChallengeMethod ?? undefined,
        });
        if (!insertResult.success) {
          throw new Error(
            "Failed to save authorization code: " + insertResult.error.message,
          );
        }
      }

      return {
        user: user,
        client: client,
        authorizationCode: code.authorizationCode,
        expiresAt: code.expiresAt,
        redirectUri: code.redirectUri,
        scope: code.scope,
        codeChallenge: code.codeChallenge ?? undefined,
        codeChallengeMethod: code.codeChallengeMethod ?? undefined,
      };
    },

    /**
     * Fetch an authorization code from the CollectionDB
     * Required for getting token
     */
    getAuthorizationCode: async (authorizationCode: string) => {
      const authResult = await stores.appAuths.byCode(authorizationCode);
      if (!authResult.success) return false;
      debugOauth("get auth code - user:", authResult.value?.userId);
      if (authResult.value != null) {
        const auth = authResult.value;
        return {
          user: { id: auth.userId, ip: auth.userIp! },
          client: { id: auth.appId },
          authorizationCode: auth.authorizationCode!,
          expiresAt: new Date(auth.expiresAt!),
          redirectUri: auth.redirectUri!,
          scope: auth.scope!,
          codeChallenge: auth.codeChallenge ?? null,
          codeChallengeMethod: auth.codeChallengeMethod ?? null,
        };
      }

      return false;
    },

    /**
     * Delete an authorization code
     * Required for getting token
     */
    revokeAuthorizationCode: async (code: { authorizationCode: string }) => {
      const authResult = await stores.appAuths.byCode(code.authorizationCode);
      if (!authResult.success) return false;
      if (authResult.value != null) {
        // null clears a column; the store leaves undefined fields unchanged
        const updateResult = await stores.appAuths.update({
          id: authResult.value.id,
          userId: authResult.value.userId,
          userIp: null,
          authorizationCode: null,
          expiresAt: null,
          redirectUri: null,
          codeChallenge: null,
          codeChallengeMethod: null,
        });
        if (!updateResult.success) {
          throw new Error(
            "Failed to revoke authorization code: " +
              updateResult.error.message,
          );
        }
        return true;
      }

      return false;
    },

    /**
     * Save session token to CollectionDB
     * Required for getting token and refreshing token
     */
    saveToken: async (
      token: OAuthToken,
      client: OAuthClient,
      user: OAuthUser,
    ) => {
      debugOauth("save token - user:", user);
      const insertResult = await stores.sessions.insert({
        userId: user.id,
        userIp: user.ip,
        appId: client.id,
        accessTokenHash: hashSecret(token.accessToken),
        accessTokenExpiresAt: token.accessTokenExpiresAt,
        refreshTokenHash:
          token.refreshToken != null
            ? hashSecret(token.refreshToken)
            : undefined,
        refreshTokenExpiresAt: token.refreshTokenExpiresAt,
        scope: token.scope,
        created: new Date(),
      });
      if (!insertResult.success) {
        throw new Error("Failed to save token: " + insertResult.error.message);
      }
      return {
        user: user,
        client: client,
        accessToken: token.accessToken,
        accessTokenExpiresAt: token.accessTokenExpiresAt,
        refreshToken: token.refreshToken,
        refreshTokenExpiresAt: token.refreshTokenExpiresAt,
        scope: token.scope,
      };
    },

    /**
     * Get an session token by its access token from the CollectionDB
     * Required for authentication
     */
    getAccessToken: async (accessToken: string) => {
      // Wherever it was issued
      const sessionResult = await stores.sessions.byAccessTokenHash(
        hashSecret(accessToken),
      );
      if (!sessionResult.success || sessionResult.value == null) return false;
      const session = sessionResult.value;
      const extended = touchSession(stores.sessions, session, idleMs);
      return {
        sessionId: session.id,
        user: { id: session.userId },
        client: { id: session.appId },
        accessToken,
        accessTokenExpiresAt:
          extended ?? new Date(session.accessTokenExpiresAt!),
        scope: session.scope!,
        // A tool's (controllers/tools.ts toolAppToken): checked on each use
        ...(session.toolGrantId != null && {
          toolGrantId: session.toolGrantId,
          readOnly: session.readOnly === true,
        }),
      };
    },

    /**
     * Verify the token actually has the desired scope
     * Required for authentication
     */
    verifyScope: async (token: { scope?: string }, scope: string) => {
      debugOauth("verify scope", scope);
      if (!scope) {
        // No scope requested
        return true;
      }

      if (token.scope == null || token.scope === "") {
        // No scope available
        return false;
      }
      const requestedScopes = scope.split(" ");
      const authorizedScopes = token.scope.split(" ");
      return requestedScopes.every(
        (s: string) => authorizedScopes.indexOf(s) >= 0,
      );
    },

    /**
     * Get a session token by its refresh token from the CollectionDB
     * Required for refreshing a token
     */
    getRefreshToken: async (refreshToken: string) => {
      const sessionResult = await stores.sessions.byRefreshTokenHash(
        hashSecret(refreshToken),
      );
      if (!sessionResult.success) return false;
      if (sessionResult.value != null) {
        const session = sessionResult.value;
        return {
          id: session.id, // Used to simplify revokeToken
          user: { id: session.userId },
          client: { id: session.appId },
          refreshToken,
          refreshTokenExpiresAt: new Date(session.refreshTokenExpiresAt!),
          scope: session.scope!,
        };
      }
      return false;
    },

    /**
     * Delete a token from the CollectionDB
     * Required for refreshing a token
     */
    revokeToken: async (token: { id: string; user: { id: string } }) => {
      const deleteResult = await stores.sessions.delete({
        id: token.id,
        userId: token.user.id,
      });
      if (!deleteResult.success) {
        throw new Error(
          "Failed to revoke token: " + deleteResult.error.message,
        );
      }
      // getRefreshToken just loaded this session, so success is enough.
      // Returning false makes the library reject the refresh.
      return true;
    },
  };
};
