import { ErrorTypes } from "../errors/api.ts";
import {
  notificationsCreate,
  notificationsList,
  notificationsHide,
} from "../api/notifications.ts";
import { collectionNames } from "../db/names.ts";
import { unwrap } from "../types/result.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext } from "./helpers/context.ts";
import { seedUser } from "./helpers/seed.ts";
import { asyncTest } from "./helpers/fixtures.ts";
import { socketCtx } from "./helpers/mocks.ts";

const testCases = getDbCases();

for (const t of testCases) {
  describe(`Notifications API - ${t.name}`, () => {
    const ctx = useTestContext({ factory: t.factory });

    const userId1 = "notif-test-user-1";
    const userId2 = "notif-test-user-2";
    const senderId1 = "notif-test-sender-1";
    const senderId2 = "notif-test-sender-2";
    const appId = "app1";
    const appId2 = "app2";

    const socket1 = socketCtx(userId1, appId);
    const socket2 = socketCtx(userId2, appId);
    const socketOtherApp = socketCtx(userId1, appId2);

    let notifId1;
    let notifId2;
    let notifIdHidden;
    let notifIdOtherSender;

    beforeEach(async () => {
      const { db } = ctx();

      await seedUser(db, userId1, {
        name: "User One",
        handle: "userone",
        email: "user1@bazaar.test",
      });
      await seedUser(db, userId2, {
        name: "User Two",
        handle: "usertwo",
        email: "user2@bazaar.test",
      });

      // Create notifications for userId1
      const now = new Date();
      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

      notifId1 = unwrap(
        await db.insertOne(collectionNames.notifications, {
          recipientId: userId1,
          appId: appId,
          senderId: senderId1,
          message: "Test notification 1",
          ts: now,
          hidden: false,
        }),
      );

      notifId2 = unwrap(
        await db.insertOne(collectionNames.notifications, {
          recipientId: userId1,
          appId: appId,
          senderId: senderId1,
          message: "Test notification 2",
          ts: yesterday,
          hidden: false,
        }),
      );

      notifIdHidden = unwrap(
        await db.insertOne(collectionNames.notifications, {
          recipientId: userId1,
          appId: appId,
          senderId: senderId1,
          message: "Hidden notification",
          ts: twoDaysAgo,
          hidden: true,
        }),
      );

      notifIdOtherSender = unwrap(
        await db.insertOne(collectionNames.notifications, {
          recipientId: userId1,
          appId: appId,
          senderId: senderId2,
          message: "From other sender",
          ts: now,
          hidden: false,
        }),
      );
    });

    describe("notificationsList", () => {
      test("only those in a date range", async () => {
        const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);
        const ids = (options: object) =>
          new Promise<string[]>((resolve, reject) => {
            void notificationsList(ctx().serverConfig).call(
              socket1,
              options,
              (res) =>
                res.error
                  ? reject(new Error(res.error.message))
                  : resolve(res.data.map((n) => n.id)),
            );
          });
        expect((await ids({ startTs: hoursAgo(1) })).sort()).toEqual(
          [notifId1, notifIdOtherSender].sort(),
        );
        expect(await ids({ endTs: hoursAgo(1) })).toEqual([notifId2]);
        expect(
          await ids({ startTs: hoursAgo(20), endTs: hoursAgo(1) }),
        ).toEqual([]);
      });

      test(
        "returns notifications for the user",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data).toBeDefined();
              // Should return 3 visible notifications (notifId1, notifId2, notifIdOtherSender)
              expect(data.data.length).toBe(3);
              const notifIds = data.data.map((n) => n.id);
              expect(notifIds).toContain(notifId1);
              expect(notifIds).toContain(notifId2);
              expect(notifIds).toContain(notifIdOtherSender);
              // Should not include hidden notification
              expect(notifIds).not.toContain(notifIdHidden);
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            {},
            callback,
          );
        }),
      );

      test(
        "filters hidden notifications when includeHidden is false (default)",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data).toBeDefined();
              const notifIds = data.data.map((n) => n.id);
              expect(notifIds).not.toContain(notifIdHidden);
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            {},
            callback,
          );
        }),
      );

      test(
        "includes hidden notifications when includeHidden is true",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data).toBeDefined();
              expect(data.data.length).toBe(4);
              const notifIds = data.data.map((n) => n.id);
              expect(notifIds).toContain(notifIdHidden);
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            { includeHidden: true },
            callback,
          );
        }),
      );

      test(
        "filters by senderId when specified",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data).toBeDefined();
              // Only notifications from senderId1, excluding hidden
              expect(data.data.length).toBe(2);
              data.data.forEach((n) => {
                expect(n.senderId).toBe(senderId1);
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            { senderId: senderId1 },
            callback,
          );
        }),
      );

      test(
        "returns empty array when user has no notifications",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data).toEqual([]);
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket2,
            {},
            callback,
          );
        }),
      );

      test(
        "returns validation error for invalid payload",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeDefined();
              expect(data.error.type).toBe(ErrorTypes.BadRequest);
              expect(data.error.message).toContain("notifications:list");
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            { includeHidden: "invalid" },
            callback,
          );
        }),
      );

      test(
        "returns notifications with correct structure",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.data.length).toBeGreaterThan(0);
              const notif = data.data[0];
              expect(notif.id).toBeDefined();
              expect(notif.recipientId).toBe(userId1);
              expect(notif.appId).toBe(appId);
              expect(notif.senderId).toBeDefined();
              expect(notif.message).toBeDefined();
              expect(notif.ts).toBeDefined();
              expect(notif.hidden).toBe(false);
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsList(ctx().serverConfig).call(
            socket1,
            {},
            callback,
          );
        }),
      );
    });

    describe("notificationsHide", () => {
      test(
        "marks notification as hidden",
        asyncTest((done) => {
          function hideCallback(data) {
            try {
              expect(data.error).toBeUndefined();
              expect(data.message).toBe("Hidden notification successfully");

              // Verify it's now hidden by listing without includeHidden
              function listCallback(listData) {
                try {
                  expect(listData.error).toBeUndefined();
                  const notifIds = listData.data.map((n) => n.id);
                  expect(notifIds).not.toContain(notifId1);
                  done();
                } catch (error) {
                  done(error);
                }
              }

              void notificationsList(ctx().serverConfig).call(
                socket1,
                {},
                listCallback,
              );
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socket1,
            { notificationId: notifId1 },
            hideCallback,
          );
        }),
      );

      test(
        "returns error when notification not found",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeDefined();
              expect(data.error.type).toBe(ErrorTypes.BadRequest);
              expect(data.error.message).toBe(
                "Could not find this notification.",
              );
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socket1,
            { notificationId: "non-existent-id" },
            callback,
          );
        }),
      );

      test(
        "returns error when notification belongs to another user",
        asyncTest((done) => {
          // socket2 (userId2) tries to hide notification that belongs to userId1
          function callback(data) {
            try {
              expect(data.error).toBeDefined();
              expect(data.error.type).toBe(ErrorTypes.BadRequest);
              expect(data.error.message).toBe(
                "Could not find this notification.",
              );
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socket2,
            { notificationId: notifId1 },
            callback,
          );
        }),
      );

      test(
        "returns error when notification belongs to different app",
        asyncTest((done) => {
          // socketOtherApp has different appId
          function callback(data) {
            try {
              expect(data.error).toBeDefined();
              expect(data.error.type).toBe(ErrorTypes.BadRequest);
              expect(data.error.message).toBe(
                "Could not find this notification.",
              );
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socketOtherApp,
            { notificationId: notifId1 },
            callback,
          );
        }),
      );

      test(
        "returns validation error for missing notificationId",
        asyncTest((done) => {
          function callback(data) {
            try {
              expect(data.error).toBeDefined();
              expect(data.error.type).toBe(ErrorTypes.BadRequest);
              expect(data.error.message).toContain("notifications:hide");
              done();
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socket1,
            {},
            callback,
          );
        }),
      );

      test(
        "hidden notification can still be retrieved with includeHidden",
        asyncTest((done) => {
          function hideCallback(data) {
            try {
              expect(data.error).toBeUndefined();

              function listCallback(listData) {
                try {
                  expect(listData.error).toBeUndefined();
                  const notifIds = listData.data.map((n) => n.id);
                  expect(notifIds).toContain(notifId1);
                  const hiddenNotif = listData.data.find(
                    (n) => n.id === notifId1,
                  );
                  expect(hiddenNotif.hidden).toBe(true);
                  done();
                } catch (error) {
                  done(error);
                }
              }

              void notificationsList(ctx().serverConfig).call(
                socket1,
                { includeHidden: true },
                listCallback,
              );
            } catch (error) {
              done(error);
            }
          }

          void notificationsHide(ctx().serverConfig).call(
            socket1,
            { notificationId: notifId1 },
            hideCallback,
          );
        }),
      );
    });

    describe("notificationsCreate", () => {
      const create = (payload: object) =>
        new Promise<{ message?: string; error?: unknown }>((resolve) => {
          void notificationsCreate(ctx().serverConfig).call(
            socket1,
            payload,
            resolve,
          );
        });
      const spy = () =>
        vi.spyOn(ctx().serverConfig.email, "sendBzrEmail").mockClear();
      afterEach(() => {
        vi.restoreAllMocks();
      });

      const got = async () => {
        const rows = await ctx().db.getAll(collectionNames.notifications, {
          filter: { recipientId: userId2 },
        });
        return (rows.value as { message: string }[]).map((n) => n.message);
      };

      test("a stranger who doesn't use the app gets nothing, unseen by the sender", async () => {
        const sent = spy();
        for (const sendMessage of ["always", "invite-only"]) {
          const res = await create({
            recipientId: userId2,
            message: "From a stranger",
            sendMessage,
          });
          expect(res).toEqual({ message: "Created notification successfully" });
        }
        expect(await got()).not.toContain("From a stranger");
        expect(sent).not.toHaveBeenCalled();
      });

      test("a connected contact is emailed", async () => {
        await ctx().db.insertOne(collectionNames.contacts, {
          userId: userId1,
          contactUserId: userId2,
          connected: true,
        });
        const sent = spy();
        await create({
          recipientId: userId2,
          message: "Hi",
          sendMessage: "always",
        });
        expect(sent).toHaveBeenCalledTimes(1);
        expect(sent.mock.calls[0]?.[0]).toBe("user2@bazaar.test");
        expect(await got()).toContain("Hi");
      });

      test("a user of the app is emailed", async () => {
        await ctx().db.insertOne(collectionNames.app_authorizations, {
          appId,
          userId: userId2,
        });
        const sent = spy();
        await create({
          recipientId: userId2,
          message: "Hi",
          sendMessage: "always",
        });
        expect(sent).toHaveBeenCalledTimes(1);
        // Only when asked for
        await create({ recipientId: userId2, message: "No email" });
        expect(await got()).toEqual(expect.arrayContaining(["Hi", "No email"]));
        expect(sent).toHaveBeenCalledTimes(1);
      });
    });
  });
}
