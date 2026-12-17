import { err, ok, type Result } from "../types/result.ts";
import type { PushSender } from "./types.ts";
import { createWebPushSender, isVapidPair } from "./webpush.ts";

const set = (value: string | undefined): value is string =>
  value != null && value !== "";

const names = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];

/** Push services refuse a push without a contact they can use */
function isContact(subject: string): boolean {
  if (/^mailto:[^@\s<>]+@[^@\s<>]+$/.test(subject)) return true;
  return URL.canParse(subject) && new URL(subject).protocol === "https:";
}

/**
 * The push sender of `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url)
 * and `VAPID_SUBJECT` (`mailto:` or `https:` URL). None set: no push. Errs
 * with what's missing when only some are, or what can't work.
 */
export function pushFromEnv(
  env: NodeJS.ProcessEnv,
): Result<PushSender | undefined, string> {
  const missing = names.filter((name) => !set(env[name]));
  if (missing.length === names.length) return ok(undefined);
  if (missing.length > 0) {
    return err(`Please specify ${missing.join(", ")} for push notifications`);
  }
  const keys = {
    publicKey: env.VAPID_PUBLIC_KEY!,
    privateKey: env.VAPID_PRIVATE_KEY!,
    subject: env.VAPID_SUBJECT!,
  };
  if (!isVapidPair(keys)) {
    return err(
      "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY aren't a P-256 key pair (base64url)",
    );
  }
  if (!isContact(keys.subject)) {
    return err("VAPID_SUBJECT must be a mailto: address or an https: URL");
  }
  return ok(createWebPushSender(keys));
}
