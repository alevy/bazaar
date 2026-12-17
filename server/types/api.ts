import type { Socket } from "socket.io";

// Socket.IO socket with custom properties set by auth middleware
export interface BazaarSocket extends Socket {
  userId: string;
  appId: string;
  scope: string[];
  /** The session of its access token */
  sessionId?: string;
  accessTokenExpiresAt: Date;
  changefeeds: Record<string, SubscriptionCursor>;
  acquiredDBs: Set<string>;
}

// Change object from subscription cursors
export interface SubscriptionChange {
  newDoc: Record<string, unknown> | null;
  oldDoc: Record<string, unknown> | null;
}

// Subscription cursor returned by subscribeOne/subscribeAll
export interface SubscriptionCursor {
  close: () => void;
  each: (cb: (err: Error | null, change: SubscriptionChange) => void) => void;
}

// API handler callback type
export interface ApiError {
  type: number;
  message: string;
}

export type ApiCallback = (response: {
  data?: unknown;
  message?: string;
  error?: ApiError;
  uri?: string;
  id?: string;
}) => void;
