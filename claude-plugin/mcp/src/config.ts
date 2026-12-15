import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_BASE_URL = "https://cloud.bzr.dev";

export function config(): { baseUrl: string; configDir: string } {
  const baseUrl = (process.env.BAZAAR_URL || DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const xdg = process.env.XDG_CONFIG_HOME;
  const root = xdg ? xdg : join(homedir(), ".config");
  // Defensive: the dev provider never reads credentials; this just keeps any stray read away from the real dir.
  return {
    baseUrl,
    configDir: join(
      root,
      process.env.BAZAAR_DEV === "1" ? "bazaar-mcp-dev" : "bazaar-mcp",
    ),
  };
}
