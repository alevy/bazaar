import { z } from "zod";
import type { Me } from "../bazaar-client/types.ts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ConnectFlow } from "../auth/provider.ts";
import { safe, text, type ToolModule } from "./format.ts";

const NEXT =
  "Next: the user can't see this tool result, so first send them a message with this link (as reply text, not thinking). Only after that, call bazaar_connect with waitSeconds: 30 to wait for their answer.";
const APPROVE =
  "The user approves access there, on Bazaar's own page; they never give you a password or a token.";
const opened = (url: string, lead = "Bazaar's consent page is open") =>
  `${lead} in your browser (if it didn't open, visit ${url}). ${APPROVE} ${NEXT}`;
/** The skill's cap is two waits (30 s, then 120 s); after the 120 s wait, stop instead of inviting a third. */
const LAST_WAIT_SECONDS = 120;
const stillOpen = (url: string, waitedSeconds: number) =>
  waitedSeconds >= LAST_WAIT_SECONDS
    ? `Still waiting for the user to answer at ${url}. ` +
      "Stop waiting now: tell the user, with the full link written out, that the page stays open until it times out (about 5 minutes after it opened), and ask them to tell you when they're done; then call bazaar_connect once more, without waitSeconds, to check."
    : `Still waiting for the user to answer at ${url}. The page is still open. ` +
      "I'll keep waiting, or tell me when you're done. (If you haven't yet sent the user a message with this link, do that now; then call bazaar_connect with waitSeconds: 120 to keep waiting.)";

export const register: ToolModule = (server, { auth, connect }) => {
  if (connect) registerConnect(server, connect);

  server.registerTool(
    "bazaar_whoami",
    {
      description:
        "Shows the connected Bazaar user's name, id and organizations, and their storage: their own data, and app databases (data that belongs to an app rather than a person). Use it to check who is connected, to find an organization id, or to check storage limits. Usage is as Bazaar last recorded it, which can lag.",
      inputSchema: {},
      annotations: { title: "Who am I", readOnlyHint: true },
    },
    safe(async () => {
      const me = await (await auth.dashboard()).me();
      const orgs = me.orgs.length
        ? me.orgs.map((o) => `${o.name} (${o.id})`).join(", ")
        : "none";
      const lines = [
        `Name: ${me.name || "(none)"}`,
        `Id: ${me.id}`,
        `Organizations: ${orgs}`,
      ];
      return text([...lines, ...storageLines(me.storage)].join("\n"));
    }),
  );
};

function registerConnect(server: McpServer, connect: ConnectFlow): void {
  server.registerTool(
    "bazaar_connect",
    {
      description:
        "Connects to the user's Bazaar account: opens Bazaar's consent page in the browser, where the user approves access, so no password or token ever goes through the chat. Never ask the user for a password or token, and never use one they paste. First call it without waitSeconds: it opens the page and returns the page's URL at once; show that link to the user in your reply. Then call it with waitSeconds (a short first wait such as 30, then 120) so you notice the answer automatically; it returns as soon as the connection succeeds or fails (a failure opens a new page). Wait at most twice: if the 120-second wait also times out, stop waiting, tell the user the page stays open until it times out, and call once more (without waitSeconds) when they say they are done. Use this first, or whenever another Bazaar tool says the connection is missing or expired.",
      inputSchema: {
        waitSeconds: z
          .number()
          .int()
          .min(0)
          .max(120)
          .default(0)
          .describe(
            "Seconds to wait for the token to be pasted before returning (0 = return at once)",
          ),
      },
      annotations: {
        title: "Connect to Bazaar",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    safe(async ({ waitSeconds }) => {
      let s = await connect.startConnect();
      if (waitSeconds > 0 && s.status === "pending") {
        s = await connect.waitForConnect(waitSeconds * 1000);
      }
      switch (s.status) {
        case "connected":
          return text(`Connected as ${s.me.name || s.me.id}.`);
        case "pending":
          return text(
            s.started ? opened(s.url) : stillOpen(s.url, waitSeconds),
          );
        case "failed":
          return text(`${s.message} ${opened(s.url, "I opened a new page")}`);
      }
    }),
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  for (; v >= 1024 && i < units.length - 1; i++) v /= 1024;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function describeUse(u: { used: number; limit: number | null }): string {
  return u.limit === null
    ? `${formatBytes(u.used)} used, no limit`
    : `${formatBytes(u.used)} used of ${formatBytes(u.limit)}`;
}

export function storageLines(st: Me["storage"]): string[] {
  const out: string[] = [];
  if (st?.own) out.push(`Storage, own data: ${describeUse(st.own)}`);
  if (st?.apps) {
    const note =
      st.apps.limit === 0
        ? " (no allowance: writes to an app database of an app you own personally are refused)"
        : "";
    out.push(`Storage, app databases: ${describeUse(st.apps)}${note}`);
  }
  return out;
}
