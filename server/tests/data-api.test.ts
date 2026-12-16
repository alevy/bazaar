import { ErrorTypes } from "../errors/api.ts";
import {
  collectionGetOne,
  collectionGetAll,
  // collectionSubscribeOne,
  // collectionSubscribeAll,
  collectionInsertOne,
  collectionUpdateOne,
  collectionReplaceOne,
  collectionDeleteOne,
  collectionDeleteAll,
} from "../api/collection.ts";
import {
  collectionsCreate,
  // collectionsList,
  // collectionsDrop,
} from "../api/collections.ts";
import {
  permissionsCreate,
  // permissionsList,
  permissionsDelete,
} from "../api/permissions.ts";
import {
  grantedPermissionsList,
  // grantedPermissionsSubscribe,
  grantedPermissionsDelete,
} from "../api/granted_permissions.ts";

import { collectionNames, getDbName } from "../db/names.ts";
import { unwrap } from "../types/result.ts";
import { notificationsList } from "../api/notifications.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext, createAppDB } from "./helpers/context.ts";
import { asyncTest } from "./helpers/fixtures.ts";

const testCases = getDbCases();

for (const t of testCases) {
  describe(t.name, () => {
    const ctx = useTestContext({ factory: t.factory });

    const userIdOwner = "fc8ebcd5-5751-4bd0-9266-2ae5bfdb0587";
    const userIdOther = "d41e0efe-3455-4df2-9a57-5075ce843f78";
    const userId3 = "78e29dd2-ebde-4653-ad53-8b76eebf2b80";

    const appId = "app1";
    const socketOwner = {
      userId: userIdOwner,
      appId,
    };
    const socketOther = {
      userId: userIdOther,
      appId,
    };
    const socket3 = {
      userId: userId3,
      appId,
    };
    const collectionName = "data";
    const collectionName1 = "data1";
    const collectionName1Doc1 = {
      id: "1",
      value: "test",
      arr: [1],
    };
    const collectionName1Doc2 = {
      id: "2",
      user: userIdOther, // test as string
      value: "test 2",
    };
    const collectionName1Doc3 = {
      id: "3",
      user: [userIdOther], // test as array
      value: "test 3",
    };
    const collectionName1Doc99 = {
      id: "99",
      value: "test00",
    };

    beforeEach(async () => {
      const { dbs, db, serverConfig } = ctx();
      // Create app
      const appDb = await createAppDB(
        dbs,
        getDbName(userIdOwner, appId),
        userIdOwner,
      );

      // Create users & teams
      unwrap(
        await db.insertOne(collectionNames.users, {
          id: userIdOwner,
          name: "userIdOwner",
          handle: "owner",
          email: "userIdOwner@bazaar.test",
        }),
      );
      unwrap(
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
        }),
      );
      unwrap(
        await db.insertOne(collectionNames.users, {
          id: userIdOther,
          name: "userIdOther",
          handle: "other",
          email: "userIdOther@bazaar.test",
        }),
      );
      unwrap(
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
        }),
      );
      // Signed in to the app, so anyone in it can notify them
      unwrap(
        await db.insertOne(collectionNames.app_authorizations, {
          appId,
          userId: userIdOther,
        }),
      );
      unwrap(
        await db.insertOne(collectionNames.users, {
          id: userId3,
          name: "userId3",
          handle: "user3",
          email: "userId3@bazaar.test",
        }),
      );
      unwrap(
        await db.insertOne(collectionNames.teams, {
          id: userId3,
          name: "Me",
          ownerType: "user",
          ownerId: userId3,
          primary: true,
          admins: [userId3],
          members: [],
          requests: [],
          invites: [],
        }),
      );

      // Populate some data
      unwrap(await appDb.schema.createCollection(collectionName));
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "1",
          height: 100,
          weight: 22,
          age: 14,
          name: "Zoe",
        }),
      );
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "2",
          height: 100,
          weight: 30,
          age: 10,
          name: "April",
        }),
      );
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "3",
          height: 150,
          weight: 20,
          age: 9,
          name: "Walter",
        }),
      );
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "4",
          height: 150,
          weight: 33,
          age: 8,
          name: "Mary",
        }),
      );
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "5",
          height: 90,
          weight: 18,
          age: 5,
          name: "Bob",
        }),
      );
      unwrap(
        await appDb.insertOne(collectionName, {
          id: "6",
          height: 90,
          weight: 8,
          age: 3,
          name: "Nancy",
        }),
      );

      unwrap(await appDb.schema.createCollection(collectionName1));
      unwrap(await appDb.insertOne(collectionName1, collectionName1Doc1));
      unwrap(await appDb.insertOne(collectionName1, collectionName1Doc2));
      unwrap(await appDb.insertOne(collectionName1, collectionName1Doc3));
      unwrap(await appDb.insertOne(collectionName1, collectionName1Doc99));

      // Set some permissions
      function callback(_msg) {
        // console.log(msg);
      }
      await permissionsCreate(serverConfig).call(
        socketOwner,
        {
          permission: {
            collectionName: collectionName1,
            granteeType: "any",
            types: ["read", "insert", "update", "delete"],
            filter: {
              $or: [{ user: "$user" }, { user: { $contains: "$user" } }],
            },
          },
        },
        callback,
      );
      await permissionsCreate(serverConfig).call(
        socketOwner,
        {
          permission: {
            collectionName: collectionName1,
            granteeType: "user",
            granteeId: userIdOther,
            types: ["read"],
            filter: {
              id: "1",
            },
          },
        },
        callback,
      );
      await permissionsCreate(serverConfig).call(
        socketOwner,
        {
          permission: {
            collectionName: collectionName1,
            granteeType: "user",
            granteeId: userIdOther,
            types: ["read"],
            filter: {
              id: "2",
            },
          },
          notification: {
            createNotification: true,
          },
        },
        callback,
      );

      return;
    });

    test(
      "create collection works",
      asyncTest((done) => {
        const payload = {
          collectionName: "collection2",
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              message: `Created collection: ${payload.collectionName}`,
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionsCreate(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "create collection again fails",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
        };

        function callback() {
          function reCreateCallback(data) {
            try {
              expect(data).toStrictEqual({
                error: {
                  message: `Collection already exists`,
                  type: ErrorTypes.AlreadyExists,
                },
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            void collectionsCreate(ctx().serverConfig).call(
              socketOwner,
              payload,
              reCreateCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionsCreate(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "managing permissions works (1)",
      asyncTest((done) => {
        const { serverConfig } = ctx();

        function callbackGranted2(data) {
          try {
            expect(data).toStrictEqual({
              data: [],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        function callbackDelete(data) {
          try {
            expect(data).toStrictEqual({
              message: `Deleted granted permission`,
            });
            void grantedPermissionsList(serverConfig).call(
              socket3,
              {},
              callbackGranted2,
            );
          } catch (error) {
            done(error);
          }
        }

        function callbackGranted(data) {
          try {
            expect(data).toStrictEqual({
              data: expect.arrayContaining([
                expect.objectContaining({
                  granteeId: userId3,
                  appId: appId,
                  ownerId: userIdOwner,
                  permission: expect.objectContaining({
                    collectionName: collectionName1,
                    granteeType: "user",
                    granteeId: userId3,
                    types: ["read"],
                    filter: {},
                  }),
                }),
              ]),
            });
            void grantedPermissionsDelete(serverConfig).call(
              socket3,
              { grantedPermissionId: data.data[0].id },
              callbackDelete,
            );
          } catch (error) {
            done(error);
          }
        }

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              id: data.id,
            });
            void grantedPermissionsList(serverConfig).call(
              socket3,
              {},
              callbackGranted,
            );
          } catch (error) {
            done(error);
          }
        }

        void permissionsCreate(serverConfig).call(
          socketOwner,
          {
            permission: {
              collectionName: collectionName1,
              granteeType: "user",
              granteeId: userId3,
              types: ["read"],
            },
          },
          callback,
        );
      }),
    );

    test(
      "managing permissions works (2)",
      asyncTest((done) => {
        const { serverConfig } = ctx();

        function callbackGranted2(data) {
          try {
            expect(data).toStrictEqual({
              data: [],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        function callbackDelete(data) {
          try {
            expect(data).toStrictEqual({
              message: `Permission deleted`,
            });
            void grantedPermissionsList(serverConfig).call(
              socket3,
              {},
              callbackGranted2,
            );
          } catch (error) {
            done(error);
          }
        }

        function callbackGranted(data) {
          try {
            expect(data).toStrictEqual({
              data: expect.arrayContaining([
                expect.objectContaining({
                  granteeId: userId3,
                  appId: appId,
                  ownerId: userIdOwner,
                  permission: expect.objectContaining({
                    collectionName: collectionName1,
                    granteeType: "user",
                    granteeId: userId3,
                    types: ["read"],
                    filter: {},
                  }),
                }),
              ]),
            });
            void permissionsDelete(serverConfig).call(
              socketOwner,
              { permissionId: data.data[0].permissionId },
              callbackDelete,
            );
          } catch (error) {
            done(error);
          }
        }

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              id: data.id,
            });
            void grantedPermissionsList(serverConfig).call(
              socket3,
              {},
              callbackGranted,
            );
          } catch (error) {
            done(error);
          }
        }

        void permissionsCreate(serverConfig).call(
          socketOwner,
          {
            permission: {
              collectionName: collectionName1,
              granteeType: "user",
              granteeId: userId3,
              types: ["read"],
              filter: {},
            },
          },
          callback,
        );
      }),
    );

    test(
      "insert always works for owner",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          doc: {
            id: "4",
            value: "test",
          },
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              id: "4",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionInsertOne(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "insert fails for duplicate key",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const payload = {
          collectionName: collectionName1,
          doc: {
            id: "4",
            value: "test2",
          },
        };

        function callback(data) {
          function callback2(data2) {
            try {
              expect(data2).toStrictEqual({
                error: expect.objectContaining({
                  type: ErrorTypes.AlreadyExists,
                }),
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            expect(data).toStrictEqual({
              id: "4",
            });
            void collectionInsertOne(serverConfig).call(
              socketOwner,
              payload,
              callback2,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionInsertOne(serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "read succeeds when meeting one filter condition",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          docId: "2",
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({ data: collectionName1Doc2 });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetOne(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "read succeeds when meeting other filter condition",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          docId: "1",
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({ data: collectionName1Doc1 });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetOne(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "insert fails when not meeting filter condition",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc: {
            id: "2",
            value: "test",
          },
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.NoPermission,
                message:
                  "Error inserting doc: Inserted doc does not match permission filter",
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionInsertOne(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "insert succeeds with met filter condition",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc: {
            id: "4",
            user: [userIdOther],
            value: "test 4",
          },
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              id: "4",
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionInsertOne(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "read always works for owner",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
        };

        function callback(data) {
          try {
            expect(
              data.data.sort((a, b) => {
                return a.id - b.id;
              }),
            ).toStrictEqual([
              collectionName1Doc1,
              collectionName1Doc2,
              collectionName1Doc3,
              collectionName1Doc99,
            ]);
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "read only returns valid filter condition docs",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
        };

        function callback(data) {
          try {
            expect(
              data.data.sort((a, b) => {
                return a.id - b.id;
              }),
            ).toStrictEqual([
              collectionName1Doc1,
              collectionName1Doc2,
              collectionName1Doc3,
            ]);
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "replace always works for owner",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const doc = {
          id: "1",
          newValue: "test",
        };

        const payload = {
          collectionName: collectionName1,
          doc,
          docId: doc.id,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual(doc);
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              docId: doc.id,
            };

            void collectionGetOne(serverConfig).call(
              socketOwner,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionReplaceOne(serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "replace succeeds with met filter condition (user: ['user2'])",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const docId = "3";

        const doc = {
          id: docId,
          user: [userIdOther],
          newValue: "test",
        };

        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc,
          docId: docId,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual(doc);
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              ownerId: userIdOwner,
              docId,
            };

            void collectionGetOne(serverConfig).call(
              socketOther,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionReplaceOne(serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "replace succeeds with met filter condition (user: 'user2')",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const docId = "2";

        const doc = {
          id: docId,
          user: userIdOther,
          newValue: "test",
        };

        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc,
          docId,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual(doc);
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              ownerId: userIdOwner,
              docId,
            };

            void collectionGetOne(serverConfig).call(
              socketOther,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionReplaceOne(serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    // For some reason, this test interferes with the next when using a mock CollectionDB
    test.skip("update always works for owner", (done) => {
      const { serverConfig } = ctx();
      const doc = {
        id: "1",
        value: "updated",
      };

      const payload = {
        collectionName: collectionName1,
        doc,
        docId: doc.id,
      };

      function callback() {
        function readCallback(data) {
          try {
            expect(data.data).toStrictEqual({
              id: "1",
              value: "updated",
              arr: [1],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        try {
          const readPayload = {
            collectionName: collectionName1,
            docId: "1",
          };

          void collectionGetOne(serverConfig).call(
            socketOwner,
            readPayload,
            readCallback,
          );
        } catch (error) {
          done(error);
        }
      }

      void collectionUpdateOne(serverConfig).call(
        socketOwner,
        payload,
        callback,
      );
    });

    test(
      "update handles arrays correctly",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const doc = {
          id: "1",
          arr: [],
        };

        const payload = {
          collectionName: collectionName1,
          doc,
          docId: doc.id,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual({
                id: "1",
                value: "test",
                arr: [],
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              docId: "1",
            };
            void collectionGetOne(serverConfig).call(
              socketOwner,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionUpdateOne(serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "update succeeds with met filter condition (user: ['user2'])",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const docId = "3";

        const doc = {
          id: docId,
          user: [userIdOther],
          newValue: "updated",
        };

        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc,
          docId,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual({
                ...doc,
                ...{ value: "test 3" },
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              ownerId: userIdOwner,
              docId,
            };

            void collectionGetOne(serverConfig).call(
              socketOther,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionUpdateOne(serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "update succeeds with met filter condition (user: 'user2')",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const docId = "2";

        const doc = {
          id: docId,
          user: userIdOther,
          newValue: "updated",
        };

        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          doc,
          docId,
        };

        function callback() {
          function readCallback(data) {
            try {
              expect(data.data).toStrictEqual({
                ...doc,
                ...{ value: "test 2" },
              });
              done();
            } catch (error) {
              done(error);
            }
          }

          try {
            const readPayload = {
              collectionName: collectionName1,
              ownerId: userIdOwner,
              docId,
            };

            void collectionGetOne(serverConfig).call(
              socketOther,
              readPayload,
              readCallback,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionUpdateOne(serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "delete only succeeds for valid filter condition",
      asyncTest((done) => {
        const payload = {
          collectionName: collectionName1,
          ownerId: userIdOwner,
          docId: "1",
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              error: {
                type: ErrorTypes.NoPermission,
                message: `Error deleting from ${collectionName1}: Doc does not match permission filter`,
              },
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionDeleteOne(ctx().serverConfig).call(
          socketOther,
          payload,
          callback,
        );
      }),
    );

    test(
      "read pagination works",
      asyncTest((done) => {
        const payload = {
          collectionName: "data",
          orderBy: { height: "desc", age: "asc" },
          startOffset: 1,
          endOffset: 3,
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              data: [
                // { id: 4, height: 150, weight: 33, age: 8, name: "Mary" },
                { id: "3", height: 150, weight: 20, age: 9, name: "Walter" },
                { id: "2", height: 100, weight: 30, age: 10, name: "April" },
                // { id: 1, height: 100, weight: 22, age: 14, name: "Zoe" },
                // { id: 6, height: 90, weight: 8, age: 3, name: "Nancy" },
                // { id: 5, height: 90, weight: 18, age: 5, name: "Bob" },
              ],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "read filters works",
      asyncTest((done) => {
        const payload = {
          collectionName: "data",
          orderBy: { height: "desc", age: "asc" },
          filter: {
            $or: [
              {
                height: {
                  $gt: 100,
                },
              },
              {
                weight: {
                  $gt: 10,
                  $lt: 25,
                },
              },
            ],
            age: {
              $lt: 12,
            },
          },
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              data: [
                { id: "4", height: 150, weight: 33, age: 8, name: "Mary" },
                { id: "3", height: 150, weight: 20, age: 9, name: "Walter" },
                // { id: 2, height: 100, weight: 30, age: 10, name: "April" },
                // { id: 1, height: 100, weight: 22, age: 14, name: "Zoe" },
                // { id: 6, height: 90, weight: 8, age: 3, name: "Nancy" },
                { id: "5", height: 90, weight: 18, age: 5, name: "Bob" },
              ],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "read with $in filter works",
      asyncTest((done) => {
        const payload = {
          collectionName: "data",
          orderBy: { height: "desc", age: "asc" },
          filter: {
            age: {
              $in: [8, 10, 20],
            },
          },
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              data: [
                { id: "4", height: 150, weight: 33, age: 8, name: "Mary" },
                // { id: "3", height: 150, weight: 20, age: 9, name: "Walter" },
                { id: "2", height: 100, weight: 30, age: 10, name: "April" },
                // { id: 1, height: 100, weight: 22, age: 14, name: "Zoe" },
                // { id: 6, height: 90, weight: 8, age: 3, name: "Nancy" },
                // { id: "5", height: 90, weight: 18, age: 5, name: "Bob" },
              ],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "order by string field works",
      asyncTest((done) => {
        const payload = {
          collectionName: "data",
          orderBy: { name: "asc" },
          filter: {},
        };

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              data: [
                { id: "2", height: 100, weight: 30, age: 10, name: "April" },
                { id: "5", height: 90, weight: 18, age: 5, name: "Bob" },
                { id: "4", height: 150, weight: 33, age: 8, name: "Mary" },
                { id: "6", height: 90, weight: 8, age: 3, name: "Nancy" },
                { id: "3", height: 150, weight: 20, age: 9, name: "Walter" },
                { id: "1", height: 100, weight: 22, age: 14, name: "Zoe" },
              ],
            });
            done();
          } catch (error) {
            done(error);
          }
        }

        void collectionGetAll(ctx().serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "deleteAll works for owner",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        const payload = {
          collectionName: collectionName,
        };

        function callbackVerify(data) {
          try {
            expect(data.data).toStrictEqual([]);
            done();
          } catch (error) {
            done(error);
          }
        }

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              message: `Deleted all data from ${collectionName} successfully`,
            });
            void collectionGetAll(serverConfig).call(
              socketOwner,
              { collectionName: collectionName },
              callbackVerify,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionDeleteAll(serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "deleteAll with filter only deletes matching docs",
      asyncTest((done) => {
        const { serverConfig } = ctx();
        // Use collectionName1 which has docs 1,2,3,99
        // Delete only docs where id is "99"
        const payload = {
          collectionName: collectionName1,
          filter: { id: "99" },
        };

        function callbackVerify(data) {
          try {
            // Doc 99 should be gone, docs 1,2,3 should remain
            const ids = data.data.map((d) => d.id).sort();
            expect(ids).toStrictEqual(["1", "2", "3"]);
            done();
          } catch (error) {
            done(error);
          }
        }

        function callback(data) {
          try {
            expect(data).toStrictEqual({
              message: `Deleted all data from ${collectionName1} successfully`,
            });
            void collectionGetAll(serverConfig).call(
              socketOwner,
              { collectionName: collectionName1 },
              callbackVerify,
            );
          } catch (error) {
            done(error);
          }
        }

        void collectionDeleteAll(serverConfig).call(
          socketOwner,
          payload,
          callback,
        );
      }),
    );

    test(
      "notification was created for granted permission",
      asyncTest((done) => {
        function callback(data) {
          try {
            expect(data.data).toStrictEqual([
              expect.objectContaining({
                appId: "app1",
                recipientId: userIdOther,
                senderId: userIdOwner,
                hidden: false,
                message:
                  "User userIdOwner (@owner) shared something with you in app app1.",
              }),
            ]);
            done();
          } catch (error) {
            done(error);
          }
        }

        void notificationsList(ctx().serverConfig).call(
          socketOther,
          {},
          callback,
        );
      }),
    );

    test("no notification for a grantee who doesn't use the app and doesn't know the granter", async () => {
      const { serverConfig } = ctx();
      await new Promise((resolve) => {
        void permissionsCreate(serverConfig).call(
          socketOwner,
          {
            permission: {
              collectionName: collectionName1,
              granteeType: "user",
              granteeId: userId3,
              types: ["read"],
              filter: { id: "3" },
            },
            notification: { createNotification: true },
          },
          resolve,
        );
      });
      const stored = await ctx().db.getAll(collectionNames.notifications, {
        filter: { recipientId: userId3 },
      });
      expect(stored.value).toEqual([]);
    });

    describe("the notification for a granted permission", () => {
      /** Grants to a user of the app; their new notifications */
      const grant = async (notification?: object) => {
        const of = async () =>
          unwrap(await ctx().dbs.stores.notifications.of(userIdOther));
        const before = (await of()).map((n) => n.id);
        const res = await new Promise<{
          id?: string;
          error?: { message: string };
        }>((resolve) => {
          void permissionsCreate(ctx().serverConfig).call(
            socketOwner,
            {
              permission: {
                collectionName: collectionName1,
                granteeType: "user",
                granteeId: userIdOther,
                types: ["read"],
              },
              ...(notification ? { notification } : {}),
            },
            resolve,
          );
        });
        const created = (await of()).filter((n) => !before.includes(n.id));
        return { res, created };
      };

      test("none without one", async () => {
        expect((await grant()).created).toEqual([]);
      });

      test("carries its message and path", async () => {
        const { created } = await grant({ message: "A list", path: "/l/42" });
        expect(created).toEqual([
          expect.objectContaining({ message: "A list", path: "/l/42" }),
        ]);
        expect((await grant({})).created).toEqual([
          expect.objectContaining({
            message: expect.stringContaining("shared something with you"),
          }),
        ]);
      });

      test("a path can't lead to another site", async () => {
        const { res, created } = await grant({ path: "//evil.test" });
        expect(res.error?.message).toMatch(/"notification.path"/);
        expect(created).toEqual([]);
      });

      test.each([
        [{ createNotification: true, sendMessage: "never" }, 1],
        [{ createNotification: true, sendMessage: "invite-only" }, 1],
        [{ createNotification: true }, 1],
        [{ createNotification: false, sendMessage: "never" }, 0],
        [{ createNotification: false, message: "Hi" }, 0],
        [{ sendMessage: "never" }, 0],
        [{ sendMessage: "always" }, 0],
      ])("as before with the deprecated fields: %j", async (old, count) => {
        expect((await grant(old)).created).toHaveLength(count);
      });
    });

    describe("emails for a granted permission", () => {
      /** Grants to a user; who was emailed */
      const grant = async (granteeId: string, sendMessage: string) => {
        const { serverConfig } = ctx();
        const sent = vi.spyOn(serverConfig.email, "sendBzrEmail").mockClear();
        const res = await new Promise<{ error?: unknown }>((resolve) => {
          void permissionsCreate(serverConfig).call(
            socketOwner,
            {
              permission: {
                collectionName: collectionName1,
                granteeType: "user",
                granteeId,
                types: ["read"],
                filter: { id: sendMessage },
              },
              notification: { sendMessage },
            },
            resolve,
          );
        });
        expect(res.error).toBeUndefined();
        return sent.mock.calls.map(([to]) => to);
      };
      const connect = () =>
        ctx().db.insertOne(collectionNames.contacts, {
          userId: userIdOwner,
          contactUserId: userId3,
          connected: true,
        });
      afterEach(() => {
        vi.restoreAllMocks();
      });

      test("always: a user of the app, a connected contact, no stranger", async () => {
        expect(await grant(userIdOther, "always")).toEqual([
          "userIdOther@bazaar.test",
        ]);
        expect(await grant(userId3, "always")).toEqual([]);
        await connect();
        expect(await grant(userId3, "always")).toEqual(["userId3@bazaar.test"]);
      });

      test("invite-only: only who doesn't use the app, no stranger", async () => {
        expect(await grant(userIdOther, "invite-only")).toEqual([]);
        expect(await grant(userId3, "invite-only")).toEqual([]);
        await connect();
        expect(await grant(userId3, "invite-only")).toEqual([
          "userId3@bazaar.test",
        ]);
      });
    });
  });
}
