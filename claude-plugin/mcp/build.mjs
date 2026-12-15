import { build } from "esbuild";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const requireBanner = {
  js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
};

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/server.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: requireBanner,
});

// The local Bazaar mock (bazaar-dev): the workspace's mock, bundled so the plugin needs no npm
// install. It serves the dashboard from ./frontend next to itself, so copy the dashboard's build
// along (built first: @bzr/bazaar-frontend is a devDependency, so turbo builds it before this).
const require = createRequire(import.meta.url);
const mockDir = dirname(require.resolve("@bzr/bazaar-mock/package.json"));
const frontendDist = join(dirname(require.resolve("@bzr/bazaar-frontend/package.json")), "dist");
if (!existsSync(join(frontendDist, "index.html"))) {
  throw new Error(`${frontendDist} is missing: build the dashboard first (pnpm --filter @bzr/bazaar-frontend run build)`);
}
await build({
  entryPoints: [join(mockDir, "src/mock.ts")],
  outfile: "dist/mock.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: requireBanner,
});
rmSync("dist/frontend", { recursive: true, force: true });
cpSync(frontendDist, "dist/frontend", {
  recursive: true,
  filter: (src) => !src.endsWith(".tsbuildinfo"),
});
cpSync(join(mockDir, "LICENSE"), "dist/mock.LICENSE");
// Ties the mock's life to the server's and binds it to loopback (see the file).
cpSync("src/dev/mock-launcher.mjs", "dist/mock-launcher.mjs");
// Lets a test catch a dist/mock.js left over from another mock version.
const mockVersion = JSON.parse(readFileSync(join(mockDir, "package.json"), "utf8")).version;
writeFileSync("dist/mock.version", mockVersion + "\n");
