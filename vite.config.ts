import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    svelte(),
    {
      name: 'dev-csp-ws',
      transformIndexHtml: (html) =>
        mode === 'development'
          ? html.replace("connect-src 'self' wss:;", "connect-src 'self' wss: ws://localhost:* ws://127.0.0.1:*;")
          : html,
    },
    VitePWA({
      // Register the offline service worker from the page itself, and pick up new versions on
      // the next open without asking. (It was previously left unregistered, so the installed
      // app had no offline mode.)
      registerType: 'autoUpdate',
      injectRegister: 'script',
      pwaAssets: { config: true, overrideManifestIcons: true },
      manifest: {
        id: './',
        name: 'SliceWyse',
        short_name: 'SliceWyse',
        description: 'Split bills with friends. Free, open source and end-to-end encrypted — nobody in the middle.',
        lang: 'en',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F3EFE7',
        theme_color: '#F3EFE7',
        categories: ['finance', 'productivity', 'utilities'],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}', '**/*-latin-*.woff2', '**/*-latin-ext-*.woff2'],
        // Other scripts (Greek, Cyrillic, Vietnamese) load on demand and are cached once used.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('.woff2'),
            handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 30 } },
          },
        ],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/privacy\.html$/],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
      // The Android app ships every file inside the APK, so it needs no offline worker.
      disable: mode === 'android',
    }),
  ],
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.{test,spec}.ts'],
    exclude: ['tests/e2e/**'],
    setupFiles: ['tests/setup/noNetwork.ts'],
  },
}));
