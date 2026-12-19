/**
 * The socket events an app token a tool swapped for (`data:read`,
 * `data:write`) may call: an app's data, its sharing and groups. `read`
 * events take either scope, `write` ones `data:write`. Not listed (email,
 * notifications, push, the market, the user's contacts): refused. Files'
 * contents go over SDK REST, by the same scopes (middleware/sdk-auth.ts).
 * Every event the server has is in `toolEvents` or `notForTools`
 * (tests/tool-spec), so a new one is decided, not let through.
 */
export const toolEvents: Record<string, "read" | "write"> = {
  "v1:createContext": "read",
  "v1:releaseContext": "read",

  "v1:collection:getOne": "read",
  "v1:collection:getAll": "read",
  "v1:collection:subscribeOne": "read",
  "v1:collection:subscribeAll": "read",
  "v1:collection:unsubscribe": "read",
  "v1:collection:insertOne": "write",
  "v1:collection:updateOne": "write",
  "v1:collection:replaceOne": "write",
  "v1:collection:deleteOne": "write",
  "v1:collection:deleteAll": "write",

  "v1:collections:list": "read",
  "v1:collections:create": "write",
  "v1:collections:drop": "write",

  "v1:tables:list": "read",
  "v1:tables:describe": "read",
  "v1:tables:create": "write",
  "v1:tables:drop": "write",
  "v1:tables:addColumn": "write",
  "v1:tables:removeColumn": "write",
  "v1:tables:renameColumn": "write",
  "v1:tables:alterColumn": "write",

  "v1:table:getOne": "read",
  "v1:table:getAll": "read",
  "v1:table:subscribeOne": "read",
  "v1:table:subscribeAll": "read",
  "v1:table:unsubscribe": "read",
  "v1:table:insertOne": "write",
  "v1:table:updateOne": "write",
  "v1:table:replaceOne": "write",
  "v1:table:deleteOne": "write",
  "v1:table:deleteAll": "write",

  "v1:permissions:list": "read",
  "v1:permissions:create": "write",
  "v1:permissions:delete": "write",

  "v1:links:list": "read",
  "v1:links:subscribe": "read",
  "v1:links:unsubscribe": "read",
  "v1:links:create": "write",
  "v1:links:delete": "write",

  "v1:granted_permissions:list": "read",
  "v1:granted_permissions:subscribe": "read",
  "v1:granted_permissions:unsubscribe": "read",
  "v1:granted_permissions:delete": "write",

  "v1:groups:get": "read",
  "v1:groups:list": "read",
  "v1:groups:create": "write",
  "v1:groups:addMember": "write",
  "v1:groups:removeMember": "write",
  "v1:groups:delete": "write",

  "v1:users:get": "read",
  "v1:organizations:get": "read",
  "v1:organizations:list": "read",
  "v1:teams:list": "read",

  "v1:files:getMetadata": "read",
  "v1:files:getUrl": "read",
  "v1:files:list": "read",
  "v1:files:subscribePath": "read",
  "v1:files:unsubscribe": "read",
  "v1:files:updateMetadata": "write",
  "v1:files:delete": "write",
};

/** Events no tool token reaches: they act as the user beyond app data */
export const notForTools = [
  "v1:contacts:list",
  "v1:contacts:subscribe",
  "v1:contacts:unsubscribe",
  "v1:notifications:create",
  "v1:notifications:subscribe",
  "v1:notifications:unsubscribe",
  "v1:notifications:list",
  "v1:notifications:hide",
  "v1:notifications:delete",
  "v1:push:key",
  "v1:push:subscribe",
  "v1:push:subscribed",
  "v1:push:unsubscribe",
  "v1:email:sendMessage",
  "v1:email:sendCalendarInvite",
  "v1:products:create",
  "v1:products:list",
  "v1:products:update",
  "v1:products:delete",
  "v1:purchases:list",
  "v1:sales:list",
  "v1:market:canSell",
  "v1:monetization:status",
];

/** Sharing may notify the people shared with; tools may not (notForTools) */
export const toolNotifyMessage =
  "Tool tokens can't send notifications: share without one";
export const toolEventMessage = (event: string) =>
  `Tool tokens can't call ${event}`;
/** `what`: an event, or what a REST route does */
export const toolReadOnlyMessage = (what: string) =>
  `This tool may only read data: ${what} needs data:write`;
