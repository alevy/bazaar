import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
  chmod,
} from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { config } from "./config.js";

export type Credentials = {
  baseUrl: string;
  dashboardToken: string;
  userId: string;
  userName: string;
  appTokens: Record<
    string,
    { token: string; dataUri: string; expiresAt?: number }
  >;
};

const FILE = "credentials.json";

function paths() {
  const { configDir } = config();
  return { dir: configDir, file: join(configDir, FILE) };
}

/** Returns null when absent, unreadable/corrupt, or saved for a different base URL. Never throws token contents. */
export async function loadCredentials(): Promise<Credentials | null> {
  const { file } = paths();
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return null;
  }
  let parsed: Credentials;
  try {
    parsed = JSON.parse(raw) as Credentials;
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.baseUrl !== config().baseUrl
  )
    return null;
  if (typeof parsed.dashboardToken !== "string") return null;
  return parsed;
}

export async function saveCredentials(c: Credentials): Promise<void> {
  const { dir, file } = paths();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});
  const tmp = join(dir, `.${FILE}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw new Error(
      `Could not write credentials file (${(e as NodeJS.ErrnoException).code ?? "error"})`,
    );
  }
}

export async function clearCredentials(): Promise<void> {
  await rm(paths().file, { force: true });
}
