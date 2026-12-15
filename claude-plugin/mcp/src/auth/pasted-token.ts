import { DashboardClient } from "../bazaar-client/dashboard.js";
import type { Me } from "../bazaar-client/types.js";
import { config } from "../config.js";
import {
  clearCredentials,
  loadCredentials,
  saveCredentials,
  type Credentials,
} from "../credentials.js";
import { BazaarToolError, userMessage } from "../errors.js";
import type { TokenCapture } from "./connect-page.js";
import type { AuthProvider, ConnectState } from "./provider.js";

const SKEW_MS = 60_000;

type Outcome = { ok: true; me: Me } | { ok: false; message: string };

/** One sentence saying why the last token page didn't connect. */
function failureMessage(e: unknown): string {
  if (e instanceof BazaarToolError) {
    if (e.kind === "connect_timeout")
      return "The last token page timed out before a token was pasted.";
    if (e.kind === "expired")
      return "Bazaar didn't accept the pasted token (it may be incomplete or expired).";
  }
  return `The last token page didn't connect: ${userMessage(e)}`;
}

export class PastedTokenProvider implements AuthProvider {
  private pending?: {
    url?: string;
    checking?: boolean;
    ready: Promise<string>;
    done: Promise<void>;
    cancel?: () => void;
  };
  private outcome?: Outcome;

  constructor(private opts: { startCapture: () => Promise<TokenCapture> }) {}

  private async creds(): Promise<Credentials> {
    const c = await loadCredentials();
    if (!c) throw new BazaarToolError("not_connected");
    if (!c.appTokens || typeof c.appTokens !== "object") c.appTokens = {};
    return c;
  }

  async dashboard(): Promise<DashboardClient> {
    const c = await this.creds();
    return new DashboardClient(config().baseUrl, c.dashboardToken);
  }

  /** Validate a token with Bazaar and save it. Throws (and saves nothing) if Bazaar rejects it. */
  async connectWithToken(token: string): Promise<Me> {
    const baseUrl = config().baseUrl;
    const me = await new DashboardClient(baseUrl, token).me();
    await saveCredentials({
      baseUrl,
      dashboardToken: token,
      userId: me.id,
      userName: me.name,
      appTokens: {},
    });
    return me;
  }

  async startConnect(): Promise<ConnectState> {
    if (this.pending) {
      if (this.pending.checking) return { status: "checking" };
      return {
        status: "pending",
        url: await this.pending.ready,
        started: false,
      };
    }
    // An outcome is reported at most once.
    const last = this.outcome;
    this.outcome = undefined;
    if (last?.ok) {
      // The success may be stale (the token can expire before anyone asks), so check the saved credentials.
      try {
        return { status: "connected", me: await (await this.dashboard()).me() };
      } catch (e) {
        if (!(
          e instanceof BazaarToolError &&
          (e.kind === "expired" || e.kind === "not_connected")
        ))
          throw e;
      }
    }
    const url = await this.beginCapture();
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
    if (pending.checking) return { status: "checking" };
    return { status: "pending", url: await pending.ready, started: false };
  }

  pendingConnectUrl(): string | undefined {
    return this.pending?.url;
  }

  /** Resolves once the current token page (if any) has delivered a result. For tests and shutdown. */
  async settled(): Promise<void> {
    await this.pending?.done;
  }

  private beginCapture(): Promise<string> {
    const capture = this.opts.startCapture();
    const pending: NonNullable<typeof this.pending> = {
      ready: capture.then((c) => c.url),
      done: capture
        .then((c) => {
          pending.url = c.url;
          pending.cancel = c.cancel;
          return c.token;
        })
        .then((token) => {
          pending.checking = true;
          return this.connectWithToken(token);
        })
        .then(
          (me) => void (this.outcome = { ok: true, me }),
          (e) =>
            void (this.outcome = { ok: false, message: failureMessage(e) }),
        )
        .finally(() => {
          if (this.pending === pending) this.pending = undefined;
        }),
    };
    this.pending = pending;
    // If the page couldn't even start, report that to this caller rather than on the next call.
    return pending.ready.catch(async (e) => {
      await pending.done;
      this.outcome = undefined;
      throw e;
    });
  }

  async appSession(appId: string): Promise<{ token: string; dataUri: string }> {
    const c = await this.creds();
    const cached = c.appTokens[appId];
    if (
      cached &&
      (cached.expiresAt === undefined ||
        cached.expiresAt - SKEW_MS > Date.now())
    ) {
      return { token: cached.token, dataUri: cached.dataUri };
    }
    const dash = new DashboardClient(config().baseUrl, c.dashboardToken);
    const app = await dash.getApp(appId);
    const redirectUri = app.redirectUris[0];
    if (!redirectUri) {
      throw new BazaarToolError(
        "bad_request",
        `app ${appId} has no redirect URIs, so a session can't be authorized; add one with apps_update`,
      );
    }
    const s = await dash.authorizeApp(appId, redirectUri);
    // Re-read so a concurrent change to other apps' tokens isn't clobbered.
    const fresh = (await loadCredentials()) ?? c;
    if (!fresh.appTokens || typeof fresh.appTokens !== "object")
      fresh.appTokens = {};
    fresh.appTokens[appId] = {
      token: s.token,
      dataUri: s.dataUri,
      expiresAt: s.expiresAt,
    };
    await saveCredentials(fresh);
    return { token: s.token, dataUri: s.dataUri };
  }

  async invalidateAppSession(appId: string): Promise<void> {
    const c = await loadCredentials();
    if (
      !c ||
      !c.appTokens ||
      typeof c.appTokens !== "object" ||
      !(appId in c.appTokens)
    )
      return;
    delete c.appTokens[appId];
    await saveCredentials(c);
  }

  async disconnect(): Promise<void> {
    this.pending?.cancel?.();
    await clearCredentials();
  }
}
