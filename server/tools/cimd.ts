/**
 * OAuth Client ID Metadata Documents (CIMD), how MCP clients such as Claude
 * identify themselves: the client ID is an https URL, and the JSON document
 * there names the client and where it may receive codes. Nothing is stored;
 * documents are cached for a while.
 *
 * Fetching a URL a client chose is an SSRF risk, so: https only, every
 * address the name resolves to must be public, the connection goes to the
 * address checked (no second lookup), no redirects, a size cap and a timeout.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const MAX_CLIENT_ID = 512;
const MAX_BYTES = 8 * 1024;
const TIMEOUT_MS = 5_000;
const MAX_NAME = 80;
const MAX_REDIRECTS = 10;
const MAX_REDIRECT_LENGTH = 512;
const CACHE_MS = 5 * 60_000;
const FAILED_CACHE_MS = 30_000;
const CACHE_ENTRIES = 1000;

export interface MetadataClient {
  id: string;
  name: string;
  /** The client ID's host: who published the document */
  host: string;
  redirectUris: string[];
}

type Found = { client: MetadataClient } | { error: string };

/** Addresses a client ID's host may not resolve to */
const notPublic = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  notPublic.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  // IPv4 inside IPv6 (NAT64, 6to4, Teredo; mapped below): refused, not unwrapped
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["2001::", 32],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  notPublic.addSubnet(net, prefix, "ipv6");
}

// Apart: BlockList matches IPv4 addresses against ::ffff:0:0/96 too
const mapped = new BlockList();
mapped.addSubnet("::ffff:0:0", 96, "ipv6");

/** Whether `address` is a public unicast address */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6 && mapped.check(address, "ipv6")) return false;
  return !notPublic.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Whether `clientId` has the form of a metadata document URL */
export function metadataUrl(clientId: unknown): URL | undefined {
  if (typeof clientId !== "string" || clientId.length > MAX_CLIENT_ID) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return undefined;
  }
  const ok =
    url.protocol === "https:" &&
    url.pathname !== "/" &&
    url.hash === "" &&
    !clientId.includes("#") &&
    url.username === "" &&
    url.password === "" &&
    // No dot segments (they'd be gone from url.pathname)
    !/\/\.\.?(\/|$|\?)/.test(clientId) &&
    // The ID is compared as given: it must already be in normal form
    url.href === clientId;
  return ok ? url : undefined;
}

/** RFC 8252 loopback redirect: any port, any path, plain http */
export function loopback(uri: URL): boolean {
  return (
    uri.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(uri.hostname) &&
    uri.username === "" &&
    uri.password === "" &&
    uri.hash === ""
  );
}

/** Where a client may receive codes: https, or loopback http */
function redirectAllowed(uri: unknown): boolean {
  if (typeof uri !== "string" || uri.length > MAX_REDIRECT_LENGTH) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  return url.protocol === "https:" || loopback(url);
}

/** Whether `client` may receive codes at `uri`: exact, or loopback on any port */
export function redirectsTo(client: MetadataClient, uri: URL): boolean {
  return client.redirectUris.some((a) => {
    if (a === uri.href) return true;
    const reg = new URL(a);
    return (
      loopback(reg) &&
      loopback(uri) &&
      reg.hostname === uri.hostname &&
      reg.pathname === uri.pathname &&
      reg.search === uri.search
    );
  });
}

/** The document, checked against the URL it came from */
export function parseMetadata(url: URL, body: unknown): Found {
  const why = (s: string) => ({
    error: `The client's metadata document (${url.href}) ${s}`,
  });
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return why("isn't a JSON object");
  }
  const doc = body as Record<string, unknown>;
  if (doc.client_id !== url.href) {
    return why("names another client_id");
  }
  const method = doc.token_endpoint_auth_method;
  if (method !== undefined && method !== "none") {
    return why(`asks for ${String(method)}: only public clients (none)`);
  }
  if (
    doc.client_secret !== undefined ||
    doc.client_secret_expires_at !== undefined
  ) {
    return why("holds a client secret");
  }
  const uris = doc.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECTS ||
    !uris.every(redirectAllowed)
  ) {
    return why(
      `needs 1 to ${MAX_REDIRECTS} redirect_uris, https or loopback http`,
    );
  }
  const name =
    typeof doc.client_name === "string" ? doc.client_name.trim() : "";
  return {
    client: {
      id: url.href,
      name: name !== "" && name.length <= MAX_NAME ? name : url.host,
      host: url.host,
      redirectUris: [...new Set(uris as string[])],
    },
  };
}

