/**
 * Starts a mock Bazaar: in memory, one app and its owner, anyone logs in
 * with any email. `mock.ts` is the public mock; Bazaar's cloud starts its own
 * with this too.
 */
import parseArgs from "minimist";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { server } from "@bzr/bazaar-server/server.ts";
import { getMockDbFactory } from "@bzr/bazaar-server/db/factory/mock.ts";
import { AppData } from "@bzr/bazaar-server/appdata/index.ts";
import {
  createBazaarStores,
  type BazaarStores,
} from "@bzr/bazaar-server/bazaar/stores.ts";
import {
  createLocalStores,
  type LocalStores,
} from "@bzr/bazaar-server/bazaar/local.ts";
import { fillClaims } from "@bzr/bazaar-server/bazaar/fill.ts";
import { migrateBazaar } from "@bzr/bazaar-server/db/lifecycle/migrate.ts";
import { mockWatchdog } from "@bzr/bazaar-server/utils/watchdog.ts";
import { createApiUsage } from "@bzr/bazaar-server/utils/api-usage.ts";
import { envType } from "@bzr/bazaar-server/utils/names.ts";
import { pushFromEnv } from "@bzr/bazaar-server/push/env.ts";
import {
  createWebPushSender,
  generateVapidKeys,
} from "@bzr/bazaar-server/push/webpush.ts";
import { mockEmail } from "@bzr/bazaar-server/email/mock.ts";
import { getFsBlobStore } from "@bzr/bazaar-server/blob/fs.ts";
import type { ServerConfig } from "@bzr/bazaar-server/types/config.ts";
import type { DBFactory } from "@bzr/bazaar-server/db/factory/types.ts";
import type { UserRecord } from "@bzr/bazaar-server/types/db-records.ts";

export interface MockArgs {
  appId: string;
  appName: string;
  appUrl: string;
  redirectUris: string[];
  ownerEmail: string;
  port: number;
  /** -c: config file (public mock) */
  config?: string;
}

/** The app owner's user ID */
export const ownerId = "test";

function parse(help: string[]): MockArgs {
  const args = parseArgs(process.argv.slice(2), {
    boolean: "h",
    string: ["c"],
    default: {
      i: "test",
      n: "Test App",
      o: "owner@example.com",
      r: [],
      u: "http://localhost:8080",
      p: 3377,
      h: false,
    },
  });
  if (args.h === true) {
    for (const line of help) console.log(line);
    process.exit(0);
  }
  const r = (Array.isArray(args.r) ? args.r : [args.r]) as string[];
  return {
    appId: String(args.i),
    appName: String(args.n),
    appUrl: String(args.u),
    redirectUris: r.length === 0 ? [String(args.u)] : r,
    ownerEmail: String(args.o),
    port: Number(args.p),
    config: args.c,
  };
}

// Published tarball: workflow copies the dashboard into dist/frontend.
// Monorepo (src/ or dist/): the Vite build is frontend/dist.
function resolveFrontendDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const published = here + "/frontend";
  if (existsSync(published)) return published;
  for (const up of ["/../../frontend/dist", "/../../../frontend/dist"]) {
    if (existsSync(here + up)) return here + up;
  }
  return here + "/../../frontend/dist";
}

/** The mock's tables, stores and app DBs */
export interface MockDbs {
  local: LocalStores;
  stores: BazaarStores;
  appData: AppData;
}

/** Core's, in memory */
async function coreDbs(factory: DBFactory): Promise<MockDbs> {
  const bazaar = await factory.openTable("bazaar");
  await migrateBazaar(bazaar);
  const local = createLocalStores(bazaar);
  const stores = createBazaarStores(local, () => appData);
  const appData = new AppData(factory, stores);
  return { local, stores, appData };
}

