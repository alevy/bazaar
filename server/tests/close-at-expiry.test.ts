import { vi } from "vitest";

import { closeAtExpiry } from "../server.ts";
import { touchStepMs } from "../oauth2/model.ts";
import type { BazaarSocket } from "../types/index.ts";
import type { SessionStore } from "../bazaar/types.ts";
import type { SessionRecord } from "../types/db-records.ts";

const idle = 30 * 86_400_000;
const step = touchStepMs(idle);

function fake(extra: Partial<BazaarSocket>) {
  const closed = vi.fn();
  const disconnect: (() => void)[] = [];
  const socket = {
    userId: "u",
    accessTokenExpiresAt: new Date(Date.now() + idle),
    conn: { close: closed },
    on: (_: "disconnect", fn: () => void) => disconnect.push(fn),
    ...extra,
  } as unknown as BazaarSocket;
  // The socket's session row; null once revoked
  const row = {
    current: {
      id: "s",
      userId: "u",
      accessTokenExpiresAt: socket.accessTokenExpiresAt,
    } as SessionRecord | null,
  };
  const updates: { accessTokenExpiresAt: Date }[] = [];
  const sessions = {
    getById: async () => ({ success: true, value: row.current }),
    update: async (doc: { accessTokenExpiresAt: Date }) => {
      updates.push(doc);
      if (row.current != null) {
        row.current.accessTokenExpiresAt = doc.accessTokenExpiresAt;
      }
      return { success: true, value: undefined };
    },
  } as unknown as SessionStore;
  closeAtExpiry(socket, sessions, idle);
  const disconnected = () => disconnect.forEach((fn) => fn());
  return { socket, closed, updates, row, disconnected };
}

describe("a socket at its login's end", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("an app login stays open, extended once due", async () => {
    const { socket, closed, updates } = fake({ sessionId: "s" });
    await vi.advanceTimersByTimeAsync(step - 1000);
    expect(updates).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(updates).toHaveLength(1);
    expect(socket.accessTokenExpiresAt).toEqual(
      updates[0]!.accessTokenExpiresAt,
    );
    // Open past what its login was when it connected
    await vi.advanceTimersByTimeAsync(2 * idle);
    expect(closed).not.toHaveBeenCalled();
    expect(updates.length).toBeGreaterThan(50);
  });

  it("a tool's app token closes at its end", async () => {
    const { closed, updates } = fake({
      sessionId: "s",
      toolGrantId: "g",
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
    });
    vi.advanceTimersByTime(59_000);
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(closed).toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("an app login revoked while open closes when due, not extended", async () => {
    const { closed, updates, row } = fake({ sessionId: "s" });
    // Log out everywhere deleted the row; this socket missed the close
    row.current = null;
    await vi.advanceTimersByTimeAsync(step + 1000);
    expect(closed).toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("a socket gone while its session is read is left alone", async () => {
    const { closed, updates, disconnected } = fake({ sessionId: "s" });
    vi.advanceTimersByTime(step + 1000);
    disconnected();
    await vi.advanceTimersByTimeAsync(2 * idle);
    expect(closed).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
});
