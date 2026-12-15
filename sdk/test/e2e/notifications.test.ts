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
    const created = await clientA.bzr.notifications.create({
      recipientId: clientB.userId,
      message: "Hello from tests!",
    });
    expect(created.id).toBeDefined();

    const list = await clientB.bzr.notifications.list();
    expect(list).toEqual([
      expect.objectContaining({
        id: created.id,
        senderId: clientA.userId,
        message: "Hello from tests!",
      }),
    ]);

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

  it("keeps the path a click opens", async () => {
    const created = await clientA.bzr.notifications.create({
      recipientId: clientB.userId,
      message: "New message",
      url: "/chats/7",
    });
    const list = await clientB.bzr.notifications.list();
    expect(list).toContainEqual(
      expect.objectContaining({ id: created.id, url: "/chats/7" }),
    );
  });

  it("push needs a browser that can get pushes", async () => {
    expect(clientB.bzr.notifications.push.supported()).toBe(false);
    await expect(clientB.bzr.notifications.push.enable()).rejects.toThrow(
      "This browser can't get push notifications",
    );
  });
});
