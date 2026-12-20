import { vi } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import { io, type Socket } from "socket.io-client";

import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext, createAppDB } from "./helpers/context.ts";
import { bazaarDb } from "./helpers/bazaar-db.ts";
import { collectionNames, getDbName } from "../db/names.ts";
import { ErrorTypes } from "../errors/api.ts";
import {
  maxSubscriptionsPerSocket,
  maxSubscriptionsPerUser,
} from "../limits/constants.ts";
import { maxFilterTerms } from "../db/filter/filter.ts";
import { unwrap } from "../types/result.ts";
import { server } from "../server.ts";
import type { ServerConfig } from "../types/config.ts";
import { hashSecret } from "../utils/secret-hash.ts";

vi.mock("../audit/retention.ts", () => ({
  resolveAuditRetention: async () => ({
    shouldLog: true,
    userRetentionDays: 7,
  }),
}));

const me = "11111111-1111-4111-8111-111111111111";
const appId = "robust-app";
const col = "notes";

for (const { factory, name } of getDbCases()) {
  describe(`Socket robustness [${name}]`, () => {
    const ctx = useTestContext({ factory });
    let real: http.Server;
    let socket: Socket;
    let crashes: unknown[];
    const onCrash = (e: unknown) => crashes.push(e);
    const auditLog = vi.fn();

    beforeEach(async () => {
      crashes = [];
      auditLog.mockClear();
      // What exits the process in production (server/app.ts)
      process.on("unhandledRejection", onCrash);
      process.on("uncaughtException", onCrash);

      const { dbs, db, serverConfig } = ctx();
      unwrap(
        await db.insertOne(collectionNames.users, {
          id: me,
          handle: "metoo",
          name: "Me",
          email: "me@example.com",
        }),
      );
      unwrap(
        await db.insertOne(collectionNames.teams, {
          id: me,
          name: "Me",
          ownerType: "user",
          ownerId: me,
          primary: true,
          admins: [me],
          members: [],
          requests: [],
          invites: [],
        }),
      );
      unwrap(
        await db.insertOne(collectionNames.apps, {
          id: appId,
          ownerId: me,
          name: "App",
          url: "http://localhost:5199",
          redirectUris: [],
        }),
      );
      const inAnHour = new Date(Date.now() + 3600_000);
      unwrap(
        await bazaarDb(dbs).insertOne(collectionNames.sessions, {
          userId: me,
          appId,
          accessTokenHash: hashSecret("token-live"),
          accessTokenExpiresAt: inAnHour,
          refreshTokenHash: hashSecret("refresh-live"),
          refreshTokenExpiresAt: inAnHour,
          scope: "openid",
          created: new Date(),
        }),
      );
      const appDb = await createAppDB(dbs, getDbName(me, appId), me);
      unwrap(await appDb.schema.createCollection(col));

      real = server({
        ...serverConfig,
        frontendDir: "./",
        auditLog: { categories: ["mutation"] },
        auditLogger: { log: auditLog },
      } as unknown as ServerConfig);
      await new Promise<void>((resolve) => real.listen(0, resolve));
      socket = await connect();
    });

    const others: Socket[] = [];
    async function connect() {
      const { port } = real.address() as AddressInfo;
      const s = io(`http://localhost:${port}`, {
        auth: { token: "token-live" },
        transports: ["websocket"],
      });
      await new Promise<void>((resolve, reject) => {
        s.once("connect", resolve);
        s.once("connect_error", reject);
      });
      return s;
    }

    afterEach(async () => {
      socket.close();
      for (const s of others.splice(0)) s.close();
      // Disconnects the sockets too, so their app DBs get released
      await new Promise((resolve) => real.close(resolve));
      process.off("unhandledRejection", onCrash);
      process.off("uncaughtException", onCrash);
    });

    /** Time for what the last packets started to fail, then proof it still answers */
    async function stillAnswers() {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(crashes).toEqual([]);
      const answer = await socket.emitWithAck("v1:collection:getAll", {
        collectionName: col,
      });
      expect(answer.error).toBeUndefined();
    }

    describe("no ack", () => {
      it("survives an audited event with an invalid payload", async () => {
        socket.emit("v1:collection:deleteOne", {});
        await stillAnswers();
      });

      it("survives an audited event with no arguments at all", async () => {
        socket.emit("v1:collection:deleteOne");
        await stillAnswers();
      });

      it("survives an event with something else for an ack", async () => {
        socket.emit("v1:collection:deleteOne", {}, 5);
        socket.emit("v1:collection:getAll", {}, 5);
        await stillAnswers();
      });

      it("survives an unaudited event", async () => {
        socket.emit("v1:collection:subscribeAll", {});
        await stillAnswers();
      });

      it("still runs the call and writes its audit row", async () => {
        const { dbs } = ctx();
        const appDb = await createAppDB(dbs, getDbName(me, appId), me);
        unwrap(await appDb.insertOne(col, { id: "d1", val: 1 }));

        socket.emit("v1:collection:deleteOne", {
          collectionName: col,
          docId: "d1",
        });
        await stillAnswers();

        expect(unwrap(await appDb.getOne(col, "d1"))).toBeNull();
        expect(auditLog).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "v1:collection:deleteOne",
            actorId: me,
            docId: "d1",
            success: true,
          }),
          7,
        );
      });

      it("still answers an ack through the audit wrapper", async () => {
        const answer = await socket.emitWithAck("v1:collection:deleteOne", {});
        expect(answer.error.message).toContain("collectionName");
        await stillAnswers();
      });
    });

    it("drops a numeric event name", async () => {
      socket.emit(5 as unknown as string, {});
      await stillAnswers();
    });

    describe("subscription cap", () => {
      const subscribe = () =>
        socket.emitWithAck("v1:collection:subscribeAll", {
          collectionName: col,
        });

      it("refuses a burst past the cap, also with the rest in flight", async () => {
        const answers = await Promise.all(
          Array.from({ length: maxSubscriptionsPerSocket + 20 }, subscribe),
        );
        const refused = answers.filter((a) => a.error != null);
        expect(answers.filter((a) => a.data != null)).toHaveLength(
          maxSubscriptionsPerSocket,
        );
        expect(refused).toHaveLength(20);
        expect(refused[0].error.type).toBe(ErrorTypes.RequestLimit);
        expect(refused[0].error.message).toBe(
          `A connection can hold ${maxSubscriptionsPerSocket} subscriptions. Unsubscribe from some first.`,
        );
      });

      it("counts every kind of subscription, and frees a place on unsubscribe", async () => {
        const answers = await Promise.all(
          Array.from({ length: maxSubscriptionsPerSocket }, subscribe),
        );
        const handle = answers[0].data as string;

        for (const event of [
          "v1:contacts:subscribe",
          "v1:notifications:subscribe",
          "v1:links:subscribe",
          "v1:granted_permissions:subscribe",
        ]) {
          const refused = await socket.emitWithAck(event, {});
          expect(refused.error?.type, event).toBe(ErrorTypes.RequestLimit);
        }
        expect((await subscribe()).error?.type).toBe(ErrorTypes.RequestLimit);

        const left = await socket.emitWithAck(
          "v1:collection:unsubscribe",
          handle,
        );
        expect(left.message).toContain("Unsubscribed");
        expect((await subscribe()).data).toEqual(expect.any(String));
      });

      it("caps the user's subscriptions to the app across connections", async () => {
        const subscribeOn = (s: Socket) =>
          s.emitWithAck("v1:collection:subscribeAll", { collectionName: col });
        const sockets = [socket];
        while (
          sockets.length * maxSubscriptionsPerSocket <
          maxSubscriptionsPerUser
        ) {
          const s = await connect();
          others.push(s);
          sockets.push(s);
        }
        for (const s of sockets) {
          const answers = await Promise.all(
            Array.from({ length: maxSubscriptionsPerSocket }, () =>
              subscribeOn(s),
            ),
          );
          expect(answers.every((a) => a.data != null)).toBe(true);
        }

        const extra = await connect();
        others.push(extra);
        const refused = await subscribeOn(extra);
        expect(refused.error?.type).toBe(ErrorTypes.RequestLimit);
        expect(refused.error?.message).toBe(
          `You can hold ${maxSubscriptionsPerUser} subscriptions in this app across connections. Unsubscribe from some first.`,
        );

        // A closed connection frees its places
        socket.close();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect((await subscribeOn(extra)).data).toEqual(expect.any(String));
      });
    });

    describe("filter size", () => {
      /** A filter of `n` terms: an `$or` of n - 1 conditions */
      const filterOf = (n: number) => ({
        $or: Array.from({ length: n - 1 }, (_, i) => ({
          [("k" + i + ".a").padEnd(255, ".a")]: i,
        })),
      });

      it("refuses a subscription filter over the most terms", async () => {
        const refused = await socket.emitWithAck("v1:collection:subscribeAll", {
          collectionName: col,
          filter: filterOf(maxFilterTerms + 1),
        });
        expect(refused.error?.type).toBe(ErrorTypes.BadRequest);
        expect(refused.error?.message).toContain(
          `filter can have at most ${maxFilterTerms} terms`,
        );
      });

      it("takes one at the most terms", async () => {
        const taken = await socket.emitWithAck("v1:collection:subscribeAll", {
          collectionName: col,
          filter: filterOf(maxFilterTerms),
        });
        expect(taken.data).toEqual(expect.any(String));
      });
    });
  });
}
