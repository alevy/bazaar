import { defineConfig } from "vite";

// The Pages workflow sets BASE_PATH=/<repo>/. Locally it is "/".
// allowedHosts lets test people open the dev server as <name>.localhost.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  server: {
    host: "127.0.0.1",
    port: Number(process.env.DEV_PORT ?? 5173),
    strictPort: false,
    allowedHosts: [".localhost"],
  },
});
