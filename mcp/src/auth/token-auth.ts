import { DashboardClient } from "../bazaar-client/dashboard.ts";
import { BazaarToolError } from "../errors.ts";
import type { AuthProvider } from "./provider.ts";

/** App tokens live ten minutes; swap again a minute before */
const SKEW_MS = 60_000;

/**
 * The tools as the holder of a tool token (a tool grant with `apps:read`, `apps:write` and
 * `data:read` or `data:write`): the account API with the token, and app tokens swapped for with it
 * (`POST /tools/apps/:appId/token`), kept in memory.
 */
export class TokenAuth implements AuthProvider {
  private sessions = new Map<
    string,
    { token: string; dataUri: string; expiresAt?: number }
  >();

  private opts: {
    baseUrl: string | (() => Promise<string>);
    token: () => Promise<string | undefined>;
  };

  /** `token` is asked for on every call, so a refreshed token is picked up; undefined means not connected. */
  constructor(opts: {
    baseUrl: string | (() => Promise<string>);
    token: () => Promise<string | undefined>;
  }) {
    this.opts = opts;
  }

  private async base(): Promise<string> {
    const b = this.opts.baseUrl;
    return (typeof b === "string" ? b : await b()).replace(/\/+$/, "");
  }

  async dashboard(): Promise<DashboardClient> {
    const token = await this.opts.token();
    if (token == null) throw new BazaarToolError("not_connected");
    return new DashboardClient(await this.base(), token);
  }

  async appSession(appId: string): Promise<{ token: string; dataUri: string }> {
    const cached = this.sessions.get(appId);
    if (
      cached &&
      (cached.expiresAt === undefined ||
        cached.expiresAt - SKEW_MS > Date.now())
    ) {
      return { token: cached.token, dataUri: cached.dataUri };
    }
    const s = await (await this.dashboard()).toolAppToken(appId);
    this.sessions.set(appId, s);
    return { token: s.token, dataUri: s.dataUri };
  }

  async invalidateAppSession(appId: string): Promise<void> {
    this.sessions.delete(appId);
  }

  /** Forget every app session (after logging out or in as someone else). */
  forgetSessions(): void {
    this.sessions.clear();
  }
}
