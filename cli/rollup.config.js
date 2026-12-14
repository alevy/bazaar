import json from "@rollup/plugin-json";
import resolve from "@rollup/plugin-node-resolve";
import esbuild from "rollup-plugin-esbuild";
import pkg from "./package.json" with { type: "json" };

// Bundles the mock and the server (workspace packages, never published); their
// runtime packages are the CLI's dependencies. `bzr mock` loads its own chunk.
export default {
  input: "src/bzr.ts",
  output: {
    dir: "dist",
    format: "es",
    entryFileNames: "bzr.js",
    chunkFileNames: "[name].js",
    banner: "#!/usr/bin/env node",
  },
  external: [
    /^node:/,
    ...Object.keys(pkg.dependencies).map((d) => new RegExp(`^${d}(/|$)`)),
  ],
  plugins: [
    resolve({ resolveOnly: [/^@bzr\//] }),
    json(),
    esbuild({
      target: "es2022",
      // The server `bzr login` uses when given none (publish-cli.yml)
      define: {
        "process.env.BZR_DEFAULT_SERVER": JSON.stringify(
          process.env.BZR_DEFAULT_SERVER ?? "",
        ),
      },
    }),
  ],
};
