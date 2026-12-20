export type ErrorKind =
  | "not_connected"
  | "expired"
  | "no_permission"
  | "not_found"
  | "already_exists"
  | "bad_request"
  | "rate_limited"
  | "network"
  | "local"
  | "connect_timeout"
  | "unknown";

export class BazaarToolError extends Error {
  kind: ErrorKind;
  detail?: string;
  constructor(kind: ErrorKind, detail?: string) {
    super(`${kind}${detail ? `: ${detail}` : ""}`);
    this.name = "BazaarToolError";
    this.kind = kind;
    this.detail = detail;
  }
}

/** Numeric values copied from Bazaar server/errors/api.ts (ErrorTypes). */
export const ErrorTypes = {
  BadRequest: 0,
  Unspecified: 1,
  NoPermission: 2,
  ReservedCollectionName: 3,
  CollectionDoesNotExist: 4,
  DatabaseDoesNotExist: 5,
  AlreadyExists: 6,
  UserDoesNotExist: 11,
  OrgDoesNotExist: 12,
  TeamDoesNotExist: 13,
  FileDoesNotExist: 14,
  NoSpace: 21,
  RequestLimit: 22,
  LimitReached: 23,
  ProfileIncomplete: 31,
} as const;

const MESSAGES: Record<ErrorKind, string> = {
  not_connected:
    "Not connected to Bazaar. Connect with bazaar_connect, or connect Bazaar in this app's settings.",
  expired:
    "Your Bazaar connection expired. Connect again with bazaar_connect, or in this app's settings.",
  no_permission: "You don't have permission to do that in Bazaar.",
  not_found: "That item was not found in Bazaar.",
  already_exists: "That already exists in Bazaar.",
  bad_request: "Bazaar rejected the request as invalid.",
  rate_limited:
    "Bazaar is rate limiting requests. Wait a moment and try again.",
  network: "Could not reach Bazaar. Check your network and BAZAAR_URL.",
  local: "Something went wrong on this computer.",
  connect_timeout: "The consent page timed out — ask me to connect again.",
  unknown: "Something went wrong talking to Bazaar.",
};

/** Longest error detail shown to the user. */
export const MAX_DETAIL = 200;

/** Remove the token (and anything shaped like a bearer credential or JWT) from text. */
export function redact(text: string, token = ""): string {
  let out = text;
  if (token) out = out.split(token).join("[redacted]");
  out = out.replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
  out = out.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]");
  return out;
}

/** Every detail, from any layer (HTTP, socket, local), passes through here before reaching the user. */
const cleanDetail = (d: string) => redact(d).slice(0, MAX_DETAIL);

export function userMessage(e: unknown): string {
  if (e instanceof BazaarToolError) {
    const detail = e.detail ? cleanDetail(e.detail) : undefined;
    // Local errors are about this machine, not Bazaar: the detail is the whole message.
    if (e.kind === "local" && detail) return detail;
    const base = MESSAGES[e.kind];
    return detail ? `${base} (${detail})` : base;
  }
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (e instanceof Error && typeof code === "string" && "syscall" in e) {
    return `A file operation on this computer failed (${code}).`;
  }
  return "Something went wrong talking to Bazaar.";
}

export function fromBazaarErrorType(type: number): ErrorKind {
  switch (type) {
    case ErrorTypes.NoPermission:
      return "no_permission";
    case ErrorTypes.AlreadyExists:
      return "already_exists";
    case ErrorTypes.BadRequest:
    case ErrorTypes.ReservedCollectionName:
      return "bad_request";
    case ErrorTypes.RequestLimit:
      return "rate_limited";
    case ErrorTypes.CollectionDoesNotExist:
    case ErrorTypes.DatabaseDoesNotExist:
    case ErrorTypes.UserDoesNotExist:
    case ErrorTypes.OrgDoesNotExist:
    case ErrorTypes.TeamDoesNotExist:
    case ErrorTypes.FileDoesNotExist:
      return "not_found";
    default:
      return "unknown";
  }
}
