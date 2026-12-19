import type { AuditCategory } from "../types/db-records.ts";

/**
 * Categorize a Socket.IO event name into an audit category.
 * Returns null for events that should not be logged (subscriptions, unsubscribe, etc.).
 */
export function categorizeSocketEvent(event: string): AuditCategory | null {
  // Mutations
  if (
    event.includes(":insertOne") ||
    event.includes(":updateOne") ||
    event.includes(":replaceOne") ||
    event.includes(":deleteOne") ||
    event.includes(":deleteAll") ||
    event === "v1:files:updateMetadata" ||
    event === "v1:files:delete"
  ) {
    return "mutation";
  }

  // Reads
  if (event.includes(":getOne") || event.includes(":getAll")) {
    return "read";
  }

  // DDL
  if (
    event === "v1:collections:create" ||
    event === "v1:collections:drop" ||
    event === "v1:collections:list" ||
    event === "v1:tables:create" ||
    event === "v1:tables:drop" ||
    event === "v1:tables:list" ||
    event === "v1:tables:describe" ||
    event === "v1:tables:addColumn" ||
    event === "v1:tables:removeColumn" ||
    event === "v1:tables:renameColumn" ||
    event === "v1:tables:alterColumn"
  ) {
    return "ddl";
  }

  // Permissions
  if (
    event.startsWith("v1:permissions:") ||
    event.startsWith("v1:granted_permissions:") ||
    event.startsWith("v1:links:") ||
    event.startsWith("v1:groups:")
  ) {
    return "permission";
  }

  // Files metadata reads
  if (
    event === "v1:files:getMetadata" ||
    event === "v1:files:getUrl" ||
    event === "v1:files:list"
  ) {
    return "read";
  }

  return null;
}

/**
 * Categorize a REST API request into an audit category.
 * Returns null for endpoints that should not be logged.
 */
export function categorizeRestEvent(
  method: string,
  path: string,
  extra?: (method: string, path: string) => AuditCategory | undefined,
): AuditCategory | null {
  const upper = method.toUpperCase();

  // A deployment's own routes
  const own = extra?.(upper, path);
  if (own != null) return own;

  // Auth endpoints
  if (path.startsWith("/auth/") || path.startsWith("/oauth2/")) {
    return "auth";
  }

  // Admin/management endpoints
  if (path.startsWith("/teams/") || path.startsWith("/organizations/")) {
    if (upper === "GET") return "read";
    return "admin";
  }

  // Data mutation endpoints
  if (["POST", "PUT", "PATCH", "DELETE"].includes(upper)) {
    // Apps, databases, sessions, contacts, etc.
    return "mutation";
  }

  if (upper === "GET") {
    return "read";
  }

  return null;
}
