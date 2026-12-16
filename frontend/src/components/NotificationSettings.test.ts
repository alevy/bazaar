import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
vi.mock("@/http", () => ({
  http: { get, put, defaults: { headers: { common: {} } } },
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import NotificationSettings from "./NotificationSettings.vue";

const off = { dashboard: false, email: false, push: false };

describe("NotificationSettings", () => {
  it("sets all apps' channels and whose notifications, and unmutes an app", async () => {
    get.mockResolvedValueOnce({
      data: {
        dashboard: true,
        email: true,
        push: true,
        from: null,
        otherApps: [{ appId: "spam", appName: "Spammy", ...off }],
      },
    });
    const wrapper = mount(NotificationSettings, {
      global: { plugins: [createPinia()] },
    });
    await flushPromises();
    expect(get).toHaveBeenCalledWith("/notifications/settings");
    expect(wrapper.text()).toContain("Spammy");

    put.mockResolvedValueOnce({
      data: { dashboard: true, email: true, push: true, from: "known" },
    });
    const known = wrapper.get<HTMLInputElement>("#notify-all-knownOnly");
    expect(known.element.checked).toBe(false);
    await known.setValue(true);
    await flushPromises();
    expect(put).toHaveBeenCalledWith("/notifications/settings", {
      from: "known",
    });
    expect(known.element.checked).toBe(true);

    put.mockResolvedValueOnce({
      data: { dashboard: true, email: false, push: true, from: "known" },
    });
    await wrapper.get("#notify-all-email").setValue(false);
    await flushPromises();
    expect(put).toHaveBeenCalledWith("/notifications/settings", {
      email: false,
    });

    put.mockResolvedValueOnce({ data: {} });
    get.mockResolvedValueOnce({
      data: {
        dashboard: true,
        email: false,
        push: true,
        from: "known",
        otherApps: [],
      },
    });
    await wrapper.get("button").trigger("click");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("/notifications/settings/spam", {
      dashboard: true,
      email: true,
      push: true,
    });
    expect(wrapper.text()).not.toContain("Spammy");
  });
});
