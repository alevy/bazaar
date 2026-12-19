/**
 * Tokens of file URLs (`files.getUrl`). Signed with the login key, so they
 * have an audience and no `sub`: nothing that reads a login takes one.
 * Permissions aren't in the token: each request checks them again.
 */
import jwt from "jsonwebtoken";

const AUDIENCE = "bazaar-file";

export const DEFAULT_EXPIRES_IN = 60 * 60;
export const MAX_EXPIRES_IN = 24 * 60 * 60;
/** Longest stretch repeat calls get the same URL */
const MAX_STEP = 15 * 60;

export type FileUrlClaims = {
  user: string;
  app: string;
  owner: string;
  file: string;
  /** Made for a tool: the URL holds while this grant does (tools/grant-check.ts) */
  grant?: string;
};

/**
 * Expiry (seconds) of a URL asked for now: rounded up, so repeat calls give
 * the same URL and the browser cache works. Rounded down instead at the
 * maximum, which it doesn't pass.
 */
export function fileUrlExpiry(
  expiresIn: number,
  now = Math.floor(Date.now() / 1000),
): number {
  const step = Math.min(Math.ceil(expiresIn / 4), MAX_STEP);
  const expiry = Math.ceil((now + expiresIn) / step) * step;
  return expiry - now > MAX_EXPIRES_IN ? expiry - step : expiry;
}

/** No `iat`: the same claims and expiry sign to the same token */
export function signFileToken(
  claims: FileUrlClaims,
  expiresIn: number,
  privateKey: string,
): string {
  return jwt.sign(
    { ...claims, aud: AUDIENCE, exp: fileUrlExpiry(expiresIn) },
    privateKey,
    { algorithm: "RS256", noTimestamp: true },
  );
}

/** The claims of a verified JWT, or null when it isn't a file URL's token */
export function fileClaims(payload: jwt.JwtPayload): FileUrlClaims | null {
  const { aud, user, app, owner, file, grant } = payload as Record<
    string,
    unknown
  >;
  if (
    aud !== AUDIENCE ||
    typeof user !== "string" ||
    typeof app !== "string" ||
    typeof owner !== "string" ||
    typeof file !== "string" ||
    (grant !== undefined && typeof grant !== "string")
  ) {
    return null;
  }
  return { user, app, owner, file, ...(grant !== undefined && { grant }) };
}
