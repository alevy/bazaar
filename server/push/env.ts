import { err, ok, type Result } from "../types/result.ts";
import type { PushSender } from "./types.ts";
import { createWebPushSender } from "./webpush.ts";

const set = (value: string | undefined): value is string =>
  value != null && value !== "";

const names = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];

/**
 * The push sender of `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url)
 * and `VAPID_SUBJECT` (`mailto:` or `https:` URL). None set: no push. Errs
 * with what's missing when only some are.
 */
export function pushFromEnv(
  env: NodeJS.ProcessEnv,
): Result<PushSender | undefined, string> {
  const missing = names.filter((name) => !set(env[name]));
  if (missing.length === names.length) return ok(undefined);
  if (missing.length > 0) {
    return err(`Please specify ${missing.join(", ")} for push notifications`);
  }
  return ok(
    createWebPushSender({
      publicKey: env.VAPID_PUBLIC_KEY!,
      privateKey: env.VAPID_PRIVATE_KEY!,
      subject: env.VAPID_SUBJECT!,
    }),
  );
}
