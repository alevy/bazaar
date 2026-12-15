import { closeRevoked } from "../utils/revoked.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";

export const listAppAuthorizations = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const authorizations = sendResult(res, await stores.appAuths.of(userId));
    if (authorizations === null) return;
    const usage = sendResult(res, await stores.apiUsage.of(userId));
    if (usage === null) return;

    // Latest call per app; rows from before `lastAt` count from their month
    const lastUsed = new Map<string, number>();
    for (const row of usage) {
      const at = new Date(row.lastAt ?? `${row.month}-01T00:00:00Z`).getTime();
      if (at > (lastUsed.get(row.appId) ?? 0)) lastUsed.set(row.appId, at);
    }

    const authorizationInfos = await Promise.all(
      authorizations.map(async (a) => {
        const appResult = await stores.apps.getById(a.appId);
        const app = appResult.success ? appResult.value : null;

        const {
          authorizationCode: _authorizationCode,
          codeChallenge: _codeChallenge,
          codeChallengeMethod: _codeChallengeMethod,
          ...safe
        } = a;

        if (!app) {
          return {
            ...safe,
            error: "App does not exist",
          };
        }

        return {
          ...safe,
          appName: app.name,
          appUrl: app.url,
          appIconUrl: app.listing?.iconUrl,
          appDeleted: !!app.deletedAt,
          lastUsedAt: lastUsed.has(a.appId)
            ? new Date(lastUsed.get(a.appId)!)
            : undefined,
        };
      }),
    );

    res.send(authorizationInfos);
  },
);

export const deleteAppAuthorizations = createRestHandler(
  {},
  async ({ userId, config, stores, req, res }) => {
    const authId = req.params.authorizationId!;

    const authorization = sendResultOr404(
      res,
      await stores.appAuths.getById(authId),
      "App authorization does not exist",
    );
    if (authorization === null) return;

    if (userId !== authorization.userId) {
      res
        .status(400)
        .send({ message: "You do not own this app authorization" });
      return;
    }

    // Delete all associated sessions
    if (
      sendResult(
        res,
        await stores.sessions.deleteOf(userId, {
          appId: authorization.appId,
        }),
      ) === null
    )
      return;
    // Its pushes stop with it
    if (
      sendResult(
        res,
        await stores.pushSubscriptions.deleteOf(userId, {
          appId: authorization.appId,
        }),
      ) === null
    )
      return;
    if (sendResult(res, await stores.appAuths.delete(authorization)) === null)
      return;
    await closeRevoked(config, { userId, appId: authorization.appId });

    res.status(200).send({ id: authId });
  },
);
