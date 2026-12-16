import { limits } from "../limits/hooks.ts";
import type {
  ServerConfig,
  BazaarSocket,
  ApiCallback,
} from "../types/index.ts";
import type { SendEmailOptions } from "../email/types.ts";
import { rateLimitNames } from "../limits/constants.ts";
import type { BazaarStores } from "../bazaar/stores.ts";
import type { UserSummary } from "../bazaar/types.ts";
import { unrelated } from "../utils/related.ts";
import { takingEmail } from "../utils/notification-settings.ts";
// Handlers cannot use arrow functions since `this` wouldn't point to the Socket instance

import Joi from "joi";

import {
  getErrorMessage,
  ErrorTypes,
  dbErrorToApiError,
  requestLimitError,
} from "../errors/api.ts";
import { validatePayload } from "../errors/validation.ts";
import { uuidv7 } from "uuidv7";
import type {
  EmailSendMessagePayload,
  EmailSendCalendarInvitePayload,
} from "../types/payloads.ts";

const emailSendMessageSchema = Joi.object({
  toUserIds: Joi.array().items(Joi.string()).min(1).required(),
  subject: Joi.string().required(),
  text: Joi.string().optional(),
  html: Joi.string().optional(),
  attachments: Joi.array()
    .items(
      Joi.object({
        filename: Joi.string().required(),
        content: Joi.string().required(),
      }),
    )
    .optional(),
  icalEvent: Joi.object({
    method: Joi.string()
      .valid("publish", "request", "reply", "cancel")
      .default("publish"),
    content: Joi.string().required(),
  }).optional(),
});

const emailSendCalendarInviteSchema = Joi.object({
  userIds: Joi.array().items(Joi.string()).min(1).required(),
  eventName: Joi.string().required(),
  startTs: Joi.date().required(),
  endTs: Joi.date().required(),
  message: Joi.string().required(),
  location: Joi.string().default(""),
});

/**
 * Resolve the From / Reply-To addresses based on org domain verification.
 *
 * - If the user belongs to an org with a verified domain matching their email
 *   domain, send directly from the user's address.
 * - Otherwise, send from `userFrom` (`USER_EMAIL_FROM`) with Reply-To set to the user.
 */
async function resolveEmailSender(
  user: UserSummary,
  stores: BazaarStores,
  userFrom: string,
): Promise<{
  from: { email: string; name: string };
  replyTo?: { email: string; name: string };
}> {
  const userDomain = user.email.split("@")[1];
  if (userDomain == null || userDomain === "") {
    return {
      from: { email: userFrom, name: user.name ?? "Bazaar" },
      replyTo: { email: user.email, name: user.name ?? "" },
    };
  }

  // Find org teams where user is admin or member
  const teamsResult = await stores.teams.memberOf(user.id);

  if (teamsResult.success) {
    const orgTeams = teamsResult.value.filter(
      (t) => t.ownerType === "org" && t.primary,
    );
    for (const team of orgTeams) {
      const domainsResult = await stores.domains.of(team.ownerId, {
        filter: { domain: userDomain, verified: true },
      });
      if (domainsResult.success && domainsResult.value.length > 0) {
        return { from: { email: user.email, name: user.name ?? "" } };
      }
    }
  }

  // Personal user fallback
  return {
    from: { email: userFrom, name: user.name ?? "Bazaar" },
    replyTo: { email: user.email, name: user.name ?? "" },
  };
}

/**
 * Whether the sender may send email (`Limits.mayEmail`).
 * Answers the callback and returns false when not.
 */
async function senderMayEmail(
  stores: BazaarStores,
  userId: string,
  callback: ApiCallback,
): Promise<boolean> {
  const account = await stores.users.account(userId);
  if (!account.success) {
    callback({
      error: dbErrorToApiError(account.error, "Error looking up user"),
    });
    return false;
  }
  const allowed =
    account.value != null && (await limits().mayEmail(stores, account.value));
  if (!allowed) {
    callback({
      error: {
        type: ErrorTypes.NoPermission,
        message: limits().refusals.email,
      },
    });
    return false;
  }
  return true;
}

/**
 * @param config Server configuration
 */
/**
 * Whether every recipient is related to the sender (`unrelated`).
 * Answers the callback and returns false when not.
 */
