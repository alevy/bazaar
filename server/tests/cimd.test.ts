import http from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";

import {
  clearMetadataCache,
  clientFromMetadata,
  isPublicAddress,
  metadataDeps,
  metadataUrl,
} from "../tools/cimd.ts";

const ID = "https://client.example/oauth/client.json";
const PUBLIC = "93.184.215.14";

const doc = (over: Record<string, unknown> = {}) => ({
  client_id: ID,
  client_name: "Some Client",
  redirect_uris: [
    "https://client.example/callback",
    "http://127.0.0.1:3118/callback",
  ],
  token_endpoint_auth_method: "none",
  ...over,
});

describe("Client ID Metadata Documents", () => {
  let server: http.Server;
  let port: number;
  /** What the server answers next */
  let answer: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let requests = 0;
  /** The address each request was pinned to */
  const pinned: string[] = [];
  let addresses: { address: string; family: number }[];
  const real = { ...metadataDeps };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requests++;
      answer(req, res);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    metadataDeps.lookup = async () => addresses;
    // The local server stands in for the host; the lookup the request was
    // given must answer with the address that was checked
    metadataDeps.request = (options, cb) => {
      const lookup = options.lookup as LookupFunction;
      lookup(options.host as string, {}, (_e, address) => {
        pinned.push(address as string);
      });
      return http.request(
        {
          host: "127.0.0.1",
          port,
          path: options.path,
          method: options.method,
          headers: options.headers,
        },
        cb,
      );
    };
  });
  afterAll(async () => {
    Object.assign(metadataDeps, real);
    await new Promise((r) => server.close(r));
  });
  beforeEach(() => {
    clearMetadataCache();
    requests = 0;
    pinned.length = 0;
    addresses = [{ address: PUBLIC, family: 4 }];
    answer = (_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(doc()));
    };
  });

  const refused = async (id = ID) => {
    const found = await clientFromMetadata(id);
    expect("error" in found, JSON.stringify(found)).toBe(true);
    return (found as { error: string }).error;
  };

  it("reads a client from its document, connecting to the checked address", async () => {
    const found = await clientFromMetadata(ID);
    expect(found).toEqual({
      client: {
        id: ID,
        name: "Some Client",
        host: "client.example",
        redirectUris: doc().redirect_uris,
      },
    });
    expect(pinned).toEqual([PUBLIC]);
  });

  it("caches a document", async () => {
    await clientFromMetadata(ID);
    await clientFromMetadata(ID);
    expect(requests).toBe(1);
  });

  it("names a client without a usable name by its host", async () => {
    answer = (_req, res) =>
      res.end(JSON.stringify(doc({ client_name: "x".repeat(81) })));
    const found = await clientFromMetadata(ID);
    expect("client" in found && found.client.name).toBe("client.example");
  });

  it("refuses client IDs that aren't https URLs with a path, without fetching", async () => {
    for (const id of [
      "http://client.example/client.json",
      "https://client.example",
      "https://client.example/",
      "https://client.example/a#b",
      "https://user@client.example/a",
      "https://client.example/a/../b",
      "https://client.example/./b",
      "https://CLIENT.example/a",
      `https://client.example/${"a".repeat(600)}`,
      "bzr-cli-ish",
    ]) {
      expect(metadataUrl(id), id).toBeUndefined();
      expect(await refused(id)).toMatch(/^client_id must be an https URL/);
    }
    expect(requests).toBe(0);
  });

  it("refuses hosts on private, loopback or link-local addresses", async () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "64:ff9b::a00:1",
      "2002:a00:1::1",
    ]) {
      clearMetadataCache();
      addresses = [{ address, family: address.includes(":") ? 6 : 4 }];
      expect(await refused(), address).toMatch(/isn't on a public address/);
    }
    expect(requests).toBe(0);
    expect(isPublicAddress(PUBLIC)).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
  });

  it("refuses a host with any private address among public ones", async () => {
    addresses = [
      { address: PUBLIC, family: 4 },
      { address: "10.0.0.1", family: 4 },
    ];
    expect(await refused()).toMatch(/isn't on a public address/);
    expect(requests).toBe(0);
  });

  it("refuses a host that doesn't resolve", async () => {
    addresses = [];
    expect(await refused()).toMatch(/doesn't resolve/);
  });

  it("doesn't follow redirects", async () => {
    answer = (_req, res) => {
      res.statusCode = 302;
      res.setHeader("location", "http://169.254.169.254/");
      res.end();
    };
    expect(await refused()).toMatch(/redirects \(302\), which isn't followed/);
    expect(requests).toBe(1);
  });

  it("refuses other statuses, non-JSON and documents too large", async () => {
    answer = (_req, res) => {
      res.statusCode = 404;
      res.end();
    };
    expect(await refused()).toMatch(/answered 404/);
    clearMetadataCache();
    answer = (_req, res) => res.end("<html>");
    expect(await refused()).toMatch(/isn't JSON/);
    clearMetadataCache();
    answer = (_req, res) =>
      res.end(JSON.stringify(doc({ pad: "x".repeat(9000) })));
    expect(await refused()).toMatch(/is over 8192 bytes/);
    clearMetadataCache();
    // Sent without a length, cut off while it streams
    answer = (_req, res) => {
      res.write("[");
      res.end(`"${"x".repeat(9000)}"]`);
    };
    expect(await refused()).toMatch(/is over 8192 bytes/);
  });

  it("gives up on a host that doesn't answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      answer = () => {};
      const found = clientFromMetadata(ID);
      await vi.waitFor(() => expect(requests).toBe(1));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await found).toEqual({
        error: `The client's metadata document (${ID}) didn't answer within 5 s`,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses documents that don't match or could send codes anywhere", async () => {
    for (const [over, why] of [
      [{ client_id: "https://other.example/client.json" }, /another client_id/],
      [{ token_endpoint_auth_method: "private_key_jwt" }, /only public/],
      [{ client_secret: "s" }, /client secret/],
      [{ redirect_uris: [] }, /redirect_uris/],
      [{ redirect_uris: ["http://evil.example/cb"] }, /redirect_uris/],
      [{ redirect_uris: ["cursor://callback"] }, /redirect_uris/],
      [{ redirect_uris: ["https://a.example/#x"] }, /redirect_uris/],
    ] as const) {
      clearMetadataCache();
      answer = (_req, res) => res.end(JSON.stringify(doc(over)));
      expect(await refused(), JSON.stringify(over)).toMatch(why);
    }
    clearMetadataCache();
    answer = (_req, res) => res.end("[1]");
    expect(await refused()).toMatch(/isn't a JSON object/);
  });
});
