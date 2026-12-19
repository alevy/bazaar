/**
 * The app tokens tools swapped for (`sessions` with `toolGrantId`): ended
 * with their grant, their sockets closed wherever they are.
 */
import type { SessionRecord } from "../types/db-records.ts";
import type { ServerConfig } from "../types/config.ts";
import { ok, type Result } from "../types/result.ts";
import { closeRevoked } from "../utils/revoked.ts";
import { reaches, type AppSelection } from "./index.ts";

/**
 * Delete the app tokens of `userId`'s grant (no `grantId`: of every grant)
 * and close their sockets; with `apps`, only those of apps it doesn't reach.
 * After the grant is ended or changed, so none can connect again.
 */
export async function endAppTokens(
  config: ServerConfig,
  userId: string,
  { grantId, apps }: { grantId?: string; apps?: AppSelection } = {},
): Promise<Result<void, { message: string }>> {
  const { sessions } = config.stores;
  const found = await sessions.of(
    userId,
    grantId != null ? { filter: { toolGrantId: grantId } } : undefined,
  );
  if (!found.success) return found;
  const ended = found.value.filter(
    (s: SessionRecord) =>
      s.toolGrantId != null && (apps == null || !reaches(apps, s.appId)),
  );
  if (ended.length === 0) return ok(undefined);
  const deleted = await sessions.deleteOf(userId, {
    id: { $in: ended.map((s) => s.id) },
  });
  // Close them even if their rows stay: the grant no longer allows them
  await Promise.all(
    ended.map((s) =>
      closeRevoked(config, {
        userId,
        appId: s.appId,
        accessToken: s.accessToken,
      }),
    ),
  );
  return deleted.success ? ok(undefined) : deleted;
}
