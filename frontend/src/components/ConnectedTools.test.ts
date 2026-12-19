import { createApp, nextTick, type App } from "vue";
import { createPinia } from "pinia";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/http", () => ({
  http: {
    get: vi.fn(async () => ({ data: [] })),
    patch: vi.fn(),
    delete: vi.fn(),
    defaults: { headers: { common: {} } },
  },
  apiUrl: () => "https://api.example",
  getHttpErrorMessage: () => "error",
}));

import ConnectedTools from "./ConnectedTools.vue";

describe("ConnectedTools", () => {
  let host: HTMLDivElement;
  let app: App;

  afterEach(() => {
    app?.unmount();
    host?.remove();
  });

  it("gives the MCP URL of the server this account is on", async () => {
    host = document.createElement("div");
    document.body.append(host);
    app = createApp(ConnectedTools);
    app.use(createPinia());
    app.mount(host);
    await nextTick();
    expect(host.textContent).toContain("https://api.example/mcp");
  });
});
