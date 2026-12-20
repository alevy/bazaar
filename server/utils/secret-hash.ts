import { createHash } from "node:crypto";

/** What we store of a token or code: its SHA-256, hex */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}
