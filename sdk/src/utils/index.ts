import {
  type Doc,
  SendNotification,
  type SubscribeListener,
} from "../types/index.js";

/**
 * Constant of all the error types
 *
 */
export enum ErrorTypes {
  BadRequest = 0,
  Unspecified = 1,
  NoPermission = 2,
  ReservedCollectionName = 3,
  CollectionDoesNotExist = 4,
  DatabaseDoesNotExist = 5,
  AlreadyExists = 6,

  // Entity does not exist
  UserDoesNotExist = 11,
  OrgDoesNotExist = 12,
  TeamDoesNotExist = 13,
  FileDoesNotExist = 14,

  // Limits
  NoSpace = 21,
  RequestLimit = 22,
  LimitReached = 23,

  // Account state
  ProfileIncomplete = 31,
}

/**
 *
 */
export class BazaarError extends Error {
  type: number;

  constructor(type: number, ...params: ConstructorParameters<typeof Error>) {
    super(...params);

    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace !== undefined) {
      Error.captureStackTrace(this, BazaarError);
    }

    this.name = "BazaarError";
    this.type = type;
  }
}

export function isUserDoesNotExistError(e: unknown) {
  return e instanceof BazaarError && e.type === ErrorTypes.UserDoesNotExist;
}

export function isNoAppUserError(e: unknown) {
  return e instanceof BazaarError && e.type === ErrorTypes.DatabaseDoesNotExist;
}

export function isNoPermissionError(e: unknown) {
  return e instanceof BazaarError && e.type === ErrorTypes.NoPermission;
}

/**
 * Whether two JSON values are the same. Key order doesn't count: Postgres
 * doesn't keep it.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) =>
      key in b &&
      deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

/**
 * Generates a secure random string using the browser crypto functions
 */
export function generateRandomString(): string {
  const array = new Uint32Array(28);
  window.crypto.getRandomValues(array);
  return Array.from(array, (dec) => ("0" + dec.toString(16)).slice(-2)).join(
    "",
  );
}

/**
 * Opens and centers pop-up on specific window to account for multiple monitors
 * @param url url to open
 * @param windowName name to identify pop-up window
 * @param win the parent/opener window
 * @returns `Window` if successful, `null` if blocked by a built-in browser pop-up blocker. Otherwise fails silently I think...
 */
export function popupWindow(
  url: string,
  windowName: string,
  win: Window,
): Window | null {
  const w = 500;
  const h = 608;
  const top = win.top ?? win;
  const y = top.outerHeight / 2 + top.screenY - h / 2;
  const x = top.outerWidth / 2 + top.screenX - w / 2;
  return win.open(
    url,
    windowName,
    `popup=yes, width=${w}, height=${h}, top=${y}, left=${x}`,
  );
}

export function arrayMirrorSubscribeListener<T extends Doc>(
  data: T[],
  listener?: SubscribeListener<T>,
) {
  // Clear the array before returning the listener
  data.length = 0;
  return {
    onInitial: (doc: T) => {
      data.push(doc);
      if (listener && listener.onInitial) {
        listener.onInitial(doc);
      }
    },
    onAdd: (doc: T) => {
      data.push(doc);
      if (listener && listener.onAdd) {
        listener.onAdd(doc);
      }
    },
    onChange: (oldDoc: T, newDoc: T) => {
      const idx = data.findIndex((d) => d.id === oldDoc.id);
      if (idx > -1) {
        data[idx] = newDoc;
      } else {
        // It is missing for some reason, add it.
        data.push(newDoc);
      }
      if (listener && listener.onChange) {
        listener.onChange(oldDoc, newDoc);
      }
    },
    onDelete: (doc: T) => {
      const idx = data.findIndex((d) => d.id === doc.id);
      if (idx > -1) {
        data.splice(idx, 1);
      }
      if (listener && listener.onDelete) {
        listener.onDelete(doc);
      }
    },
  };
}

/**
 * Keeps an object in sync with a doc, in place. Empty while there is no doc.
 */
export function objectMirrorSubscribeListener<T extends Doc>(
  data: Partial<T>,
  listener?: SubscribeListener<T>,
) {
  const mirror = (doc?: T) => {
    for (const key of Object.keys(data)) {
      delete data[key as keyof T];
    }
    if (doc) Object.assign(data, doc);
  };
  return {
    onInitial: (doc: T) => {
      mirror(doc);
      if (listener && listener.onInitial) {
        listener.onInitial(doc);
      }
    },
    onAdd: (doc: T) => {
      mirror(doc);
      if (listener && listener.onAdd) {
        listener.onAdd(doc);
      }
    },
    onChange: (oldDoc: T, newDoc: T) => {
      mirror(newDoc);
      if (listener && listener.onChange) {
        listener.onChange(oldDoc, newDoc);
      }
    },
    onDelete: (doc: T) => {
      mirror();
      if (listener && listener.onDelete) {
        listener.onDelete(doc);
      }
    },
  };
}

/** @deprecated Leave out `permissions.create`'s notification instead. */
export const noSharingNotification = {
  createNotification: false,
  sendMessage: SendNotification.NEVER,
};
