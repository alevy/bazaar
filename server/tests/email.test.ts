import { ErrorTypes } from "../errors/api.ts";
import { emailSendMessage, emailSendCalendarInvite } from "../api/email.ts";
import { collectionNames, getDbName } from "../db/names.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext, createAppDB } from "./helpers/context.ts";
import { asyncTest } from "./helpers/fixtures.ts";
import type { ServerConfig } from "../types/config.ts";
import type { ApiCallback } from "../types/api.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";

const testCases = getDbCases();

for (const t of testCases) {
  describe(t.name, () => {
    const ctx = useTestContext({ factory: t.factory });

    const userIdOwner = "fc8ebcd5-5751-4bd0-9266-2ae5bfdb0587";
    const userIdOther = "d41e0efe-3455-4df2-9a57-5075ce843f78";
    const nonExistentUserId = "00000000-0000-0000-0000-000000000000";
    const personalUserId = "aaaa1111-2222-3333-4444-555566667777";

    const appId = "app1";
    const socketOwner = {
      userId: userIdOwner,
      appId,
    };
    const socketNonExistent = {
      userId: nonExistentUserId,
      appId,
    };

    beforeEach(async () => {
      const { dbs, db } = ctx();
      // Create app
      await createAppDB(dbs, getDbName(userIdOwner, appId), userIdOwner);

      // Create users
      await db.insertOne(collectionNames.users, {
        id: userIdOwner,
        name: "userIdOwner",
        handle: "owner",
        email: "userIdOwner@bazaar.test",
      });
      await db.insertOne(collectionNames.teams, {
        id: userIdOwner,
        name: "Me",
        ownerType: "user",
        ownerId: userIdOwner,
        primary: true,
        admins: [userIdOwner],
        members: [],
        requests: [],
        invites: [],
      });
      await db.insertOne(collectionNames.users, {
        id: userIdOther,
        name: "userIdOther",
        handle: "other",
        email: "userIdOther@bazaar.test",
      });
      await db.insertOne(collectionNames.teams, {
        id: userIdOther,
        name: "Me",
        ownerType: "user",
        ownerId: userIdOther,
        primary: true,
        admins: [userIdOther],
        members: [],
        requests: [],
        invites: [],
      });
      // Senders and recipients below share this team, so may email each other
      await db.insertOne(collectionNames.teams, {
        id: "shared-team",
        name: "Shared",
        ownerType: "org",
        ownerId: "org1",
        primary: true,
        admins: [userIdOwner],
        members: [userIdOther, personalUserId],
        requests: [],
        invites: [],
      });

      return;
    });

    // --- emailSendMessage tests ---

    test(
      "sendMessage succeeds with valid payload (verified sender)",
      asyncTest((done) => {
        const payload = {
          toUserIds: [userIdOther],
          subject: "Test Subject",
          text: "Hello from the test",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              message: "Email sent successfully.",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendMessage fails when user does not exist",
      asyncTest((done) => {
        const payload = {
          toUserIds: [userIdOther],
          subject: "Test Subject",
          text: "Hello",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: "User does not exist",
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketNonExistent, payload, callback);
      }),
    );

    test(
      "sendMessage fails with invalid payload (missing subject)",
      asyncTest((done) => {
        const payload = {
          toUserIds: [userIdOther],
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendMessage"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendMessage fails with invalid payload (missing toUserIds)",
      asyncTest((done) => {
        const payload = {
          subject: "Test Subject",
          text: "Hello",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendMessage"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendMessage fails with invalid payload (empty toUserIds)",
      asyncTest((done) => {
        const payload = {
          toUserIds: [],
          subject: "Test Subject",
          text: "Hello",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendMessage"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendMessage fails when target user does not exist",
      asyncTest((done) => {
        const payload = {
          toUserIds: [nonExistentUserId],
          subject: "Test Subject",
          text: "Hello",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: "No user with these IDs exists",
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendMessage succeeds for personal user (uses reply-to pattern)",
      asyncTest((done) => {
        const socketPersonal = {
          userId: personalUserId,
          appId,
        };

        // Insert a personal user (no org domain verification)
        void bazaarDb(ctx().dbs)
          .insertOne(collectionNames.users, {
            id: personalUserId,
            name: "Personal User",
            handle: "personal",
            email: "personal@example.com",
          })
          .then(() => {
            const payload = {
              toUserIds: [userIdOther],
              subject: "Test Subject",
              text: "Hello",
            };

            function callback(data: Parameters<ApiCallback>[0]) {
              try {
                expect(data).toStrictEqual({
                  message: "Email sent successfully.",
                });
                done();
              } catch (error) {
                done(error);
              }
            }

            void emailSendMessage(
              ctx().serverConfig as unknown as ServerConfig,
            ).call(socketPersonal, payload, callback);
          });
      }),
    );

    test(
      "sendMessage succeeds with html and attachments",
      asyncTest((done) => {
        const payload = {
          toUserIds: [userIdOther],
          subject: "Rich Email",
          html: "<h1>Hello</h1>",
          attachments: [{ filename: "test.txt", content: "file content here" }],
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              message: "Email sent successfully.",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendMessage(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    // --- emailSendCalendarInvite tests ---

    test(
      "sendCalendarInvite succeeds with valid payload",
      asyncTest((done) => {
        const payload = {
          userIds: [userIdOther],
          eventName: "Team Meeting",
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
          message: "Let us discuss the project.",
          location: "Conference Room A",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              message: "Event email sent successfully.",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite succeeds without optional location",
      asyncTest((done) => {
        const payload = {
          userIds: [userIdOther],
          eventName: "Quick Sync",
          startTs: new Date("2026-05-01T14:00:00Z"),
          endTs: new Date("2026-05-01T14:30:00Z"),
          message: "A quick catch-up.",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              message: "Event email sent successfully.",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite fails with invalid payload (missing eventName)",
      asyncTest((done) => {
        const payload = {
          userIds: [userIdOther],
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
          message: "Missing event name",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendCalendarInvite"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite fails with invalid payload (missing userIds)",
      asyncTest((done) => {
        const payload = {
          eventName: "Team Meeting",
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
          message: "Missing userIds",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendCalendarInvite"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite fails with invalid payload (missing message)",
      asyncTest((done) => {
        const payload = {
          userIds: [userIdOther],
          eventName: "Team Meeting",
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: expect.stringContaining("email:sendCalendarInvite"),
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite fails when target user does not exist",
      asyncTest((done) => {
        const payload = {
          userIds: [nonExistentUserId],
          eventName: "Team Meeting",
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
          message: "Let us discuss the project.",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: "No user with these IDs exists",
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketOwner, payload, callback);
      }),
    );

    test(
      "sendCalendarInvite fails when sender user does not exist",
      asyncTest((done) => {
        const payload = {
          userIds: [userIdOther],
          eventName: "Team Meeting",
          startTs: new Date("2026-05-01T10:00:00Z"),
          endTs: new Date("2026-05-01T11:00:00Z"),
          message: "Let us discuss the project.",
        };

        function callback(data: Parameters<ApiCallback>[0]) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.BadRequest,
                message: "User does not exist",
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void emailSendCalendarInvite(
          ctx().serverConfig as unknown as ServerConfig,
        ).call(socketNonExistent, payload, callback);
      }),
    );

    describe("who may send", () => {
      const message = {
        toUserIds: [userIdOther],
        subject: "Hi",
        text: "Hello",
      };
      const send = (
        handler: typeof emailSendMessage,
        payload: object,
        socket: { userId: string; appId: string } = socketOwner,
      ) =>
        new Promise<Parameters<ApiCallback>[0]>((resolve) => {
          void handler(ctx().serverConfig as unknown as ServerConfig).call(
            socket,
            payload,
            resolve,
          );
        });

      test("a sender sends from any app", async () => {
        const socket = { userId: userIdOwner, appId: "someone-elses-app" };
        expect(await send(emailSendMessage, message, socket)).toStrictEqual({
          message: "Email sent successfully.",
        });
      });
    });

    describe("who may receive", () => {
      const strangerId = "5e5e5e5e-0000-4000-8000-000000000001";
      const refused = {
        error: {
          type: ErrorTypes.NoPermission,
          message:
            "Recipients must be your contacts, in a team or org with you, or users of this app",
        },
      };
      const invite = {
        eventName: "Team Meeting",
        startTs: new Date("2026-05-01T10:00:00Z"),
        endTs: new Date("2026-05-01T11:00:00Z"),
        message: "Agenda",
      };
      const send = (handler: typeof emailSendMessage, payload: object) =>
        new Promise<Parameters<ApiCallback>[0]>((resolve) => {
          void handler(ctx().serverConfig as unknown as ServerConfig).call(
            socketOwner,
            payload,
            resolve,
          );
        });
      const spy = () =>
        vi
          .spyOn(
            (ctx().serverConfig as unknown as ServerConfig).email,
            "sendUserEmail",
          )
          .mockClear();
      afterEach(() => {
        vi.restoreAllMocks();
      });

      beforeEach(async () => {
        await ctx().db.insertOne(collectionNames.users, {
          id: strangerId,
          name: "Stranger",
          handle: "stranger",
          email: "stranger@bazaar.test",
        });
      });

      test("a stranger is refused, and nobody is emailed", async () => {
        const sent = spy();
        expect(
          await send(emailSendMessage, {
            toUserIds: [userIdOther, strangerId],
            subject: "Hi",
            text: "Hello",
          }),
        ).toStrictEqual(refused);
        expect(
          await send(emailSendCalendarInvite, {
            ...invite,
            userIds: [strangerId],
          }),
        ).toStrictEqual(refused);
        expect(sent).not.toHaveBeenCalled();
      });

      test("a contact who hasn't accepted is refused", async () => {
        await ctx().db.insertOne(collectionNames.contacts, {
          userId: userIdOwner,
          contactUserId: strangerId,
          connected: false,
        });
        expect(
          await send(emailSendMessage, {
            toUserIds: [strangerId],
            subject: "Hi",
            text: "Hello",
          }),
        ).toStrictEqual(refused);
      });

      test("a connected contact, a user of the app and yourself may be emailed", async () => {
        const appUserId = "5e5e5e5e-0000-4000-8000-000000000002";
        await ctx().db.insertOne(collectionNames.users, {
          id: appUserId,
          name: "App User",
          handle: "appuser",
          email: "appuser@bazaar.test",
        });
        await ctx().db.insertOne(collectionNames.contacts, {
          userId: userIdOwner,
          contactUserId: strangerId,
          connected: true,
        });
        await ctx().db.insertOne(collectionNames.app_authorizations, {
          appId,
          userId: appUserId,
        });
        expect(
          await send(emailSendMessage, {
            toUserIds: [strangerId, appUserId, userIdOwner],
            subject: "Hi",
            text: "Hello",
          }),
        ).toStrictEqual({ message: "Email sent successfully." });
      });

      test("each recipient gets their own email", async () => {
        await ctx().db.insertOne(collectionNames.users, {
          id: personalUserId,
          name: "Personal User",
          handle: "personal",
          email: "personal@example.com",
        });
        const sent = spy();
        expect(
          await send(emailSendMessage, {
            toUserIds: [userIdOther, personalUserId],
            subject: "Hi",
            text: "Hello",
          }),
        ).toStrictEqual({ message: "Email sent successfully." });
        const tos = sent.mock.calls.map(([o]) => o.to);
        expect(tos).toHaveLength(2);
        expect(tos).toContainEqual([
          { email: "userIdOther@bazaar.test", name: "userIdOther" },
        ]);
        expect(tos).toContainEqual([
          { email: "personal@example.com", name: "Personal User" },
        ]);
      });

      test("a recipient who turned this app's email off is skipped, unseen by the sender", async () => {
        await ctx().db.insertOne(collectionNames.users, {
          id: personalUserId,
          name: "Personal User",
          handle: "personal",
          email: "personal@example.com",
        });
        await ctx().db.insertOne(collectionNames.notification_settings, {
          userId: personalUserId,
          appId,
          dashboard: true,
          email: false,
          push: true,
        });
        const sent = spy();
        expect(
          await send(emailSendMessage, {
            toUserIds: [userIdOther, personalUserId],
            subject: "Hi",
            text: "Hello",
          }),
        ).toStrictEqual({ message: "Email sent successfully." });
        expect(sent.mock.calls.map(([o]) => o.to[0]?.email)).toEqual([
          "userIdOther@bazaar.test",
        ]);
        sent.mockClear();
        expect(
          await send(emailSendCalendarInvite, {
            ...invite,
            userIds: [personalUserId],
          }),
        ).toStrictEqual({ message: "Event email sent successfully." });
        expect(sent).not.toHaveBeenCalled();
      });

      test("each invite names only its recipient and the organizer", async () => {
        await ctx().db.insertOne(collectionNames.users, {
          id: personalUserId,
          name: "Personal User",
          handle: "personal",
          email: "personal@example.com",
        });
        const sent = spy();
        expect(
          await send(emailSendCalendarInvite, {
            ...invite,
            userIds: [userIdOther, personalUserId],
          }),
        ).toStrictEqual({ message: "Event email sent successfully." });
        const icsFor = (email: string) =>
          sent.mock.calls.find(([o]) => o.to[0]?.email === email)?.[0].icalEvent
            ?.content ?? "";
        expect(sent).toHaveBeenCalledTimes(2);
        const icss = [
          icsFor("userIdOther@bazaar.test"),
          icsFor("personal@example.com"),
        ];
        for (const [ics, own, otherEmail] of [
          [icss[0], "userIdOther@bazaar.test", "personal@example.com"],
          [icss[1], "personal@example.com", "userIdOther@bazaar.test"],
        ] as const) {
          expect(ics).toContain(`ATTENDEE;CN=`);
          expect(ics).toContain(`mailto:${own}`);
          expect(ics).toContain(
            "ORGANIZER;CN=userIdOwner:mailto:userIdOwner@bazaar.test",
          );
          expect(ics).not.toContain(otherEmail);
        }
        const uid = (ics: string) => /UID:(.*)/.exec(ics)?.[1];
        expect(uid(icss[0]!)).toBe(uid(icss[1]!));
      });
    });
  });
}
