import { describe, it, expect, beforeAll } from "vitest";
import { createTestClient, type TestClient } from "./setup/test-client";

describe("Notifications API", () => {
  let clientA: TestClient;
  let clientB: TestClient;

  beforeAll(async () => {
    clientA = await createTestClient({ name: "Notifier" });
    localStorage.clear();
    clientB = await createTestClient({ name: "Recipient" });
  }, 30000);

  it("should list notifications (empty)", async () => {
    const list = await clientB.bzr.notifications.list();
    expect(list).toEqual([]);
  });

  it("should create, hide and delete a notification", async () => {
    await clientA.bzr.notifications.create({
      recipientId: clientB.userId,
      message: "Hello from tests!",
      path: "/chats/7",
      push: false,
    });

    const list = await clientB.bzr.notifications.list();
    expect(list).toEqual([
      {
        id: expect.any(String),
        recipientId: clientB.userId,
        senderId: clientA.userId,
        appId: expect.any(String),
        message: "Hello from tests!",
        path: "/chats/7",
        ts: expect.any(String),
        hidden: false,
      },
    ]);
    const created = list[0]!;

    await clientB.bzr.notifications.hide(created.id);
    expect(await clientB.bzr.notifications.list()).toEqual([]);
    expect(
      await clientB.bzr.notifications.list({ includeHidden: true }),
    ).toHaveLength(1);

    await clientB.bzr.notifications.delete(created.id);
    expect(
      await clientB.bzr.notifications.list({ includeHidden: true }),
    ).toEqual([]);
  });

  it("push needs a browser that can get pushes", async () => {
    expect(clientB.bzr.notifications.push.supported()).toBe(false);
    await expect(clientB.bzr.notifications.push.enable()).rejects.toThrow(
      "This browser can't get push notifications",
    );
  });
});
