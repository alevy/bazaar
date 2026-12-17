import {
  type SubscribeListener,
  CreateNotification,
  Notification,
} from "../types/index.js";
import { API } from "./raw.js";

/**
 * The class that encapsulates the notification API
 */
export class NotificationsAPI {
  private api: API;

  /** Push notifications to this device, shown by the OS (installed PWAs included) */
  readonly push: PushAPI;

  constructor(api: API) {
    this.api = api;
    this.push = new PushAPI(api);
  }

  /**
   * Notifies a user: in the app, on their Bazaar dashboard and, unless
   * `push` is `false`, on their devices. Nothing happens, and you aren't
   * told, when they neither use the app nor know you (a connected contact,
   * or someone in a team or org with you).
   */
  async create(notification: CreateNotification): Promise<void> {
    await this.api.notificationsCreate(notification);
  }

  /**
   * Lists notifications.
   * @returns All notifications for this app and user
   */
  async list(
    options: {
      includeHidden?: boolean;
      senderId?: string;
      startTs?: Date;
      endTs?: Date;
    } = {},
  ) {
    const res = await this.api.notificationsList(options);
    return res.data;
  }

  async subscribe(
    options: {
      includeHidden?: boolean;
      senderId?: string;
      startTs?: Date;
      endTs?: Date;
    } = {},
    listener: SubscribeListener<Notification>,
  ) {
    return this.api.notificationsSubscribe(options, listener);
  }

  /**
   * Hides notification with a given ID
   * @param notificationId - ID of the notification to hide
   */
  async hide(notificationId: string) {
    return this.api.notificationsHide(notificationId);
  }

  /**
   * Deletes notification with a given ID
   * @param notificationId - ID of the notification to delete
   */
  async delete(notificationId: string) {
    return this.api.notificationsDelete(notificationId);
  }
}

const toBytes = (b64url: string): Uint8Array<ArrayBuffer> => {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const sameKey = (a: ArrayBuffer | null, b: Uint8Array): boolean => {
  if (a == null || a.byteLength !== b.length) return false;
  const bytes = new Uint8Array(a);
  return bytes.every((x, i) => x === b[i]);
};

/**
 * Push notifications: the recipient's OS shows them even when the app is
 * closed. Needs a service worker that shows them (see the docs), and on
 * iOS an app added to the home screen.
 */
export class PushAPI {
  private api: API;

  constructor(api: API) {
    this.api = api;
  }

  /** Whether this browser can get pushes */
  supported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      typeof PushManager !== "undefined" &&
      typeof globalThis.Notification !== "undefined"
    );
  }

  /**
   * Whether this device gets the app's pushes to the logged in user. Also
   * `false` when someone else on this browser turned them on, or Bazaar no
   * longer has the device, e.g. after the user revoked the app: offer
   * `enable()` again.
   * @param registration - The service worker showing them; default the page's
   */
  async enabled(registration?: ServiceWorkerRegistration): Promise<boolean> {
    if (!this.supported() || globalThis.Notification.permission !== "granted") {
      return false;
    }
    const sub = await this.subscription(registration);
    if (!sub) return false;
    return (await this.api.pushSubscribed(sub.endpoint)).data;
  }

  /**
   * Asks the user to allow notifications, then subscribes this device. Call
   * it from a click: browsers only ask then. The user can still turn the
   * app's pushes off on their Bazaar dashboard.
   * @param registration - The service worker showing them; default the page's
   */
  async enable(registration?: ServiceWorkerRegistration): Promise<void> {
    if (!this.supported()) {
      throw new Error("This browser can't get push notifications");
    }
    const permission = await globalThis.Notification.requestPermission();
    if (permission !== "granted") {
      throw new Error("Notifications aren't allowed");
    }
    const reg = registration ?? (await activeRegistration());
    const key = toBytes((await this.api.pushKey()).data);
    let sub = await reg.pushManager.getSubscription();
    // Subscribed with another server key: start over
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    const { endpoint, keys } = sub.toJSON();
    if (endpoint == null || keys?.p256dh == null || keys.auth == null) {
      throw new Error("The browser gave no push subscription");
    }
    await this.api.pushSubscribe({
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
    });
  }

  /**
   * Stops pushes to this device, also when Bazaar can't be reached. Logging
   * out with `logOut()` does it too.
   * @param registration - The service worker showing them; default the page's
   */
  async disable(registration?: ServiceWorkerRegistration): Promise<void> {
    if (!this.supported()) return;
    const sub = await this.subscription(registration);
    if (!sub) return;
    // Either is enough: Bazaar forgets a device whose subscription is gone
    const [here, there] = await Promise.allSettled([
      sub.unsubscribe(),
      this.api.pushUnsubscribe(sub.endpoint),
    ]);
    if (here.status === "rejected" && there.status === "rejected") {
      throw here.reason;
    }
  }

  /** This device's push subscription, if it has one */
  private async subscription(
    registration?: ServiceWorkerRegistration,
  ): Promise<PushSubscription | null> {
    // Not `ready`: without a service worker that never settles
    const reg =
      registration ?? (await navigator.serviceWorker.getRegistration());
    return (await reg?.pushManager.getSubscription()) ?? null;
  }
}

/** How long `enable()` waits for the page's service worker to start */
const activeTimeoutMs = 10_000;

/** The page's service worker, once active: only then it can subscribe */
async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) {
    throw new Error(
      "Push notifications need a service worker: register one first",
    );
  }
  if (reg.active) return reg;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The service worker didn't start")),
      activeTimeoutMs,
    );
  });
  return Promise.race([navigator.serviceWorker.ready, timeout]).finally(() =>
    clearTimeout(timer),
  );
}
