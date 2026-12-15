/**
 * Whether an app token a tool swapped for still holds: its grant in use,
 * with a data scope, reaching the app. Checked on every use, so a grant
 * revoked, edited or ended any way stops its app tokens at once.
 */
import type { BazaarStores } from "../bazaar/stores.ts";
import type { ToolGrantRecord } from "../types/db-records.ts";
import { appAdmins } from "../utils/app-team.ts";
import { dataScopes, reaches } from "./index.ts";

export const toolGrantEndedMessage = "The tool's connection ended";

const ran = (d: Date | string | undefined) =>
  d == null || new Date(d).getTime() <= Date.now();

/** A grant with tokens, neither it nor its refresh token run out */
export function inUse(grant: ToolGrantRecord): boolean {
  return (
    (grant.refreshTokenHash ?? "") !== "" &&
    !ran(grant.expiresAt) &&
    !ran(grant.refreshTokenExpiresAt)
  );
}

/** Why `userId`'s app token from grant `grantId` no longer reaches `appId` */
export async function toolTokenRefusal(
  stores: BazaarStores,
  grantId: string,
  userId: string,
  appId: string,
): Promise<string | undefined> {
  const found = await stores.toolGrants.getById(grantId);
  if (!found.success) return found.error.message;
  const grant = found.value;
  if (
    grant == null ||
    grant.userId !== userId ||
    !inUse(grant) ||
    !dataScopes.some((s) => grant.scopes.includes(s)) ||
    !reaches(grant.apps, appId)
  ) {
    return toolGrantEndedMessage;
  }
  return undefined;
}

/** Whether `userId` owns or administers app `appId` (a tool's data reach) */
export async function managesAppId(
  stores: BazaarStores,
  appId: string,
  userId: string,
): Promise<boolean> {
  const app = await stores.apps.getById(appId);
  if (!app.success || app.value == null) return false;
  const admins = await appAdmins(stores, app.value);
  return admins.success && admins.value.includes(userId);
}
