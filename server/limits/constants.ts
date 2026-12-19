const minuteMs = 60 * 1000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;

export interface RateLimit {
  max: number;
  windowMs: number;
  /** How the limit is told in logs and refusals */
  label: string;
}

/** Names of limits that aren't a socket event */
export const rateLimitNames = {
  /** Recipients of email sent through the API, whichever event sends it */
  email: "email",
  /** Recipients of pushes, whichever notification sends them */
  push: "push",
  upload: "sdk:files:upload",
  replace: "sdk:files:replace",
  download: "sdk:files:download",
  downloadBytes: "sdk:files:download:bytes",
  /** App tokens a tool swapped its token for */
  toolSwap: "tools:apps:token",
};

/** Per user and app */
export const rateLimits: Record<string, RateLimit[]> = {
  [rateLimitNames.email]: [
    { max: 100, windowMs: hourMs, label: "100 recipients per hour" },
    { max: 300, windowMs: dayMs, label: "300 recipients per day" },
  ],
  [rateLimitNames.push]: [
    { max: 1000, windowMs: hourMs, label: "1000 recipients per hour" },
    { max: 5000, windowMs: dayMs, label: "5000 recipients per day" },
  ],
  [rateLimitNames.upload]: [
    { max: 300, windowMs: hourMs, label: "300 per hour" },
  ],
  [rateLimitNames.replace]: [
    { max: 300, windowMs: hourMs, label: "300 per hour" },
  ],
  [rateLimitNames.download]: [
    { max: 1000, windowMs: hourMs, label: "1000 per hour" },
  ],
  [rateLimitNames.downloadBytes]: [
    { max: 5 * 1024 ** 3, windowMs: hourMs, label: "5 GB per hour" },
  ],
  [rateLimitNames.toolSwap]: [
    { max: 60, windowMs: minuteMs, label: "60 per minute" },
  ],
};

/** Per socket event, user and app, for every event */
export const socketEventLimit: RateLimit[] = [
  { max: 1200, windowMs: minuteMs, label: "1200 per minute" },
];

/** Live subscriptions on one socket. Handles are per connection, not per event. */
export const maxSubscriptionsPerSocket = 1000;

/** Live subscriptions of one user and app across their sockets, per server */
export const maxSubscriptionsPerUser = 2000;

//
export const defaultAppLimit = 10;
export const defaultProductLimit = 5;
