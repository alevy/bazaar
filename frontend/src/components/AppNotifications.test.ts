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

import AppNotifications from "./AppNotifications.vue";

describe("AppNotifications", () => {
  it("shows the app's channels and turns one off", async () => {
    get.mockResolvedValue({
      data: { dashboard: true, email: true, push: true, pushDevices: 2 },
    });
    put.mockResolvedValue({
      data: { dashboard: true, email: false, push: true },
    });
    const wrapper = mount(AppNotifications, {
      props: { appId: "app1" },
      global: { plugins: [createPinia()] },
    });
    await flushPromises();
    expect(get).toHaveBeenCalledWith("/notifications/settings/app1");
    expect(wrapper.text()).toContain("2 devices");

    const email = wrapper.get<HTMLInputElement>("#notify-email");
    expect(email.element.checked).toBe(true);
    await email.setValue(false);
    await flushPromises();
    expect(put).toHaveBeenCalledWith("/notifications/settings/app1", {
      email: false,
    });
    expect(email.element.checked).toBe(false);
    expect(wrapper.get<HTMLInputElement>("#notify-push").element.checked).toBe(
      true,
    );
  });
});
