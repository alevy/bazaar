import debug from "debug";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { ServerConfig } from "../types/config.ts";
import { rateLimitNames } from "../limits/constants.ts";
import { debugPrefix } from "./names.ts";
import { takingEmail } from "./notification-settings.ts";

const debugEmail = debug(debugPrefix + "email");
const debugApi = debug(debugPrefix + "api");

export interface SendNotificationEmailsParams {
  stores: BazaarStores;
  config: ServerConfig;
  appId: string;
  /** Who the emails count for */
  callerId: string;
  userIds: string[];
  sendMessage: string;
  subject: string;
  message: string;
}

/**
 * Determine email recipients based on sendMessage policy and send emails.
 *
 * - "always"      → email all userIds
 * - "invite-only" → email only users who have NOT authorized the app
 * - "never"       → no emails
 *
 * Never to a user who turned email off for the app or doesn't take
 * notifications from the caller.
 */
export async function sendNotificationEmails(
  params: SendNotificationEmailsParams,
): Promise<void> {
  const {
    stores,
    config,
    appId,
    callerId,
    userIds,
    sendMessage,
    subject,
    message,
  } = params;

  let emailUsers: string[] = [];
  if (sendMessage === "always") {
    emailUsers = userIds;
  } else if (sendMessage === "invite-only") {
    for (const uId of userIds) {
      const appAuthResult = await stores.appAuths.of(uId, {
        filter: { appId },
      });
      if (appAuthResult.success && appAuthResult.value.length === 0) {
        emailUsers.push(uId);
      }
    }
  }

  emailUsers = await takingEmail(stores, appId, callerId, emailUsers);
  const summaries = await stores.users.getMany(emailUsers);
  for (const uId of emailUsers) {
    const user = summaries.success ? summaries.value.get(uId) : undefined;
    if (user) {
      // The notifications stand without their emails
      if (config.watchdog.inc(rateLimitNames.email, callerId, appId) !== null) {
        return;
      }
      try {
        const r = await config.email.sendBzrEmail(user.email, subject, message);
        debugEmail("Email sent with response", r);
      } catch (e) {
        debugEmail("error sending notification:", e);
      }
    } else {
      debugApi(
        "Cannot send notification email: unable to find user with ID " + uId,
      );
    }
  }
}
