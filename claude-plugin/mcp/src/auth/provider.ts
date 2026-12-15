import type { DashboardClient } from "../bazaar-client/dashboard.js";
import type { Me } from "../bazaar-client/types.js";

/**
 * What bazaar_connect reports. Connecting is two-phase: the first call opens the token page and
 * returns its URL at once; the token is captured and checked in the background.
 */
export type ConnectState =
  /** A token page is open. `started` is true when this call opened it, false when it was already waiting. */
  | { status: "pending"; url: string; started: boolean }
  /** A token was pasted and is being validated with Bazaar right now. */
  | { status: "checking" }
  /** The last token page delivered a token that is still valid. */
  | { status: "connected"; me: Me }
  /** The last token page failed (`message`, one sentence); a new page was opened at `url`. */
  | { status: "failed"; message: string; url: string };

export interface AuthProvider {
  dashboard(): Promise<DashboardClient>;
  appSession(appId: string): Promise<{ token: string; dataUri: string }>;
  /** Drop the cached app token (call after the data API rejects it as expired); the next appSession re-authorizes. */
  invalidateAppSession(appId: string): Promise<void>;
  /** Start (or report on) connecting. Never waits for the user. */
  startConnect(): Promise<ConnectState>;
  /**
   * Wait up to `ms` for the pending token page to finish. Resolves as soon as it delivers (connected or
   * failed), or after `ms` with the current pending state. With no page open it behaves like startConnect.
   */
  waitForConnect(ms: number): Promise<ConnectState>;
  /** The URL of the token page while one is waiting for a token, else undefined. */
  pendingConnectUrl(): string | undefined;
  disconnect(): Promise<void>;
}
