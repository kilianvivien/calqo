import { defineConfig, type PluginOption } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

/** `main.tsx` shows the window first and then loads the app. Announce the app's
 * chunks in the page, so that they download while the web fonts' stylesheet
 * still holds back the first script. */
const preloadApp = (): PluginOption => ({
  name: 'calqo-preload-app',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle = {} }) {
      const files = new Set<string>();
      const add = (file: string) => {
        const chunk = bundle[file];
        if (files.has(file) || chunk?.type !== 'chunk') return;
        files.add(file);
        chunk.imports.forEach(add);
      };
      for (const [file, chunk] of Object.entries(bundle))
        if (chunk.type === 'chunk' && chunk.name === 'startApp') add(file);
      if (!files.size) throw new Error('The startApp chunk is missing.');
      return [...files].map((file) => ({
        tag: 'link',
        attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` },
        injectTo: 'head' as const,
      }));
    },
  },
});

const plugins: PluginOption[] = [react(), tailwindcss(), preloadApp()];

// Register a service worker so installed PWAs pick up new builds instead of
// staying pinned to a cached bundle. We use `autoUpdate` with `skipWaiting` +
// `clientsClaim`: a freshly deployed worker activates and claims open pages
// immediately, then the page reloads onto the new assets. A `prompt` flow left
// iOS/WebKit stranded on a stale (or half-updated, blank) shell — updates never
// reliably reached the home-screen instance. Skipped under Vitest, where the
// `virtual:pwa-register` module isn't wired up.
if (!process.env.VITEST) {
  plugins.push(
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      // The manifest already ships in public/manifest.webmanifest (linked from
      // index.html); let the plugin own only the service worker.
      manifest: false,
      workbox: {
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        navigateFallback: '/index.html',
        // The offline inference runtime is a separate, hashed WASM asset.
        maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
        globPatterns: ['**/*.{js,mjs,wasm,woff,woff2,css,html,png,svg,webp,webmanifest,bcmap,pfb}'],
      },
    }),
  );
}

// https://vite.dev/config/
export default defineConfig({
  plugins,
  worker: { format: 'es' },
  // Vite's default build target ('baseline-widely-available') assumes Safari 16+.
  // On an older iOS WebKit the bundle can then ship syntax Safari can't parse,
  // which fails silently as a blank white screen (while Chrome/Android runs the
  // same build fine). Down-level to Safari 14 so the emitted JS is parseable on
  // the iOS versions still in the wild.
  build: {
    target: ['es2020', 'safari14'],
    rolldownOptions: {
      output: {
        // Split the large, rarely changing libraries out of the app chunk so
        // every chunk stays under the PWA precache limit (2 MiB) and vendor
        // code stays cached across releases. Only libraries the editor loads
        // at startup are named here: naming a lazily imported library (the AI
        // SDK, mediabunny) would pull it into the startup path, and so would a
        // catch-all `node_modules` group.
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-canvas',
              test: /node_modules[\\/](konva|react-konva|react-reconciler)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-core',
              test: /node_modules[\\/](zod|dexie|immer|zustand|i18next|react-i18next|i18next-browser-languagedetector|dompurify|lucide-react|@dnd-kit[\\/][^\\/]+)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Under Vitest the PWA plugin is skipped, so stub its virtual module.
      ...(process.env.VITEST
        ? {
            'virtual:pwa-register': fileURLToPath(
              new URL('./src/tests/pwaRegisterStub.ts', import.meta.url),
            ),
          }
        : {}),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
});
