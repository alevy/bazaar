import { closeRevoked } from "../utils/revoked.ts";
import {
  createRestHandler,
  sendResult,
  sendResultOr404,
} from "./handler-factory.ts";

export const listSessions = createRestHandler(
  {},
  async ({ userId, stores, res }) => {
    const sessions = sendResult(res, await stores.sessions.of(userId));
    if (sessions === null) return;

    const sessionInfos = await Promise.all(
      sessions.map(async (session) => {
        const {
          accessToken: _accessToken,
          refreshToken: _refreshToken,
          ...safe
        } = session;

        const appResult = await stores.apps.getById(session.appId);
        const app = appResult.success ? appResult.value : null;
        if (!app) return safe;

        return {
          ...safe,
          appUrl: app.url,
        };
      }),
    );

    res.send(sessionInfos);
  },
);

export const deleteSessions = createRestHandler(
  {},
  async ({ userId, config, stores, req, res }) => {
    const sessionId = req.params.sessionId!;

    const session = sendResultOr404(
      res,
      await stores.sessions.getById(sessionId),
      "Session does not exist",
    );
    if (session === null) return;

    if (userId !== session.userId) {
      res.status(400).send({ message: "You do not own this session" });
      return;
    }

    // Pushes to its device stop with it. First: a failure can be tried again
    if (
      sendResult(
        res,
        await stores.pushSubscriptions.deleteOf(userId, { sessionId }),
      ) === null
    )
      return;
    if (sendResult(res, await stores.sessions.delete(session)) === null) return;
    await closeRevoked(config, {
      userId,
      appId: session.appId,
      accessToken: session.accessToken,
    });

    res.status(200).send({ id: sessionId });
  },
);
