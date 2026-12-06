// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * The self-boot loader build (a SEPARATE pass after the app build;
 * `npm run build` runs both). Emits `dist/webverse-boot.js` (the STABLE,
 * swappable one-liner an author includes: `<script type="module"
 * src="…/webverse-boot.js">`) + its own hashed chunks under `dist/boot-assets/`.
 *
 * Why a separate pass, not a second entry in `vite.config.ts`: a second entry
 * sharing the runtime with `index.html` reshapes the app's chunk graph and
 * inflates the honest main-bundle first-paint number (~10 KB gzip of
 * chunk-fragmentation overhead). Building the boot independently keeps the app's
 * first-paint byte-identical (NFR2). The boot carries its own copy of the
 * runtime — a self-boot page never loads the app, so there is nothing to share.
 *
 * `emptyOutDir:false` so this pass writes alongside the app build without wiping
 * it; `base: './'` (relative) so `webverse-boot.js` + its `boot-assets/` imports
 * resolve from any hosted `dist/` directory (NFR1, no SPA fallback).
 */
export default defineConfig({
  base: './',
  resolve: {
    alias: {
      // NFR2 — same alias as vite.config.ts: browser builds swap xmldom for
      // the native-DOMParser shim (src/veml/xmldomShim.ts).
      '@xmldom/xmldom': fileURLToPath(new URL('./src/veml/xmldomShim.ts', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    emptyOutDir: false,
    rollupOptions: {
      input: { 'webverse-boot': 'src/boot/selfBoot.ts' },
      output: {
        entryFileNames: 'webverse-boot.js',
        chunkFileNames: 'boot-assets/[name]-[hash].js',
        assetFileNames: 'boot-assets/[name]-[hash][extname]',
      },
    },
  },
});
