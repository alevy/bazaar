import Joi from "joi";
import { ErrorTypes, dbErrorToApiError } from "../errors/api.ts";
import { createBazaarHandler } from "./handler-factory.ts";
import type {
  PushSubscribePayload,
  PushUnsubscribePayload,
} from "../types/payloads.ts";
import type { BazaarSocket } from "../types/index.ts";
import type { ServerConfig } from "../types/config.ts";
import type { ApiCallback } from "../types/api.ts";
import type { PushSender } from "../push/types.ts";

/**
 * Hosts of the browsers' push services. Bazaar posts only there, so an
 * endpoint can't point it at anything else.
 */
const pushHosts = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  // Chromium's, e.g. jmt17.google.com
  /^jmt\d+\.google\.com$/,
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  /\.notify\.windows\.com$/,
];

/** Whether Bazaar may post pushes to `endpoint` */
export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "") return false;
  return pushHosts.some((h) =>
    typeof h === "string" ? url.hostname === h : h.test(url.hostname),
  );
}

/** Devices one user may have subscribed per app; a new one replaces the oldest */
export const maxPushDevices = 10;

const base64url = Joi.string()
  .pattern(/^[A-Za-z0-9_-]+$/)
  .max(200);

const subscribeSchema = Joi.object({
  endpoint: Joi.string().max(1000).required(),
  keys: Joi.object({
    p256dh: base64url.required(),
    auth: base64url.required(),
  })
    .unknown(false)
    .required(),
  // What PushSubscription.toJSON() also gives
  expirationTime: Joi.any(),
});

const unsubscribeSchema = Joi.object({
  endpoint: Joi.string().max(1000).required(),
});

const noPush = {
  type: ErrorTypes.BadRequest,
  message: "Push notifications aren't set up on this server",
};

function sender(
  config: ServerConfig,
  callback: ApiCallback,
): PushSender | null {
  if (config.push) return config.push;
  callback({ error: noPush });
  return null;
}

/** The VAPID public key to subscribe devices with */
export const pushKey = function (config: ServerConfig) {
  return function (
    this: BazaarSocket,
    _payload: unknown,
    callback: ApiCallback,
  ) {
    const push = sender(config, callback);
    if (push) callback({ data: push.publicKey });
  };
};

export const pushSubscribe = createBazaarHandler<PushSubscribePayload>(
  { schema: subscribeSchema, event: "push:subscribe" },
  async ({ value, socket, stores, config, callback }) => {
    if (!sender(config, callback)) return;
    const { endpoint, keys } = value;
    if (!isPushEndpoint(endpoint)) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "Not a push service endpoint",
        },
      });
      return;
    }
    const { userId, appId } = socket;
    // One user per device: whoever subscribed it before gets no more pushes there
    const cleared = await stores.pushSubscriptions.deleteEndpoint(endpoint);
    if (!cleared.success) {
      callback({
        error: dbErrorToApiError(cleared.error, "Error subscribing to push"),
      });
      return;
    }
    const devices = await stores.pushSubscriptions.of(userId, {
      filter: { appId },
    });
    if (!devices.success) {
      callback({
        error: dbErrorToApiError(devices.error, "Error subscribing to push"),
      });
      return;
    }
    const oldest = [...devices.value]
      .sort((a, b) => +a.createdAt - +b.createdAt)
      .slice(0, Math.max(0, devices.value.length - maxPushDevices + 1));
    for (const old of oldest) {
      const deleted = await stores.pushSubscriptions.delete(old);
      if (!deleted.success) {
        callback({
          error: dbErrorToApiError(deleted.error, "Error subscribing to push"),
        });
        return;
      }
    }
    const inserted = await stores.pushSubscriptions.insert({
      userId,
      appId,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      createdAt: new Date(),
    });
    if (!inserted.success) {
      callback({
        error: dbErrorToApiError(inserted.error, "Error subscribing to push"),
      });
      return;
    }
    callback({ message: "Subscribed to push" });
  },
);

export const pushUnsubscribe = createBazaarHandler<PushUnsubscribePayload>(
  { schema: unsubscribeSchema, event: "push:unsubscribe" },
  async ({ value, socket, stores, callback }) => {
    const deleted = await stores.pushSubscriptions.deleteOf(socket.userId, {
      appId: socket.appId,
      endpoint: value.endpoint,
    });
    if (!deleted.success) {
      callback({
        error: dbErrorToApiError(
          deleted.error,
          "Error unsubscribing from push",
        ),
      });
      return;
    }
    callback({ message: "Unsubscribed from push" });
  },
);
