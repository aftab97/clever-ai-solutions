import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Two separate bundles: the admin console (index.html) and the read-only client portal (portal.html).
  build: { rollupOptions: { input: { main: resolve(__dirname, "index.html"), portal: resolve(__dirname, "portal.html") } } },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8080" },
  },
});