/** What fetching goes through; tests replace them */
export const metadataDeps = {
  lookup: (hostname: string): Promise<{ address: string; family: number }[]> =>
    dnsLookup(hostname, { all: true, verbatim: true }),
  request: (
    options: RequestOptions,
    cb: (res: IncomingMessage) => void,
  ): ReturnType<typeof https.request> => https.request(options, cb),
};

/** GET the document, connecting only to `address`; the body, or why not */
function get(
  url: URL,
  address: { address: string; family: number },
): Promise<{ body: string } | { error: string }> {
  // The checked address, whatever is asked: no second, different answer
  const pinned: LookupFunction = (_host, opts, cb) => {
    if (opts.all === true) cb(null, [address]);
    else cb(null, address.address, address.family);
  };
  return new Promise((resolve) => {
    const done = (r: { body: string } | { error: string }) => {
      clearTimeout(timer);
      resolve(r);
    };
    const req = metadataDeps.request(
      {
        protocol: "https:",
        host: url.hostname,
        servername: isIP(url.hostname) === 0 ? url.hostname : undefined,
        port: url.port === "" ? 443 : Number(url.port),
        path: url.pathname + url.search,
        method: "GET",
        headers: { accept: "application/json" },
        lookup: pinned,
        agent: false,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          const where = res.headers.location;
          done({
            error:
              where != null
                ? `redirects (${res.statusCode}), which isn't followed`
                : `answered ${res.statusCode}`,
          });
          req.destroy();
          return;
        }
        const length = Number(res.headers["content-length"] ?? 0);
        if (length > MAX_BYTES) {
          done({ error: `is over ${MAX_BYTES} bytes` });
          req.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) {
            done({ error: `is over ${MAX_BYTES} bytes` });
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          done({ body: Buffer.concat(chunks).toString("utf8") }),
        );
        res.on("error", () => done({ error: "couldn't be read" }));
      },
    );
    const timer = setTimeout(() => {
      done({ error: `didn't answer within ${TIMEOUT_MS / 1000} s` });
      req.destroy();
    }, TIMEOUT_MS);
    req.on("error", (e) =>
      done({ error: `couldn't be fetched: ${e.message}` }),
    );
    req.end();
  });
}

async function fetchMetadata(url: URL): Promise<Found> {
  const why = (s: string) => ({
    error: `The client's metadata document (${url.href}) ${s}`,
  });
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: { address: string; family: number }[];
  try {
    addresses = await metadataDeps.lookup(host);
  } catch {
    return why("is on a host that doesn't resolve");
  }
  if (addresses.length === 0) return why("is on a host that doesn't resolve");
  // One private address is enough to refuse: a mix is how rebinding hides
  if (!addresses.every((a) => isPublicAddress(a.address))) {
    return why("isn't on a public address");
  }
  const got = await get(url, addresses[0]!);
  if ("error" in got) return why(got.error);
  let body: unknown;
  try {
    body = JSON.parse(got.body);
  } catch {
    return why("isn't JSON");
  }
  return parseMetadata(url, body);
}

const cache = new Map<string, { until: number; found: Promise<Found> }>();

/** Forget cached documents (tests) */
export function clearMetadataCache(): void {
  cache.clear();
}

/** The client a metadata document URL names, or why not; cached */
export async function clientFromMetadata(clientId: string): Promise<Found> {
  const url = metadataUrl(clientId);
  if (url == null) {
    return {
      error:
        "client_id must be an https URL with a path: the client's metadata document",
    };
  }
  const now = Date.now();
  const hit = cache.get(url.href);
  if (hit != null && hit.until > now) return hit.found;
  if (hit != null) cache.delete(url.href);
  const found = fetchMetadata(url);
  const entry = { until: now + CACHE_MS, found };
  cache.set(url.href, entry);
  if (cache.size > CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value!);
  }
  // A failure is asked again sooner
  void found.then((f) => {
    if ("error" in f) entry.until = Date.now() + FAILED_CACHE_MS;
  });
  return found;
}
