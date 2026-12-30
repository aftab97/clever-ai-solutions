// Bundles the API and all workspace packages into one file, so the production image needs no node_modules.
import { build } from "esbuild";

await build({
  entryPoints: { server: "src/server.ts", jobserve: "src/jobserve-worker.ts" },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  // Some dependencies are CommonJS and call require(); give the ESM bundle a real require.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  // The headless browser is installed separately in the runtime image (see Dockerfile), not bundled.
  external: ["playwright", "playwright-core", "chromium-bidi"],
  logLevel: "info",
});
