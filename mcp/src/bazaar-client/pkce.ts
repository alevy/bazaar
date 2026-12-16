import { createHash, randomBytes } from "node:crypto";

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBytes(32).toString("base64url"); // 43 chars
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