async function recipientsRelated(
  stores: BazaarStores,
  socket: BazaarSocket,
  recipients: UserSummary[],
  callback: ApiCallback,
): Promise<boolean> {
  const out = await unrelated(
    stores,
    socket.userId,
    socket.appId,
    recipients.map((u) => u.id),
  );
  if (!out.success) {
    callback({ error: out.error });
    return false;
  }
  if (out.value.length > 0) {
    callback({
      error: {
        type: ErrorTypes.NoPermission,
        message:
          "Recipients must be your contacts, in a team or org with you, or users of this app",
      },
    });
    return false;
  }
  return true;
}

export const emailSendMessage = function (config: ServerConfig) {
  const stores = config.stores;

  /**
   * Send email message
   * @param payload
   * @param callback
   */
  return async function (
    this: BazaarSocket,
    payload: unknown,
    callback: ApiCallback,
  ) {
    const socket = this;

    const myUserResult = await stores.users.getById(socket.userId);
    if (!myUserResult.success) {
      callback({
        error: dbErrorToApiError(myUserResult.error, "Error looking up user"),
      });
      return;
    }
    const myUser = myUserResult.value;
    if (!myUser) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "User does not exist",
        },
      });
      return;
    }

    const value = validatePayload<EmailSendMessagePayload>(
      emailSendMessageSchema,
      payload,
      callback,
      "email:sendMessage",
    );
    if (!value) return;
    if (!(await senderMayEmail(stores, socket.userId, callback))) return;

    const { toUserIds, subject, text, html, attachments, icalEvent } = value;
    const targetUsersResult = await stores.users.getMany(toUserIds);
    const targetUsers = targetUsersResult.success
      ? [...targetUsersResult.value.values()]
      : null;
    if (!targetUsers || targetUsers.length < 1) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "No user with these IDs exists",
        },
      });
      return;
    }

    if (!(await recipientsRelated(stores, socket, targetUsers, callback))) {
      return;
    }

    const refusal = config.watchdog.inc(
      rateLimitNames.email,
      socket.userId,
      socket.appId,
      targetUsers.length,
    );
    if (refusal) {
      callback({ error: requestLimitError(refusal.message) });
      return;
    }

    // Senders pass `limits().mayEmail` (senderMayEmail), recipientsRelated and
    // the email rate limit. Recipients can turn off email per app.

    const { from, replyTo } = await resolveEmailSender(
      myUser,
      stores,
      config.email.userFrom,
    );

    // One email per recipient, so recipients don't see each other's address
    // Skipping who turned email off for this app or doesn't take it from
    // the sender; the sender isn't told
    const taking = new Set(
      await takingEmail(
        stores,
        socket.appId,
        socket.userId,
        targetUsers.map((u) => u.id),
      ),
    );
    for (const u of targetUsers.filter((u) => taking.has(u.id))) {
      const emailOptions: SendEmailOptions = {
        from,
        ...(replyTo ? { replyTo } : {}),
        to: [{ email: u.email, name: u.name ?? "" }],
        subject,
        ...(text !== undefined ? { text } : {}),
        ...(html !== undefined ? { html } : {}),
        ...(attachments !== undefined ? { attachments } : {}),
        ...(icalEvent !== undefined ? { icalEvent } : {}),
      };
      try {
        await config.email.sendUserEmail(emailOptions);
      } catch (e) {
        callback({
          error: {
            type: ErrorTypes.Unspecified,
            message: `Error sending email: ${getErrorMessage(e)}`,
          },
        });
        return;
      }
      // Keep record of sent emails
      await stores.sentEmails.insert({
        senderId: socket.userId,
        appId: socket.appId,
        ts: new Date(),
        content: emailOptions,
      });
    }

    callback({
      message: "Email sent successfully.",
    });
    return;
  };
};

/**
 * @param config Server configuration
 */
