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

  /** Whether this device gets the app's pushes */
  async enabled(registration?: ServiceWorkerRegistration): Promise<boolean> {
    if (!this.supported()) return false;
    const reg = registration ?? (await navigator.serviceWorker.ready);
    return (
      globalThis.Notification.permission === "granted" &&
      (await reg.pushManager.getSubscription()) != null
    );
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
    const reg = registration ?? (await navigator.serviceWorker.ready);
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

  /** Stops pushes to this device, e.g. on logout */
  async disable(registration?: ServiceWorkerRegistration): Promise<void> {
    if (!this.supported()) return;
    const reg = registration ?? (await navigator.serviceWorker.ready);
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await this.api.pushUnsubscribe(sub.endpoint);
    await sub.unsubscribe();
  }
}
