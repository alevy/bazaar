import type { DashboardClient } from "../bazaar-client/dashboard.ts";
import type { Me } from "../bazaar-client/types.ts";

/** How the tools reach Bazaar as the user: the account API, and a session per app for its data. */
export interface AuthProvider {
  dashboard(): Promise<DashboardClient>;
  appSession(appId: string): Promise<{ token: string; dataUri: string }>;
  /** Drop the cached app token (call after the data API rejects it as expired); the next appSession re-authorizes. */
  invalidateAppSession(appId: string): Promise<void>;
}

/**
 * What bazaar_connect reports. Connecting is two-phase: the first call opens Bazaar's consent page
 * and returns its URL at once; the answer is awaited in the background.
 */
export type ConnectState =
  /** The consent page is open. `started` is true when this call opened it, false when it was already waiting. */
  | { status: "pending"; url: string; started: boolean }
  /** Logged in. */
  | { status: "connected"; me: Me }
  /** The last login failed (`message`, one sentence); a new page was opened at `url`. */
  | { status: "failed"; message: string; url: string };

/**
 * Logging in from the tools (bazaar_connect), for servers that run on the user's computer. A hosted
 * server has none: the MCP client logs in (OAuth) before it calls any tool.
 */
export interface ConnectFlow {
  /** Start (or report on) connecting. Never waits for the user. */
  startConnect(): Promise<ConnectState>;
  /**
   * Wait up to `ms` for the pending login to finish. Resolves as soon as it finishes (connected or
   * failed), or after `ms` with the current pending state. With no login pending it behaves like startConnect.
   */
  waitForConnect(ms: number): Promise<ConnectState>;
  disconnect(): Promise<void>;
}
