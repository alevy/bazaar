import type { BazaarStores } from "../bazaar/stores.ts";
import type { ApiError } from "../types/api.ts";
import { ok, err, type Result } from "../types/result.ts";
import { dbErrorToApiError } from "../errors/api.ts";

/**
 * Whether `recipientId` knows `senderId`: they are the sender, a contact who
 * trusts the sender, or in a team or org with the sender
 */
export async function knows(
  stores: BazaarStores,
  senderId: string,
  recipientId: string,
): Promise<Result<boolean, ApiError>> {
  if (recipientId === senderId) return ok(true);
  const teams = await stores.teams.memberOf(senderId);
  if (!teams.success) {
    return err(dbErrorToApiError(teams.error, "Error looking up teams"));
  }
  if (
    teams.value.some((t) => [...t.admins, ...t.members].includes(recipientId))
  )
    return ok(true);
  const contact = await stores.contacts.between(senderId, recipientId);
  if (!contact.success) {
    return err(dbErrorToApiError(contact.error, "Error looking up contact"));
  }
  return ok(contact.value?.connected === true);
}

/**
 * Of `recipientIds`, the ones `senderId` may not email through `appId`.
 * A recipient is related, so may be emailed, when they are the sender, a
 * contact who trusts the sender, in a team or org with the sender, or a user
 * of the app.
 */
export async function unrelated(
  stores: BazaarStores,
  senderId: string,
  appId: string,
  recipientIds: string[],
): Promise<Result<string[], ApiError>> {
  const teams = await stores.teams.memberOf(senderId);
  if (!teams.success) {
    return err(dbErrorToApiError(teams.error, "Error looking up teams"));
  }
  const teammates = new Set(
    teams.value.flatMap((t) => [...t.admins, ...t.members]),
  );

  const out: string[] = [];
  for (const id of recipientIds) {
    if (id === senderId || teammates.has(id)) continue;
    const contact = await stores.contacts.between(senderId, id);
    if (!contact.success) {
      return err(dbErrorToApiError(contact.error, "Error looking up contact"));
    }
    if (contact.value?.connected === true) continue;
    const auths = await stores.appAuths.of(id, { filter: { appId } });
    if (!auths.success) {
      return err(dbErrorToApiError(auths.error, "Error looking up app users"));
    }
    if (auths.value.length > 0) continue;
    out.push(id);
  }
  return ok(out);
}
