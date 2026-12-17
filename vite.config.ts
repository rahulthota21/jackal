// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      // Offline support (feature 48). Registration happens only in src/lib/pwa.ts, which refuses
      // dev, iframes and preview hosts; the manifest is the hand-written public/manifest.webmanifest.
      VitePWA({
        strategies: "generateSW",
        registerType: "autoUpdate",
        injectRegister: null,
        manifest: false,
        filename: "sw.js",
        outDir: "dist/client",
        devOptions: { enabled: false },
        workbox: {
          navigateFallback: null,
          globPatterns: ["**/*.{js,css,svg,png,webmanifest,woff2}"],
          cleanupOutdatedCaches: true,
          // Receives files shared into the installed app (feature 7).
          importScripts: ["/share-sw.js"],
          runtimeCaching: [
            {
              // Pages: always try the network first, fall back to the last copy when offline.
              urlPattern: ({ request, url }) =>
                request.mode === "navigate" && !url.pathname.startsWith("/~oauth"),
              handler: "NetworkFirst",
            },
            {
              // The on-device search model and its runtime: fetched once, then kept for offline use.
              urlPattern: ({ url }) =>
                url.pathname.endsWith(".wasm") ||
                url.pathname.endsWith(".traineddata.gz") ||
                url.origin === "https://cdn.jsdelivr.net" ||
                url.hostname.endsWith("huggingface.co") ||
                url.hostname.endsWith("hf.co"),
              handler: "CacheFirst",
              options: { cacheName: "search-model", cacheableResponse: { statuses: [0, 200] } },
            },
            {
              urlPattern: ({ url }) =>
                url.origin === "https://fonts.googleapis.com" ||
                url.origin === "https://fonts.gstatic.com",
              handler: "StaleWhileRevalidate",
              options: { cacheName: "fonts" },
            },
          ],
        },
      }),
    ],
  },
});
