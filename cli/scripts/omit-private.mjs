// pnpm rewrites workspace:* into the packed manifest. The MCP tools, the mock and the server
// are private (bundled), so drop them before pack and put the original package.json back after.
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkgPath = join(root, "package.json");
const backupPath = join(root, ".prepack-backup.json");
const mode = process.argv[2];

if (mode === "remove") {
  const raw = readFileSync(pkgPath, "utf8");
  writeFileSync(backupPath, raw);
  const pkg = JSON.parse(raw);
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
  ]) {
    for (const name of [
      "@bzr/bazaar-mcp",
      "@bzr/bazaar-mock",
      "@bzr/bazaar-server",
    ]) {
      if (pkg[field]?.[name] != null) delete pkg[field][name];
    }
  }
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
} else if (mode === "restore") {
  if (!existsSync(backupPath)) {
    process.exit(0);
  }
  writeFileSync(pkgPath, readFileSync(backupPath));
  unlinkSync(backupPath);
} else {
  console.error("usage: omit-private.mjs remove|restore");
  process.exit(1);
}
