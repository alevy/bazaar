import type { BazaarStores } from "../bazaar/stores.ts";

/**
 * Whether `userId` blocked `senderId`: then they get none of their
 * notifications. A failed lookup counts as yes.
 */
export async function blocked(
  stores: BazaarStores,
  userId: string,
  senderId: string,
): Promise<boolean> {
  const rows = await stores.blockedUsers.of(userId, {
    filter: { blockedId: senderId },
  });
  return !rows.success || rows.value.length > 0;
}
