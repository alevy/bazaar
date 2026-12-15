import { defineConfig } from "vite";

// The Pages workflow sets BASE_PATH=/<repo>/. Locally it is "/".
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
});