export async function runMock(options: {
  version: string;
  help: string[];
  /** Builds the tables, stores and app DBs (default: core's) */
  dbs?(factory: DBFactory): Promise<MockDbs>;
  /** Fields of the app owner */
  owner?: Partial<UserRecord> & Record<string, unknown>;
  /** The dashboard build to serve (default: core's) */
  frontendDir?: string;
  /** Before it listens: routes, seeded data */
  configure?(
    config: ServerConfig,
    stores: BazaarStores,
    args: MockArgs,
  ): Promise<void> | void;
}): Promise<void> {
  const args = parse(options.help);

  const factory = getMockDbFactory();
  const { local, stores, appData } = await (options.dbs ?? coreDbs)(factory);

  // The app's owner, so logging in with their email manages the app
  const now = new Date().toISOString();
  await local.teams.insert({
    id: ownerId,
    name: "Me",
    ownerType: "user",
    ownerId,
    primary: true,
    createdAt: now,
    admins: [ownerId],
    members: [],
    requests: [],
    invites: [],
  });
  await local.users.insert({
    id: ownerId,
    email: args.ownerEmail,
    handle: "owner",
    name: "App Owner",
    createdAt: now,
    emailVerified: true,
    ...options.owner,
  });
  // Their handle and email claimed
  await fillClaims(local);

  await stores.apps.insert({
    id: args.appId,
    ownerId,
    name: args.appName,
    url: args.appUrl,
    redirectUris: args.redirectUris,
  });

  const config: ServerConfig = {
    env: envType.mock,
    stores,
    appData,
    watchdog: mockWatchdog(),
    apiUsage: createApiUsage(stores, 5000),
    email: mockEmail,
    // Real pushes, to the app's devices: VAPID_* or a key pair per start
    push: mockPush(),
    jwtPublicKey: `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsjtaLeuUhM+1iV3zQHh/
AO8Ehu7i7c/Gk+McK0nXs8ieAlSIbAZKpFU/7/SQM+mNVOlvjih1kqVZrjrVpOj5
XDPn5VTs3gRoDPyqar16+BSxildsEBhNTdMLg4qZIeK0EQ019h6RKECrQh4xJN/L
8dA3qXu1QA+l3CCiIKxDI4pa5Vf2toyJY2sJzE3nWwEJ0dD1wHXIPfCp2KxTjJV5
2O1B1z1UlGUDcbsuHYWlaLxCdPa6LfGatgILPZu88PGHf0R0vl5JD987ovT+K9UZ
SHRO4yHVHpNNzyTldD5u5p/TvrHYfleX8TKaH7Dd3sx9sqAFWJzKE0GmxBmYccSp
+QIDAQAB
-----END PUBLIC KEY-----`,
    jwtPrivateKey: `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCyO1ot65SEz7WJ
XfNAeH8A7wSG7uLtz8aT4xwrSdezyJ4CVIhsBkqkVT/v9JAz6Y1U6W+OKHWSpVmu
OtWk6PlcM+flVOzeBGgM/KpqvXr4FLGKV2wQGE1N0wuDipkh4rQRDTX2HpEoQKtC
HjEk38vx0Depe7VAD6XcIKIgrEMjilrlV/a2jIljawnMTedbAQnR0PXAdcg98KnY
rFOMlXnY7UHXPVSUZQNxuy4dhaVovEJ09rot8Zq2Ags9m7zw8Yd/RHS+XkkP3zui
9P4r1RlIdE7jIdUek03PJOV0Pm7mn9O+sdh+V5fxMpofsN3ezH2yoAVYnMoTQabE
GZhxxKn5AgMBAAECggEAAN1e67y294VTZi+38D9fA/mCxAMYf6E133e+pjWmm24x
x+22mXbF81YYA/QOX/w8iHjmIo8iKQg3NYoYIu5CCVQNJEbNLBFizh4gG4rNmm51
8A39h1R2Ujhw8VwSjcsZwHxcShiSVjBK7xYnribAwA7UQpKuYSRa06+eC+NEvQ4Y
uzi8bZ5dtK7cj/ErJC5zYzffskOO2G7bSXRZnz5qWX918ooEnOqf+kTGl2SNBHUf
3XolN4sdpi1iQe3uatp07A6qYkL9vUJMzEKpOus6SC0FqMYgGBPWHYSDsovVNQAj
mh/kOpep9jzMRFrMKSLxpUg/ahsJ6TKeq+dQxhhecwKBgQD0pdMUsUEB1TH4UGxr
8v5VqsCH+ACSwMbWGKfz01XdUKq6Ta/80LWDhQfuknKfMY6wKz1SE/8Y3UMShoJz
R0Qtl625oxl8Qt3pNLNXCpplnMBMCBgzAxZxunTvZBW5CemZXXolVR2LgPCKWnJJ
Tk83M99nYoDvyJJunWq48SWBlwKBgQC6gJJlQ6R5pCX6No/2ylJT6Zx6+8DvnLIJ
Y4Gdex32gbQKh57u1Hti+PLbkr4aas5O2EZjHmA5QfK2Y84bHNRdixBnildX/eXS
XmADaYksU/E5r+wxF/lxmds8yLGr4PEbVOCtbkjfZ5F+/sIftvhdeTqzvLAkR4UO
WMWRld6C7wKBgD1oSh1NiKWvH8XWWgCWk6RpIb5/T5WGceJXegDHsSvGDbSJv3zT
3lvOznjhpYez5r7te4zYnBVfpHBH9wJ8hu5yvhZ0i/cWyaC5q7JTZQHQYKw08+4J
/l45kRRtqM4zYMEwJ3KrdKkJilcP8NPZpiSTDqZioT6Ot8KwHJOjY+itAoGANdVI
7Ivy3N3BzJCVS5Io42nKLkGe9ksPpOAhGLjh9DaKJoPxH1Ub7HyZdUHNN8jelimd
X5zz/3MGwRjb9D2FGx858/kdrxttjCSLqFB9NNtiBNm/3ofiC6VygAAaMNe0IMSG
OelchYfamoKkvAzPcgO9KwZq/X3bbUG4fYZ5/OcCgYBcrbJ68CjR1C7N2ICJ4GWX
/zM2wHWZsth2+8YGRLw1uQGcoJZn1cUoGxiL3vvaWm/+l//y3PvEsKNdN6pBlhUl
mtpg9eFgsvY4M//TbU8UDgmlXqzx23kAt1YkJtKIrFaaTlGIB3c4khkW2rKRoL8U
iQ+PUkbhBV9el/zBNrWLtA==
-----END PRIVATE KEY-----`,
    frontendDir: options.frontendDir ?? resolveFrontendDir(),
    version: options.version,
    blobStore: getFsBlobStore(".db/blobs/"),
    getDataLocation: async () => undefined,
  };
  await options.configure?.(config, stores, args);

  server(config).listen(args.port, () => {
    const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
    console.log(
      `Running mock Bazaar server at: ${green(`http://localhost:${args.port}`)}`,
    );
    console.log(``);
    console.log(`App ID is ${args.appId}`);
    console.log(`App owner logs in as ${args.ownerEmail}`);
    console.log(`App URL is ${args.appUrl}`);
    console.log(`Redirect URIs are ${args.redirectUris.join(", ")}`);
    console.log(`Use any email to sign up / log in (no code required)`);
    console.log(``);
  });
}

function mockPush() {
  const fromEnv = pushFromEnv(process.env);
  if (fromEnv.success && fromEnv.value) return fromEnv.value;
  return createWebPushSender({
    ...generateVapidKeys(),
    subject: "mailto:bazaar@example.test",
  });
}
