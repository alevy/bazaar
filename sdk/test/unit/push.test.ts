import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { API } from "../../src/api/raw";
import { PushAPI } from "../../src/api/notifications";
import { Auth } from "../../src/auth/index";

const key = Buffer.alloc(65, 4);

/** A browser with a service worker (or none) that may be subscribed */
function browser(options: { worker?: boolean; subscribed?: boolean } = {}) {
  const { worker = true, subscribed = false } = options;
  const make = () => ({
    endpoint: "https://push.test/1",
    options: { applicationServerKey: new Uint8Array(key).buffer },
    unsubscribe: vi.fn(async () => {
      current = null;
      return true;
    }),
    toJSON: () => ({
      endpoint: "https://push.test/1",
      keys: { p256dh: "p", auth: "a" },
    }),
  });
  let current: ReturnType<typeof make> | null = subscribed ? make() : null;
  const registration = {
    active: {},
    pushManager: {
      getSubscription: async () => current,
      subscribe: vi.fn(async () => (current = make())),
    },
  };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    permission: "granted",
    requestPermission: async () => "granted",
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => (worker ? registration : undefined),
      // As in a browser: never settles without a service worker
      ready: worker ? Promise.resolve(registration) : new Promise(() => {}),
    },
  });
  return { subscription: () => current };
}

function fakeApi() {
  return {
    pushKey: vi.fn(async () => ({ data: key.toString("base64url") })),
    pushSubscribe: vi.fn(async () => ({ message: "ok" })),
    pushSubscribed: vi.fn(async () => ({ data: true })),
    pushUnsubscribe: vi.fn(async () => ({ message: "ok" })),
  };
}

describe("push", () => {
  let api: ReturnType<typeof fakeApi>;
  let push: PushAPI;
  beforeEach(() => {
    api = fakeApi();
    push = new PushAPI(api as unknown as API);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it("settles on a page without a service worker", async () => {
    browser({ worker: false });
    expect(await push.enabled()).toBe(false);
    await push.disable();
    await expect(push.enable()).rejects.toThrow(
      "Push notifications need a service worker: register one first",
    );
  });

  it("is enabled when Bazaar pushes to this device for this user", async () => {
    browser();
    expect(await push.enabled()).toBe(false);
    await push.enable();
    expect(api.pushSubscribe).toHaveBeenCalledWith({
      endpoint: "https://push.test/1",
      keys: { p256dh: "p", auth: "a" },
    });
    expect(await push.enabled()).toBe(true);
    // Someone else turned it on in this browser
    api.pushSubscribed.mockResolvedValue({ data: false });
    expect(await push.enabled()).toBe(false);
  });

  it("stops here when Bazaar can't be reached", async () => {
    const { subscription } = browser({ subscribed: true });
    api.pushUnsubscribe.mockRejectedValue(new Error("offline"));
    await push.disable();
    expect(subscription()).toBeNull();
  });
});

describe("logging out", () => {
  const auth = () =>
    new Auth(
      {
        appId: "a",
        bazaarUri: "http://x",
        loginRedirectUri: "http://localhost:3000",
      },
      async () => {},
      async () => {},
    );
  const reload = vi.fn();
  beforeEach(() => {
    reload.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("location", { search: "", reload });
    localStorage.setItem("bazaar_token", "t");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("reloads at once with nothing to do before", () => {
    const a = auth();
    a.onLogOut = () => undefined;
    a.logOut();
    expect(localStorage.getItem("bazaar_token")).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("waits for what runs before, at most 2 seconds", async () => {
    const a = auth();
    a.onLogOut = () => new Promise(() => {});
    a.logOut();
    expect(localStorage.getItem("bazaar_token")).toBeNull();
    await vi.advanceTimersByTimeAsync(1_900);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads when what runs before fails", async () => {
    const a = auth();
    a.onLogOut = () => Promise.reject(new Error("offline"));
    a.logOut();
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledOnce();
  });
});
