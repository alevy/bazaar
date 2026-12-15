import type { PushResult, PushSender, PushTarget } from "./types.ts";
import { generateVapidKeys } from "./webpush.ts";

export interface RecordingPush extends PushSender {
  /** Pushes so far, oldest first */
  sent: { target: PushTarget; payload: Record<string, unknown> }[];
  /** What `send` answers for an endpoint; default sent */
  answer: (endpoint: string) => PushResult;
}

/** Records pushes instead of sending them, for tests */
export function createRecordingPush(): RecordingPush {
  const push: RecordingPush = {
    publicKey: generateVapidKeys().publicKey,
    sent: [],
    answer: () => ({ status: "sent" }),
    async send(target, payload) {
      push.sent.push({
        target,
        payload: JSON.parse(payload) as Record<string, unknown>,
      });
      return push.answer(target.endpoint);
    },
  };
  return push;
}
