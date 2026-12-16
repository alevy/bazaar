import Joi from "joi";
import { GranteeType } from "@bzr/bazaar-types";
import type { ApiCallback } from "../types/api.ts";
import type { Request, Response } from "../types/express.ts";
import { ErrorTypes } from "./api.ts";
import {
  filterError,
  filterTerms,
  maxFilterTerms,
} from "../db/filter/filter.ts";

/**
 * Validate a payload against a Joi schema.
 * Returns the validated value on success, or calls the callback with an error and returns null.
 */
export function validatePayload<T>(
  schema: Joi.ObjectSchema<T>,
  payload: unknown,
  callback: ApiCallback,
  event: string,
): T | null {
  const { error, value } = schema.validate(payload);
  if (error) {
    callback({
      error: {
        type: ErrorTypes.BadRequest,
        message: toErrorString(error, event),
      },
    });
    return null;
  }
  return value;
}

/**
 * Validate an Express request body against a Joi schema.
 * Returns the validated value on success, or sends a 400 response and returns null.
 */
export function validateBody<T>(
  schema: Joi.ObjectSchema<T>,
  req: Request,
  res: Response,
): T | null {
  const { error, value } = schema.validate(req.body);
  if (error) {
    res.status(400).send({ message: toErrorString(error) });
    return null;
  }
  return value;
}

/** Take a Joi validation error and concatenate messages to a string */
export const toErrorString = (error: Joi.ValidationError, event?: string) => {
  const prefix =
    event != null && event !== ""
      ? `Payload validation error during ${event}: `
      : "";
  const errorMessage = error.details.reduce(
    (message, details) => `${message}${details.message}. `,
    "",
  );
  return `${prefix}${errorMessage}`;
};

export const permissionTypeValidation = Joi.string().valid(
  "read",
  "insert",
  "update",
  "delete",
);

export const sendNotificationValidation = Joi.string().valid(
  "never",
  "always",
  "invite-only",
);

// A path on the app's origin, e.g. "/chats/42": what a click on a
// notification opens. No "//" or "/\", nor whitespace browsers strip to get
// one: another site
export const appPathValidation = Joi.string()
  .max(500)
  .pattern(/^\/(?![/\\])\S*$/);

export const granteeTypeValidation = Joi.string().valid(
  ...Object.values(GranteeType),
);

/** A filter in a payload. Tokens (`$teams`, …) are resolved later. */
export const filterSchema = Joi.object().custom((value: unknown) => {
  const e = filterError(value, { tokens: true });
  if (e != null) throw new Error(e);
  if (filterTerms(value as Record<string, unknown>) > maxFilterTerms) {
    throw new Error(`filter can have at most ${maxFilterTerms} terms`);
  }
  return value;
});
