import type { ToolGrantRecord } from "./db-records.ts";

// Augment Express Request to include user property set by auth middleware
declare global {
  namespace Express {
    interface Request {
      user?: string;
      /** The tool grant whose token authenticated the request */
      tokenId?: string;
      /** That grant, as read for this request */
      toolGrant?: ToolGrantRecord;
    }
  }
}

// Express 5 types params as string | string[] to support wildcard routes.
// This codebase only uses named :params (never *wildcards), so narrow to string.
export type { Response, NextFunction } from "express";
export type Request = import("express").Request<Record<string, string>>;
