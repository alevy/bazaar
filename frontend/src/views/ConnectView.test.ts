import { createApp, nextTick, type App } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { RouterView, createMemoryHistory, createRouter } from "vue-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const httpGet = vi.hoisted(() => vi.fn());
const httpPost = vi.hoisted(() => vi.fn());

vi.mock("@/http", () => ({
  http: {
    get: httpGet,
    put: vi.fn(),
    post: httpPost,
    delete: vi.fn(),
    defaults: { headers: { common: {} } },
  },
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import ConnectView from "./ConnectView.vue";

const QUERY =
  "client_id=bzr-cli&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback&response_type=code&scope=apps%3Aread+apps%3Awrite&state=s&code_challenge=c&code_challenge_method=S256&extra=dropped";

async function flush() {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  }
}

describe("ConnectView", () => {
  let host: HTMLDivElement;
  let app: App;
  const realLocation = window.location;

  afterEach(() => {
    app?.unmount();
    host?.remove();
    Object.defineProperty(window, "location", {
      value: realLocation,
      configurable: true,
    });
    vi.clearAllMocks();
  });

  async function open() {
    const location = { href: "" };
    Object.defineProperty(window, "location", {
      value: location,
      configurable: true,
    });
    httpGet.mockResolvedValue({ data: { id: "bzr-cli", name: "Bazaar CLI" } });
    httpPost.mockResolvedValue({
      data: { redirectURL: "http://127.0.0.1:5000/callback?code=x&state=s" },
    });
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/connect", component: ConnectView }],
    });
    await router.push(`/connect?${QUERY}`);
    host = document.createElement("div");
    document.body.append(host);
    app = createApp(RouterView);
    app.use(router);
    app.mount(host);
    await flush();
    return location;
  }

  const button = (text: string) =>
    [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === text,
    )!;

  it("names the client, where it runs and what it may do", async () => {
    await open();
    expect(httpGet).toHaveBeenCalledWith("/tools/clients/bzr-cli", {
      params: { redirect_uri: "http://127.0.0.1:5000/callback" },
    });
    const text = host.textContent ?? "";
    expect(text).toContain("Connect Bazaar CLI");
    expect(text).toContain("127.0.0.1:5000");
    expect(text).toContain("See your apps and their settings");
    expect(text).toContain("Create, change and delete your apps");
  });

  it("Allow sends the OAuth parameters and follows the server's redirect", async () => {
    const location = await open();
    button("Allow").click();
    await flush();
    const sent = httpPost.mock.calls[0]!;
    expect(sent[0]).toBe("/tools/authorize");
    expect(sent[1]).toEqual({
      client_id: "bzr-cli",
      redirect_uri: "http://127.0.0.1:5000/callback",
      response_type: "code",
      scope: "apps:read apps:write",
      state: "s",
      code_challenge: "c",
      code_challenge_method: "S256",
    });
    expect(location.href).toBe("http://127.0.0.1:5000/callback?code=x&state=s");
  });

  it("Cancel denies", async () => {
    await open();
    button("Cancel").click();
    await flush();
    expect(httpPost.mock.calls[0]![1]).toMatchObject({ deny: true });
  });

  it("shows why it can't connect an unknown client", async () => {
    httpGet.mockRejectedValueOnce(new Error("Unknown client_id"));
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/connect", component: ConnectView }],
    });
    await router.push("/connect?client_id=evil");
    host = document.createElement("div");
    document.body.append(host);
    app = createApp(RouterView);
    app.use(router);
    app.mount(host);
    await flush();
    expect(host.textContent).toContain("Unknown client_id");
    expect(host.querySelector("button")).toBeNull();
  });
});
