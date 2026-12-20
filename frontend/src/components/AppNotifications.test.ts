import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock("@/http", () => ({
  http: { get, put, delete: del, defaults: { headers: { common: {} } } },
  getHttpErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : "error",
}));

import AppNotifications from "./AppNotifications.vue";

it("shows the app's push setting and turns it off", async () => {
  get.mockResolvedValue({
    data: {
      push: true,
      fromContacts: true,
      fromTeams: true,
      fromOthers: true,
      pushDevices: 2,
    },
  });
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

it("turns away pushes from others in the app", async () => {
  get.mockResolvedValue({
    data: {
      push: true,
      fromContacts: true,
      fromTeams: true,
      fromOthers: true,
      pushDevices: 1,
    },
  });
  put.mockResolvedValue({});
  const wrapper = mount(AppNotifications, {
    props: { appId: "app1" },
    global: { plugins: [createPinia()] },
  });
  await flushPromises();
  expect(wrapper.text()).toContain("Anyone else using this app");
  await wrapper.get("#notify-fromOthers").setValue(false);
  await flushPromises();
  expect(put).toHaveBeenCalledWith("/notifications/settings/app1", {
    fromOthers: false,
  });
});

it("for all apps: the settings and the blocked users, who can be unblocked", async () => {
  get.mockImplementation(async (path: string) =>
    path === "/notifications/blocked"
      ? { data: [{ id: "u2", name: "Sam", handle: "sam" }] }
      : {
          data: {
            push: true,
            fromContacts: true,
            fromTeams: true,
            fromOthers: false,
          },
        },
  );
  del.mockResolvedValue({});
  const wrapper = mount(AppNotifications, {
    global: { plugins: [createPinia()] },
  });
  await flushPromises();
  expect(get).toHaveBeenCalledWith("/notifications/settings");
  expect(
    wrapper.get<HTMLInputElement>("#notify-fromOthers-all").element.checked,
  ).toBe(false);
  const list = wrapper.get<HTMLDetailsElement>("details");
  expect(list.element.open).toBe(false);
  expect(list.get("summary").text()).toBe("Blocked (1)");
  expect(wrapper.text()).toContain("@sam");
  await wrapper.get("button").trigger("click");
  await flushPromises();
  expect(del).toHaveBeenCalledWith("/notifications/blocked/u2");
  expect(wrapper.text()).not.toContain("@sam");
  expect(list.get("summary").text()).toBe("Blocked (0)");
});
