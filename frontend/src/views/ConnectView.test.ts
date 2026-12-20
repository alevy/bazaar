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

  const APPS = [
    { id: "a1", name: "Recipes" },
    { id: "a2", name: "Lists" },
  ];

  async function open(
    query = QUERY,
    apps: () => Promise<{ data: unknown }> = async () => ({ data: APPS }),
  ) {
    const location = { href: "" };
    Object.defineProperty(window, "location", {
      value: location,
      configurable: true,
    });
    httpGet.mockImplementation(async (url: string) =>
      url === "/apps"
        ? apps()
        : { data: { id: "bzr-cli", name: "Bazaar CLI" } },
    );
    httpPost.mockResolvedValue({
      data: { redirectURL: "http://127.0.0.1:5000/callback?code=x&state=s" },
    });
    setActivePinia(createPinia());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/connect", component: ConnectView }],
    });
    await router.push(`/connect?${query}`);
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

  it("names the host a client that describes itself is on (CIMD)", async () => {
    await open();
    expect(host.textContent).not.toContain("Described by");
    app.unmount();
    host.remove();
    httpGet.mockImplementation(async (url: string) =>
      url === "/apps"
        ? { data: APPS }
        : {
            data: {
              id: "https://claude.ai/oauth/mcp-client.json",
              name: "Claude",
              host: "claude.ai",
            },
          },
    );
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
    const text = (host.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("Connect Claude");
    expect(text).toContain("Described by claude.ai, running on 127.0.0.1:5000");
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

  const radio = (text: string) =>
    [...host.querySelectorAll("label")]
      .find((l) => l.textContent?.trim() === text)!
      .querySelector("input")!;

  it("sends only the apps chosen", async () => {
    await open();
    expect(radio("All your apps, new ones too").checked).toBe(true);
    radio("Only these").click();
    await flush();
    radio("Lists").click();
    await flush();
    button("Allow").click();
    await flush();
    expect(httpPost.mock.calls[0]![1]).toMatchObject({
      apps: { only: ["a2"] },
    });
  });

  it("sends all apps except those chosen", async () => {
    await open();
    radio("All except these, new ones too").click();
    await flush();
    radio("Recipes").click();
    await flush();
    button("Allow").click();
    await flush();
    expect(httpPost.mock.calls[0]![1]).toMatchObject({
      apps: { except: ["a1"] },
    });
  });

  it("doesn't promise creating apps to a tool given only some", async () => {
    await open();
    expect(host.textContent).not.toContain("Create apps, change your account");
    radio("Only these").click();
    await flush();
    expect(host.textContent).toContain("Change and delete your apps");
    expect(host.textContent).not.toContain("Create, change and delete");
    expect(host.textContent).toContain("create apps, change your account");
    radio("All except these, new ones too").click();
    await flush();
    expect(host.textContent).toContain("Create, change and delete your apps");
  });

  it("no Allow until the apps loaded; a failed load can be tried again", async () => {
    let load!: (r: { data: unknown }) => void;
    await open(QUERY, () => new Promise((r) => (load = r)));
    expect(button("Allow").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(false);
    load({ data: APPS });
    await flush();
    expect(button("Allow").disabled).toBe(false);

    app.unmount();
    host.remove();
    let fails = true;
    await open(QUERY, async () => {
      if (fails) throw new Error("down");
      return { data: APPS };
    });
    expect(button("Allow").disabled).toBe(true);
    expect(host.textContent).toContain("Couldn't load your apps");
    button("Allow").click();
    await flush();
    expect(httpPost).not.toHaveBeenCalled();
    fails = false;
    button("Try again").click();
    await flush();
    expect(button("Allow").disabled).toBe(false);
    expect(radio("All your apps, new ones too").checked).toBe(true);
  });

  it("tells a user with no apps that it reaches the ones to come", async () => {
    await open(QUERY, async () => ({ data: [] }));
    expect(host.textContent).toContain("All your apps, new ones too");
    expect(button("Allow").disabled).toBe(false);
  });

  it("says what a data scope adds, and what it still can't", async () => {
    await open(
      QUERY.replace("apps%3Aread+apps%3Awrite", "apps%3Aread+data%3Aread"),
    );
    const text = host.textContent ?? "";
    expect(text).toContain("Read your apps' data, sharing and groups");
    expect(text).toContain("Change your apps' data, change your account");
  });

  it("Cancel denies", async () => {
    await open();
    button("Cancel").click();
    await flush();
    expect(httpPost.mock.calls[0]![1]).toMatchObject({ deny: true });
  });

  it("shows the server's refusal as is, and doesn't go back to the client", async () => {
    const message =
      "Your account is on https://b.example, not https://a.example/mcp. Set the tool up with https://b.example/mcp (MCP clients) or https://b.example.";
    const location = await open();
    httpPost.mockRejectedValueOnce(new Error(message));
    button("Allow").click();
    await flush();
    expect(host.textContent).toContain(message);
    expect(location.href).toBe("");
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
