/** Bugs the tool spec must catch (spec/mutants.ts): apps chosen, data scopes */
import type { Mutant } from "../spec/mutants.ts";

export const mutants: Mutant[] = [
  [
    "a route's app isn't checked against the grant",
    "middleware/auth.ts",
    "if (appId != null && !reaches(grant.apps, appId)) {",
    "if (false) {",
  ],
  [
    "the app list shows apps the grant leaves out",
    "controllers/apps.ts",
    "res.send(grant ? apps.filter((a) => reaches(grant.apps, a.id)) : apps);",
    "res.send(apps);",
  ],
  [
    "an app the tool makes doesn't join an only-these grant",
    "controllers/apps.ts",
    "? { only: [...grant.apps.only, appId] }",
    "? { only: grant.apps.only }",
  ],
  [
    "all-except reaches the excluded",
    "tools/index.ts",
    ": !apps.except.includes(appId);",
    ": true;",
  ],
  [
    "data:read writes",
    "routes/api.ts",
    'if (kind === "write" && socket.readOnly === true) {',
    "if (false) {",
  ],
  [
    "a write event counts as a read",
    "tools/events.ts",
    '"v1:collection:insertOne": "write",',
    '"v1:collection:insertOne": "read",',
  ],
  [
    "an event not for tools goes through",
    "routes/api.ts",
    "if (kind == null) return refuse(toolEventMessage(event));",
    "if (kind == null) return next();",
  ],
  [
    "an open socket outlives its grant",
    "routes/api.ts",
    "if (refusal == null) return next();",
    "return next();",
  ],
  [
    "a new socket outlives its grant",
    "middleware/auth.ts",
    "if (refusal != null) return next(new Error(refusal));",
    "",
  ],
  [
    "the grant check ignores the app",
    "tools/grant-check.ts",
    "    !reaches(grant.apps, appId)\n",
    "    false\n",
  ],
  [
    "the swap ignores who manages the app",
    "controllers/tools.ts",
    "if (!(await managesAppId(stores, appId, userId))) {",
    "if (false) {",
  ],
  [
    "data:read swaps for a writing token",
    "controllers/tools.ts",
    "      readOnly: !write,\n",
    "      readOnly: false,\n",
  ],
  [
    "SDK REST takes a tool's app token",
    "middleware/sdk-auth.ts",
    "    if ((session as { toolGrantId?: string }).toolGrantId != null) {\n      res.status(403)",
    "    if (false) {\n      res.status(403)",
  ],
  [
    "a malformed app choice is taken as all",
    "tools/index.ts",
    'if (keys.length !== 1 || (key !== "only" && key !== "except")) return null;',
    'if (keys.length !== 1 || (key !== "only" && key !== "except")) return undefined;',
  ],
  [
    "a revoked grant leaves its sockets open",
    "controllers/tools.ts",
    "    config.disconnectToolSockets?.(userId, grant.id);\n",
    "",
  ],
  [
    "an edit closes the sockets of apps still reached",
    "server.ts",
    "(apps == null || !reaches(apps, socket.appId))",
    "true",
  ],
];
