import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
vi.mock("@/http", () => ({
  http: { get, put, defaults: { headers: { common: {} } } },
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import NotificationsCard from "./NotificationsCard.vue";

const notification = (
  id: string,
  app: string,
  minute: number,
  path?: string,
) => ({
  id,
  recipientId: "me",
  senderId: "sam",
  senderName: "Sam",
  appId: app,
  appName: app.toUpperCase(),
  appUrl: `https://${app}.example.com/start`,
  message: `Message ${id}`,
  ts: `2026-01-01T10:0${minute}:00.000Z`,
  hidden: false,
  path,
});

describe("NotificationsCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    put.mockResolvedValue({});
  });

  async function render(data: unknown[]) {
    get.mockResolvedValue({ data });
    const wrapper = mount(NotificationsCard, {
      global: { plugins: [createPinia()] },
    });
    await flushPromises();
    return wrapper;
  }

  it("groups by app, newest first, and shows the rest on demand", async () => {
    const wrapper = await render([
      notification("c1", "chat", 1),
      notification("g1", "game", 2, "/games/9"),
      notification("c2", "chat", 3, "/chats/7"),
      notification("c3", "chat", 0),
    ]);
    const groups = wrapper.findAll("ul.rows > li");
    expect(groups).toHaveLength(2);
    expect(groups[0]!.text()).toContain("CHAT: 3 new");
    expect(groups[0]!.text()).toContain("Message c2");
    expect(groups[0]!.text()).not.toContain("Message c1");
    expect(groups[1]!.text()).toContain("Message g1");
    expect(groups[1]!.text()).not.toContain("new");

    await groups[0]!.get("button[aria-expanded]").trigger("click");
    expect(groups[0]!.findAll("li").map((li) => li.text())).toEqual([
      expect.stringContaining("Message c1"),
      expect.stringContaining("Message c3"),
    ]);
  });

  it("opens the path on the app's origin, else the app", async () => {
    const wrapper = await render([
      notification("g1", "game", 2, "/games/9"),
      notification("c1", "chat", 1),
    ]);
    expect(wrapper.findAll("a").map((a) => a.attributes("href"))).toEqual([
      "https://game.example.com/games/9",
      "https://chat.example.com/start",
    ]);
  });

  it("hides a whole group, up to the newest shown", async () => {
    const wrapper = await render([
      notification("c1", "chat", 1),
      notification("c2", "chat", 3),
      notification("g1", "game", 2),
    ]);
    const hide = wrapper
      .findAll("button")
      .find((b) => b.text().includes("Hide all from CHAT"));
    await hide!.trigger("click");
    await flushPromises();
    expect(put.mock.calls).toEqual([
      ["/notifications", { appId: "chat", until: "2026-01-01T10:03:00.000Z" }],
    ]);
    expect(wrapper.text()).not.toContain("CHAT");
    expect(wrapper.text()).toContain("Message g1");
  });
});