export const emailSendCalendarInvite = function (config: ServerConfig) {
  const stores = config.stores;

  /**
   * Send email event
   * @param payload
   * @param callback
   */
  return async function (
    this: BazaarSocket,
    payload: unknown,
    callback: ApiCallback,
  ) {
    const socket = this;

    const myUserResult = await stores.users.getById(socket.userId);
    if (!myUserResult.success) {
      callback({
        error: dbErrorToApiError(myUserResult.error, "Error looking up user"),
      });
      return;
    }
    const myUser = myUserResult.value;
    if (!myUser) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "User does not exist",
        },
      });
      return;
    }

    const value = validatePayload<EmailSendCalendarInvitePayload>(
      emailSendCalendarInviteSchema,
      payload,
      callback,
      "email:sendCalendarInvite",
    );
    if (!value) return;
    if (!(await senderMayEmail(stores, socket.userId, callback))) return;

    const { userIds, eventName, startTs, endTs, message, location } = value;
    const targetUsersResult = await stores.users.getMany(userIds);
    const targetUsers = targetUsersResult.success
      ? [...targetUsersResult.value.values()]
      : null;
    if (!targetUsers || targetUsers.length < 1) {
      callback({
        error: {
          type: ErrorTypes.BadRequest,
          message: "No user with these IDs exists",
        },
      });
      return;
    }

    if (!(await recipientsRelated(stores, socket, targetUsers, callback))) {
      return;
    }

    const refusal = config.watchdog.inc(
      rateLimitNames.email,
      socket.userId,
      socket.appId,
      targetUsers.length,
    );
    if (refusal) {
      callback({ error: requestLimitError(refusal.message) });
      return;
    }

    function toIcsDate(d: Date) {
      const pad = (n: number) => (n < 10 ? "0" + n : "" + n);
      const month = pad(d.getUTCMonth() + 1);
      const day = pad(d.getUTCDate());
      const hours = pad(d.getUTCHours());
      const minutes = pad(d.getUTCMinutes());
      const seconds = pad(d.getUTCSeconds());
      return (
        "" +
        d.getUTCFullYear() +
        month +
        day +
        "T" +
        hours +
        minutes +
        seconds +
        "Z"
      );
    }

    const { from, replyTo } = await resolveEmailSender(
      myUser,
      stores,
      config.email.userFrom,
    );
    // For ICS organizer, use the actual user email regardless of from address
    const organizerEmail = myUser.email;
    const organizerName = myUser.name ?? "";
    const subject = `Invitation: ${eventName} @ ${startTs.toString()} (${myUser.name})`;
    // Same event for everyone; each invite names only its recipient
    const uid = uuidv7();
    // Skipping who turned email off for this app or doesn't take it from
    // the sender; the sender isn't told
    const taking = new Set(
      await takingEmail(
        stores,
        socket.appId,
        socket.userId,
        targetUsers.map((u) => u.id),
      ),
    );
    for (const u of targetUsers.filter((u) => taking.has(u.id))) {
      const ics =
        `BEGIN:VCALENDAR\n` +
        `VERSION:2.0\n` +
        `BEGIN:VEVENT\n` +
        `SUMMARY:${eventName}\n` +
        `DTSTART:${toIcsDate(startTs)}\n` +
        `DTEND:${toIcsDate(endTs)}\n` +
        `DTSTAMP:${toIcsDate(new Date())}\n` +
        `UID:${uid}\n` +
        `DESCRIPTION:${message}\n` +
        `LOCATION:${location}\n` +
        `ORGANIZER;CN=${organizerName}:mailto:${organizerEmail}\n` +
        `ATTENDEE;CN=${u.name ?? ""}:mailto:${u.email}\n` +
        `STATUS:CONFIRMED\n` +
        `PRIORITY:0\n` +
        `END:VEVENT\n` +
        `END:VCALENDAR\n`;

      const emailOptions: SendEmailOptions = {
        from,
        ...(replyTo ? { replyTo } : {}),
        to: [{ email: u.email, name: u.name ?? "" }],
        subject,
        text: message,
        icalEvent: {
          method: "publish",
          content: ics,
        },
      };

      try {
        await config.email.sendUserEmail(emailOptions);
      } catch (e) {
        callback({
          error: {
            type: ErrorTypes.Unspecified,
            message: `Error sending event email: ${getErrorMessage(e)}`,
          },
        });
        return;
      }
      // Keep record of sent emails
      await stores.sentEmails.insert({
        senderId: socket.userId,
        appId: socket.appId,
        ts: new Date(),
        content: emailOptions,
      });
    }

    callback({
      message: "Event email sent successfully.",
    });
    return;
  };
};
