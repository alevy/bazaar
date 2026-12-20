import {
  BazaarToolError,
  ErrorTypes,
  fromBazaarErrorType,
  MAX_DETAIL,
  redact,
} from "../errors.ts";

export { redact };

export type RequestOptions = {
  json?: unknown;
  form?: Record<string, string>;
  /** Send the Authorization header (default true). */
  auth?: boolean;
};

const PROFILE_DETAIL = "finish your Bazaar profile at cloud.bzr.dev";

type ErrBody = {
  message?: unknown;
  error?: { message?: unknown; type?: unknown };
  type?: unknown;
};

function messageOf(body: unknown, token: string): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const b = body as ErrBody;
  const m =
    typeof b.message === "string"
      ? b.message
      : typeof b.error?.message === "string"
        ? b.error.message
        : undefined;
  if (!m) return undefined;
  return redact(m, token).slice(0, MAX_DETAIL);
}

function isProfileIncomplete(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as ErrBody;
  return (
    b.type === ErrorTypes.ProfileIncomplete ||
    b.error?.type === ErrorTypes.ProfileIncomplete
  );
}

/** Map a failed response to a BazaarToolError. Never includes raw bodies or headers. */
export function toError(
  status: number,
  body: unknown,
  token: string,
): BazaarToolError {
  if (status === 401) return new BazaarToolError("expired");
  if (status === 403) {
    if (isProfileIncomplete(body))
      return new BazaarToolError("bad_request", PROFILE_DETAIL);
    return new BazaarToolError("no_permission", messageOf(body, token));
  }
  if (status === 404)
    return new BazaarToolError("not_found", messageOf(body, token));
  if (status === 429) return new BazaarToolError("rate_limited");
  const detail = messageOf(body, token);
  if (status >= 400 && status < 500)
    return new BazaarToolError("bad_request", detail);
  return new BazaarToolError("unknown", detail);
}

export async function request<T>(
  baseUrl: string,
  token: string,
  method: string,
  path: string,
  opts: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.auth !== false) headers.authorization = `Bearer ${token}`;
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.form).toString();
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  } catch {
    throw new BazaarToolError("network");
  }

  let parsed: unknown;
  try {
    const text = await res.text();
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }

  if (!res.ok) throw toError(res.status, parsed, token);
  return parsed as T;
}

/** Throws if a 200 response carries an `{error:{message}}` body (oauth2 routes). */
export function throwIfErrorBody(body: unknown, token: string): void {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    (body as ErrBody).error
  ) {
    const e = (body as ErrBody).error!;
    if (isProfileIncomplete(body))
      throw new BazaarToolError("bad_request", PROFILE_DETAIL);
    if (typeof e.type === "number")
      throw new BazaarToolError(
        fromBazaarErrorType(e.type),
        messageOf(body, token),
      );
    throw new BazaarToolError("bad_request", messageOf(body, token));
  }
}
