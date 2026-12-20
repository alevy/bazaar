import { createApp, h, nextTick, type App } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { RouterView, createMemoryHistory, createRouter } from "vue-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const httpPost = vi.hoisted(() => vi.fn());

vi.mock("@/http", () => ({
  http: {
    get: vi.fn().mockResolvedValue({ data: [] }),
    put: vi.fn(),
    post: httpPost,
    delete: vi.fn(),
    defaults: { headers: { common: {} } },
  },
  apiUrl: () => "http://localhost:3377",
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import AccountView from "./AccountView.vue";
import { useStateStore } from "@/stores/state";

describe("AccountView", () => {
  let host: HTMLDivElement;
  let app: App;

  afterEach(() => {
    app?.unmount();
    host?.remove();
  });

  async function mount() {
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useStateStore();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/account", component: AccountView },
        { path: "/org", name: "org", component: { render: () => h("div") } },
      ],
    });
    await router.push("/account");
    await router.isReady();

    host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => h(RouterView) });
    app.use(pinia);
    app.use(router);
    app.mount(host);
    await nextTick();
    return store;
  }

  it("logs out everywhere, then here", async () => {
    httpPost.mockResolvedValue({ data: null });
    localStorage.setItem("token", "t");
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    await mount();

    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Log out everywhere",
    )!;
    button.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(httpPost).toHaveBeenCalledWith("/users/logout-everywhere");
    expect(localStorage.getItem("token")).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("ends the identity provider session after logging out everywhere", async () => {
    httpPost.mockResolvedValue({ data: null });
    localStorage.setItem("token", "t");
    localStorage.setItem(
      "logoutUrl",
      "https://auth.example/logout?session_id=s",
    );
    const location = { href: "/account", reload: vi.fn() };
    vi.stubGlobal("location", location);
    await mount();

    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Log out everywhere",
    )!;
    button.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(httpPost).toHaveBeenCalledWith("/users/logout-everywhere");
    expect(localStorage.getItem("token")).toBeNull();
    expect(location.href).toBe("https://auth.example/logout?session_id=s");
    expect(location.reload).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
