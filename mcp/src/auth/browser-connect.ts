import type { Me } from "../bazaar-client/types.ts";
import { BazaarToolError, userMessage } from "../errors.ts";
import type { ConnectFlow, ConnectState } from "./provider.ts";

/** A login in the browser that has begun: its consent page, and when it ends. */
export type Login = {
  /** Bazaar's consent page for this login */
  url: string;
  /** Resolves once the login is complete and saved; rejects if it failed or timed out */
  done: Promise<void>;
  cancel(): void;
};

type Outcome = { ok: true } | { ok: false; message: string };

/** One sentence saying why the last login didn't connect. */
function failureMessage(e: unknown): string {
  if (e instanceof BazaarToolError && e.kind === "connect_timeout")
    return "The last consent page timed out before the user answered.";
  return `The last login didn't connect: ${userMessage(e)}`;
}

const notConnected = (e: unknown) =>
  e instanceof BazaarToolError &&
  (e.kind === "not_connected" || e.kind === "expired");

/**
 * bazaar_connect for a server on the user's computer: one login in the browser at a time (`begin`),
 * reported on without waiting for the user.
 */
export class BrowserConnect implements ConnectFlow {
  private pending?: { url: string; done: Promise<void>; cancel(): void };
  private outcome?: Outcome;
  private opts: {
    begin: () => Promise<Login>;
    me: () => Promise<Me>;
    forget: () => Promise<void>;
  };

  /**
   * `begin` starts a login, `me` is who is logged in now (throws not_connected or expired if
   * nobody), `forget` logs out.
   */
  constructor(opts: {
    begin: () => Promise<Login>;
    me: () => Promise<Me>;
    forget: () => Promise<void>;
  }) {
    this.opts = opts;
  }

  async startConnect(): Promise<ConnectState> {
    if (this.pending)
      return { status: "pending", url: this.pending.url, started: false };
    // An outcome is reported at most once.
    const last = this.outcome;
    this.outcome = undefined;
    // Connected already: by the last login here, or by one before (e.g. `bzr login`)
    try {
      return { status: "connected", me: await this.opts.me() };
    } catch (e) {
      if (!notConnected(e)) throw e;
    }
    const url = await this.begin();
    return last && !last.ok
      ? { status: "failed", message: last.message, url }
      : { status: "pending", url, started: true };
  }

  async waitForConnect(ms: number): Promise<ConnectState> {
    const pending = this.pending;
    if (!pending) return this.startConnect();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">(
      (res) => (timer = setTimeout(() => res("timeout"), ms)),
    );
    try {
      const r = await Promise.race([
        pending.done.then(() => "done" as const),
        timedOut,
      ]);
      if (r === "done") return this.startConnect();
    } finally {
      clearTimeout(timer);
    }
    return { status: "pending", url: pending.url, started: false };
  }

  /** Resolves once the current login (if any) has ended. For tests and shutdown. */
  async settled(): Promise<void> {
    await this.pending?.done;
  }

  async disconnect(): Promise<void> {
    this.pending?.cancel();
    await this.opts.forget();
  }

  private async begin(): Promise<string> {
    const login = await this.opts.begin();
    const pending: NonNullable<typeof this.pending> = {
      url: login.url,
      cancel: () => login.cancel(),
      done: login.done
        .then(
          () => void (this.outcome = { ok: true }),
          (e) =>
            void (this.outcome = { ok: false, message: failureMessage(e) }),
        )
        .finally(() => {
          if (this.pending === pending) this.pending = undefined;
        }),
    };
    this.pending = pending;
    return login.url;
  }
}
