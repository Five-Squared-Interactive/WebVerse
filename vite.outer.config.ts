// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { defineConfig } from 'vite';
import { withHandoffService, withOuterSettings } from './tooling/outer-page.mjs';

/**
 * The page around a world frame (`app.html`), built in a pass of its own
 * after the app and the self-boot loader (`npm run build` runs all three).
 *
 * It is a separate pass for the reason the self-boot loader is: a second
 * entry in `vite.config.ts` would share chunks with `index.html` and change
 * what that page downloads before first paint. This page holds no engine
 * code at all: an address bar, and the checks on what a frame tells it.
 *
 * `emptyOutDir: false` so the pass writes beside the app build; `base: './'`
 * so `dist/` works from any directory on a plain static file server.
 */
export default defineConfig({
  base: './',
  plugins: [
    {
      // A deployment that hands worlds to a service names it once, as
      // WEBVERSE_HANDOFF=<the service's address>, and the three lines of the
      // page that have to agree about it are written from that one value
      // (tooling/outer-page.mjs). Unset, the page is built as it is written:
      // no service, and no form may leave it. The address its worlds are framed
      // at and its lobby are written the same way, from
      // WEBVERSE_STRAIGHTFOUR_DOMAIN and WEBVERSE_LOBBY; unset, this machine's
      // frame address and the lobby beside the page.
      name: 'outer-page-handoff',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => withOuterSettings(withHandoffService(html, process.env.WEBVERSE_HANDOFF), process.env),
      },
    },
  ],
  // dist/ already holds the app build's copy of public/.
  publicDir: false,
  build: {
    target: 'es2022',
    sourcemap: true,
    emptyOutDir: false,
    rollupOptions: {
      input: { app: 'app.html' },
      output: {
        entryFileNames: 'outer-assets/[name]-[hash].js',
        chunkFileNames: 'outer-assets/[name]-[hash].js',
        assetFileNames: 'outer-assets/[name]-[hash][extname]',
      },
    },
  },
});
