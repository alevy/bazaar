import Joi from "joi";
import { ErrorTypes, dbErrorToApiError } from "../errors/api.ts";
import { createBazaarHandler } from "./handler-factory.ts";
import type {
  PushSubscribePayload,
  PushEndpointPayload,
} from "../types/payloads.ts";
import type { BazaarSocket } from "../types/index.ts";
import type { ServerConfig } from "../types/config.ts";
import type { ApiCallback } from "../types/api.ts";
import type { PushSender } from "../push/types.ts";
import { areDeviceKeys } from "../push/webpush.ts";
import { pushDevices, savePushDevice } from "../utils/push-devices.ts";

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

const endpointSchema = Joi.object({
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
    const push = sender(config, callback);
    if (!push) return;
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
    if (!areDeviceKeys(keys)) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "Not a device's push keys",
        },
      });
      return;
    }
    const saved = await savePushDevice(stores, {
      userId: socket.userId,
      appId: socket.appId,
      sessionId: socket.sessionId,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      serverKey: push.publicKey,
    });
    if (!saved.success) {
      callback({
        error: dbErrorToApiError(saved.error, "Error subscribing to push"),
      });
      return;
    }
    callback({ message: "Subscribed to push" });
  },
);

/**
 * Whether the device at an endpoint gets the caller's pushes. It's the
 * caller's device, so it goes with their session from now on: after a new
 * login, ending that one stops its pushes.
 */
export const pushSubscribed = createBazaarHandler<PushEndpointPayload>(
  { schema: endpointSchema, event: "push:subscribed" },
  async ({ value, socket, stores, config, callback }) => {
    const { push } = config;
    if (!push) {
      callback({ data: false });
      return;
    }
    const devices = await pushDevices(
      stores,
      push,
      socket.userId,
      socket.appId,
    );
    if (!devices.success) {
      callback({
        error: dbErrorToApiError(devices.error, "Error getting push devices"),
      });
      return;
    }
    const device = devices.value.find((d) => d.endpoint === value.endpoint);
    if (device && device.sessionId !== socket.sessionId) {
      const moved = await stores.pushSubscriptions.update({
        id: device.id,
        userId: device.userId,
        sessionId: socket.sessionId,
      });
      if (!moved.success) {
        callback({
          error: dbErrorToApiError(moved.error, "Error getting push devices"),
        });
        return;
      }
    }
    callback({ data: device != null });
  },
);

export const pushUnsubscribe = createBazaarHandler<PushEndpointPayload>(
  { schema: endpointSchema, event: "push:unsubscribe" },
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
