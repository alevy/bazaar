import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
vi.mock("@/http", () => ({
  http: { get, put, defaults: { headers: { common: {} } } },
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import AppNotifications from "./AppNotifications.vue";

it("shows the app's push setting and turns it off", async () => {
  get.mockResolvedValue({ data: { push: true, pushDevices: 2 } });
  put.mockResolvedValue({});
  const wrapper = mount(AppNotifications, {
    props: { appId: "app1" },
    global: { plugins: [createPinia()] },
  });
  await flushPromises();
  expect(get).toHaveBeenCalledWith("/notifications/settings/app1");
  expect(wrapper.text()).toContain("2 devices");

  const push = wrapper.get<HTMLInputElement>("#notify-push");
  expect(push.element.checked).toBe(true);
  await push.setValue(false);
  await flushPromises();
  expect(put).toHaveBeenCalledWith("/notifications/settings/app1", {
    push: false,
  });
  expect(push.element.checked).toBe(false);
});
