import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import type http from "http";

import { genAuthToken } from "../controllers/login.ts";
import { server } from "../server.ts";
import { collectionNames } from "../db/names.ts";
import { localStores } from "../bazaar/stores.ts";
import { unwrap } from "../types/result.ts";
import { getFsBlobStore } from "../blob/fs.ts";
import { fillClaims } from "../bazaar/fill.ts";
import { getDbCases } from "./helpers/db-cases.ts";
import { useTestContext } from "./helpers/context.ts";
import { seedOrganization, seedUserWithTeam } from "./helpers/seed.ts";

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("icon"),
]);
const otherPng = Buffer.concat([png, Buffer.from("2")]);

for (const { factory, name } of getDbCases()) {
  describe(`${name}: app listings`, () => {
    const ctx = useTestContext({ factory });
    let app: http.Server;
    let blobDir: string;

    const payer = "a1b2c3d4-0000-4000-8000-000000000001";
    const free = "a1b2c3d4-0000-4000-8000-000000000002";
    const org = "a1b2c3d4-0000-4000-8000-0000000000aa";

    const token = (userId: string) =>
      genAuthToken(userId, ctx().serverConfig.jwtPrivateKey);
    const put = (userId: string, url: string, body: object) =>
      request(app)
        .put(`/api/v1${url}`)
        .set("Authorization", `Bearer ${token(userId)}`)
        .send(body);
    const putIcon = (userId: string, appId: string, data: Buffer) =>
      request(app)
        .put(`/api/v1/apps/${appId}/listing/icon`)
        .set("Authorization", `Bearer ${token(userId)}`)
        .attach("icon", data, "icon.png");
    const profile = (handle: string) =>
      request(app).get(`/api/v1/profiles/handle/${handle}`);
    const addApp = (
      id: string,
      ownerId: string,
      fields: Record<string, unknown> = {},
    ) =>
      ctx().db.insertOne(collectionNames.apps, {
        id,
        ownerId,
        name: `App ${id}`,
        url: `https://${id}.example.com`,
        redirectUris: [`https://${id}.example.com`],
        ...fields,
      });

    beforeEach(async () => {
      const { db, dbs, serverConfig } = ctx();
      blobDir = fs.mkdtempSync(path.join(os.tmpdir(), "listings-"));
      const sc = serverConfig as unknown as Record<string, unknown>;
      sc.blobStore = getFsBlobStore(blobDir);
      sc.frontendDir = "./";
      app = server(serverConfig);

      await seedUserWithTeam(db, payer, {
        handle: "payer",
      });
      await seedUserWithTeam(db, free, { handle: "free" });
      await seedOrganization(db, org, [free], { handle: "freeorg" });
      unwrap(await fillClaims(localStores(dbs.stores)));
      unwrap(await addApp("paid-app", payer));
      unwrap(await addApp("free-app", free));
      unwrap(await addApp("org-app", org, { ownerType: "org" }));
    });

    afterEach(() => {
      app.close();
      fs.rmSync(blobDir, { recursive: true, force: true });
    });

    it("shows a user's listed apps on their profile", async () => {
      const res = await put(payer, "/apps/paid-app/listing", {
        listed: true,
        tagline: "  Puzzles every day ",
      });
      expect(res.status).toBe(200);
      expect(res.body.listing).toEqual({
        listed: true,
        tagline: "Puzzles every day",
      });

      const shown = await profile("payer");
      expect(shown.body).toEqual({
        id: payer,
        handle: "payer",
        name: `User ${payer}`,
        type: "user",
        apps: [
          {
            id: "paid-app",
            name: "App paid-app",
            url: "https://paid-app.example.com",
            tagline: "Puzzles every day",
          },
        ],
      });
    });

    it("refuses someone who doesn't manage the app", async () => {
      const res = await put(free, "/apps/paid-app/listing", { listed: true });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("You do not own this app");
    });

    it("refuses a tagline over 80 characters", async () => {
      const res = await put(payer, "/apps/paid-app/listing", {
        listed: true,
        tagline: "x".repeat(81),
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/tagline/);
    });

    it("shows an org's listed apps", async () => {
      expect(
        (await put(free, "/apps/org-app/listing", { listed: true })).status,
      ).toBe(200);
      // The admin's own app isn't the org's
      expect((await profile("freeorg")).body).toEqual({
        id: org,
        handle: "freeorg",
        name: `Org ${org}`,
        type: "org",
        apps: [
          {
            id: "org-app",
            name: "App org-app",
            url: "https://org-app.example.com",
          },
        ],
      });
    });

    it("leaves out unlisted and deleted apps", async () => {
      unwrap(
        await addApp("gone-app", payer, {
          listing: { listed: true },
          deletedAt: new Date(),
        }),
      );
      unwrap(await addApp("hidden-app", payer, { listing: { listed: false } }));
      expect((await profile("payer")).body.apps).toEqual([]);
    });

    it("stores, serves and replaces an icon", async () => {
      const res = await putIcon(payer, "paid-app", png);
      expect(res.status).toBe(200);
      const url: string = res.body.listing.iconUrl;
      expect(url).toMatch(/^\/api\/v1\/listings\/paid-app\/[0-9a-f]{64}$/);
      expect(res.body.listing.listed).toBe(false);

      const served = await request(app).get(url);
      expect(served.status).toBe(200);
      expect(served.headers["content-type"]).toBe("image/png");
      expect(served.headers["x-content-type-options"]).toBe("nosniff");
      expect(served.headers["content-security-policy"]).toBe(
        "default-src 'none'",
      );
      expect(Buffer.from(served.body)).toEqual(png);

      const replaced = await putIcon(payer, "paid-app", otherPng);
      expect(replaced.status).toBe(200);
      expect(replaced.body.listing.iconUrl).not.toBe(url);
      expect((await request(app).get(url)).status).toBe(404);

      const removed = await request(app)
        .delete("/api/v1/apps/paid-app/listing/icon")
        .set("Authorization", `Bearer ${token(payer)}`);
      expect(removed.status).toBe(200);
      expect(removed.body.listing).toEqual({ listed: false });
      expect(
        (await request(app).get(replaced.body.listing.iconUrl)).status,
      ).toBe(404);
    });

    it("keeps icons in the public store, at icons/", async () => {
      const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "public-"));
      const sc = ctx().serverConfig as unknown as Record<string, unknown>;
      sc.publicBlobStore = getFsBlobStore(publicDir);
      app.close();
      app = server(ctx().serverConfig);
      try {
        const res = await putIcon(payer, "paid-app", png);
        const sha = (res.body.listing.iconUrl as string).split("/").pop()!;
        const key = path.join("icons", "paid-app", sha);
        expect(fs.readFileSync(path.join(publicDir, key))).toEqual(png);
        expect(fs.existsSync(path.join(blobDir, key))).toBe(false);
        expect((await request(app).get(res.body.listing.iconUrl)).status).toBe(
          200,
        );

        await request(app)
          .delete("/api/v1/apps/paid-app/listing/icon")
          .set("Authorization", `Bearer ${token(payer)}`);
        expect(fs.existsSync(path.join(publicDir, key))).toBe(false);
      } finally {
        fs.rmSync(publicDir, { recursive: true, force: true });
      }
    });

    it("refuses icons that aren't PNG, JPEG or WebP, or too large", async () => {
      const svg = await putIcon(payer, "paid-app", Buffer.from("<svg></svg>"));
      expect(svg.status).toBe(400);
      expect(svg.body.message).toBe("The icon must be a PNG, JPEG or WebP");
      const big = await putIcon(
        payer,
        "paid-app",
        Buffer.concat([png, Buffer.alloc(256 * 1024)]),
      );
      expect(big.status).toBe(413);
      expect(big.body.message).toBe("The icon can be at most 256 KB");
    });

    it("doesn't serve paths outside the listings", async () => {
      const res = await request(app).get(
        `/api/v1/listings/..%2F..%2Fetc/${"0".repeat(64)}`,
      );
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Icon not found");
    });
  });
}
