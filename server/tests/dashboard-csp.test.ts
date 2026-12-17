import request from "supertest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { server } from "../server.ts";
import { getMockDbFactory } from "../db/factory/mock.ts";
import { openTestDbs, type TestDbs } from "./helpers/context.ts";
import { envType } from "../utils/names.ts";
import { mockWatchdog } from "../utils/watchdog.ts";
import { mockEmail } from "../email/mock.ts";
import { httpLogger } from "../logger.ts";
import { jwtPublicKey, jwtPrivateKey } from "./helpers/test-keys.ts";
import type { ServerConfig } from "../types/config.ts";

const factory = getMockDbFactory();
let dbs: TestDbs;

const frontendDir = mkdtempSync(join(tmpdir(), "bazaar-csp-"));
writeFileSync(join(frontendDir, "index.html"), "<!doctype html><div id=app>");
mkdirSync(join(frontendDir, "assets"));
writeFileSync(join(frontendDir, "assets", "index.js"), "export {};");

function app(extensions?: ServerConfig["extensions"]) {
  return server({
    env: envType.test,
    stores: dbs.stores,
    appData: dbs.appData,
    watchdog: mockWatchdog(),
    email: mockEmail,
    jwtPublicKey,
    jwtPrivateKey,
    frontendDir,
    extensions,
  } as unknown as ServerConfig);
}

const header = "content-security-policy-report-only";

describe("dashboard CSP", () => {
  beforeEach(async () => {
    dbs = await openTestDbs(factory, factory);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await dbs.reset();
  });

  it("sends the policy, report-only, on the dashboard's HTML", async () => {
    for (const path of ["/", "/login", "/oauth2?client_id=a", "/l/x"]) {
      const res = await request(app()).get(path).set("Accept", "text/html");
      expect(res.status).toBe(200);
      expect(res.headers["content-security-policy"]).toBeUndefined();
      const policy = res.headers[header] as string;
      expect(policy.split("; ")).toEqual([
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "report-uri /api/v1/csp-report",
      ]);
    }
  });

  it("no other site may frame any page", async () => {
    for (const path of [
      "/",
      "/index.html",
      "/connect",
      "/m/social",
      "/m/org",
    ]) {
      const res = await request(app()).get(path).set("Accept", "text/html");
      expect(res.status).toBe(200);
      expect(res.text).toContain("<div id=app>");
      expect(res.headers["x-frame-options"]).toBe("DENY");
    }
  });

  it("adds the sources a deployment allows", async () => {
    const res = await request(
      app({
        csp: {
          script: ["https://js.example.com"],
          connect: ["https://api.example.com"],
          img: ["https://img.example.com"],
          frame: ["https://frame.example.com"],
        },
      }),
    )
      .get("/")
      .set("Accept", "text/html");
    const policy = (res.headers[header] as string).split("; ");
    expect(policy).toContain("script-src 'self' https://js.example.com");
    expect(policy).toContain("connect-src 'self' https://api.example.com");
    expect(policy).toContain("img-src 'self' data: https://img.example.com");
    expect(policy).toContain("frame-src https://frame.example.com");
  });

  it("leaves assets and the API alone", async () => {
    const asset = await request(app()).get("/assets/index.js");
    expect(asset.status).toBe(200);
    expect(asset.headers[header]).toBeUndefined();
    const api = await request(app()).get("/api/v1/users");
    expect(api.headers[header]).toBeUndefined();
  });

  it("logs reports, without login, cut to 2000 characters", async () => {
    const warn = vi.spyOn(httpLogger, "warn").mockImplementation(() => {});
    const res = await request(app())
      .post("/api/v1/csp-report")
      .set("Content-Type", "application/csp-report")
      .send(
        JSON.stringify({
          "csp-report": {
            "violated-directive": "script-src-elem",
            "blocked-uri": "inline",
            sample: "x".repeat(5000),
          },
        }),
      );
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledOnce();
    const [fields, msg] = warn.mock.calls[0] as unknown as [
      { report: string },
      string,
    ];
    expect(msg).toBe("CSP violation");
    expect(fields.report.length).toBe(2000);
    expect(fields.report).toContain('"violated-directive":"script-src-elem"');
  });

  it("refuses reports over 16 KB", async () => {
    const warn = vi.spyOn(httpLogger, "warn").mockImplementation(() => {});
    const res = await request(app())
      .post("/api/v1/csp-report")
      .set("Content-Type", "application/csp-report")
      .send(JSON.stringify({ "csp-report": { sample: "x".repeat(17000) } }));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ message: "The request is too large" });
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), "CSP violation");
  });
});
