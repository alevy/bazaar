/**
 * Web Push (RFC 8030): payloads encrypted for the device (RFC 8291,
 * aes128gcm), the server identified by its VAPID key (RFC 8292).
 */
import {
  ECDH,
  createECDH,
  createCipheriv,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { PushSender, PushTarget, PushResult } from "./types.ts";
import { safeTry, safeTrySync } from "../utils/safe-try.ts";

const b64 = (buf: Buffer | Uint8Array): string =>
  Buffer.from(buf).toString("base64url");
const unb64 = (s: string): Buffer => Buffer.from(s, "base64url");

/** Record size in the header; one record holds any push payload */
const RECORD_SIZE = 4096;
/** How long a push service keeps a push for an offline device */
const TTL_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 10_000;
/** Pushes under way per push service: a slow one holds up only its own */
const MAX_SENDING = 50;
/** Pushes waiting per push service; more fail */
const MAX_WAITING = 5000;

const CURVE = "prime256v1";

/** Whether `p256dh` and `auth` are keys a push can be encrypted for */
export function areDeviceKeys({
  p256dh,
  auth,
}: Pick<PushTarget, "p256dh" | "auth">): boolean {
  const point = unb64(p256dh);
  // Throws for a point that isn't on the curve
  const [e] = safeTrySync(() => ECDH.convertKey(point, CURVE));
  return e == null && point.length === 65 && unb64(auth).length === 16;
}

/** Whether the keys are a P-256 pair */
export function isVapidPair({
  publicKey,
  privateKey,
}: Pick<VapidKeys, "publicKey" | "privateKey">): boolean {
  const [e, derived] = safeTrySync(() => {
    const ecdh = createECDH(CURVE);
    ecdh.setPrivateKey(unb64(privateKey));
    return ecdh.getPublicKey();
  });
  return e == null && b64(derived) === publicKey;
}

/** The aes128gcm body of `plaintext` for the device's `p256dh` and `auth` */
export function encrypt(
  plaintext: Buffer,
  target: Pick<PushTarget, "p256dh" | "auth">,
  /** Fixed only in tests */
  fixed?: { salt: Buffer; privateKey: Buffer },
): Buffer {
  const uaPublic = unb64(target.p256dh);
  const authSecret = unb64(target.auth);
  const ecdh = createECDH(CURVE);
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const salt = fixed?.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync("sha256", secret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12),
  );

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([
    salt,
    rs,
    Buffer.from([asPublic.length]),
    asPublic,
    body,
  ]);
}

/** The `Authorization` header for pushing to `endpoint` (VAPID) */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  now = Date.now(),
): string {
  const header = b64(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 60 * 60,
        sub: keys.subject,
      }),
    ),
  );
  const pub = unb64(keys.publicKey);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: b64(pub.subarray(1, 33)),
      y: b64(pub.subarray(33, 65)),
    },
    format: "jwk",
  });
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${header}.${claims}.${b64(signature)}, k=${keys.publicKey}`;
}

export interface VapidKeys {
  /** Uncompressed P-256 point, base64url: what browsers subscribe with */
  publicKey: string;
  /** The private scalar, base64url */
  privateKey: string;
  /** Who push services contact about these pushes: `mailto:` or `https:` URL */
  subject: string;
}

/** A fresh key pair, e.g. for the mock or `VAPID_*` env */
export function generateVapidKeys(): Pick<
  VapidKeys,
  "publicKey" | "privateKey"
> {
  const ecdh = createECDH(CURVE);
  ecdh.generateKeys();
  return {
    publicKey: b64(ecdh.getPublicKey()),
    privateKey: b64(ecdh.getPrivateKey()),
  };
}

/** Runs at most `MAX_SENDING` at once per host; null when too many wait */
function queuePerHost() {
  const hosts = new Map<string, { running: number; waiting: (() => void)[] }>();
  return async <T>(host: string, run: () => Promise<T>): Promise<T | null> => {
    const queue = hosts.get(host) ?? { running: 0, waiting: [] };
    hosts.set(host, queue);
    if (queue.running < MAX_SENDING) queue.running++;
    else if (queue.waiting.length >= MAX_WAITING) return null;
    // Whoever finishes hands over its place
    else await new Promise<void>((resolve) => queue.waiting.push(resolve));
    try {
      return await run();
    } finally {
      const next = queue.waiting.shift();
      if (next) next();
      else if (--queue.running === 0) hosts.delete(host);
    }
  };
}

/** Sends pushes with `keys` */
export function createWebPushSender(keys: VapidKeys): PushSender {
  const queued = queuePerHost();

  async function post(target: PushTarget, payload: string): Promise<number> {
    const res = await fetch(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(target.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(TTL_SECONDS),
        Urgency: "high",
      },
      body: new Uint8Array(encrypt(Buffer.from(payload), target)),
      // Only push services are posted to, so a redirect isn't followed
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    // Unread, it would keep the connection
    await safeTry(res.body?.cancel() ?? Promise.resolve());
    return res.status;
  }

  return {
    publicKey: keys.publicKey,
    async send(target: PushTarget, payload: string): Promise<PushResult> {
      const [e, status] = await safeTry(
        queued(new URL(target.endpoint).host, () => post(target, payload)),
      );
      if (e) return { status: "failed", detail: e.message };
      if (status == null) {
        return { status: "failed", detail: "Too many pushes waiting" };
      }
      // The device unsubscribed or the subscription expired
      if (status === 404 || status === 410) return { status: "gone" };
      if (status < 200 || status > 299) {
        return { status: "failed", detail: `HTTP ${status}` };
      }
      return { status: "sent" };
    },
  };
}
