/** A device's push subscription, as the browser's `PushSubscription.toJSON()` gives it */
export interface PushTarget {
  endpoint: string;
  /** The device's P-256 public key, base64url */
  p256dh: string;
  /** The device's auth secret, base64url */
  auth: string;
}

export type PushResult =
  | { status: "sent" }
  /** The subscription no longer exists: forget it */
  | { status: "gone" }
  | { status: "failed"; detail: string };

/** Sends Web Push messages */
export interface PushSender {
  /** The VAPID public key browsers subscribe with, base64url */
  publicKey: string;
  send(target: PushTarget, payload: string): Promise<PushResult>;
}
