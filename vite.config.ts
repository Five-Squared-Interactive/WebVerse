// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { framedPage } from './tooling/framed-pages.mjs';
import { singlePageSettings, withSinglePageSettings } from './tooling/single-page.mjs';

/** Resolves from the converter's own package: its compiled parts are its dependencies, not this app's. */
const ingestRequire = createRequire(createRequire(import.meta.url).resolve('@fivesqd/ingest/package.json'));

/**
 * Mirror of the shader-import manifests — NFR6. Union across ALL registered
 * manifest modules: `src/engine/shaderImports.ts` (main bundle),
 * `src/engine/gltfChunk.ts` (the code-split glTF chunk), and
 * `src/scene/environment/photoDomeChunk.ts` (the code-split panorama chunk).
 *
 * Babylon imports shaders through COMPUTED dynamic specifiers Vite's dep
 * scanner cannot see; without this pre-include, dev-server shader chunks are
 * discovered late and 404 mid-session (`.vite/deps/*.fragment-*.js`).
 * `tooling/check-shader-imports.mjs` (npm run lint) fails the build when this
 * list and the manifests drift apart. Edit BOTH or neither.
 */
const shaderImportManifest = [
  // shaderImports.ts — StandardMaterial (GLSL always, WGSL capability-gated).
  '@babylonjs/core/Shaders/default.vertex',
  '@babylonjs/core/Shaders/default.fragment',
  '@babylonjs/core/ShadersWGSL/default.vertex',
  '@babylonjs/core/ShadersWGSL/default.fragment',
  // gltfChunk.ts — PBR (GLSL in-chunk, WGSL capability-gated) + glTF loader.
  '@babylonjs/core/Shaders/pbr.vertex',
  '@babylonjs/core/Shaders/pbr.fragment',
  '@babylonjs/core/ShadersWGSL/pbr.vertex',
  '@babylonjs/core/ShadersWGSL/pbr.fragment',
  '@babylonjs/loaders/glTF/glTFFileLoader',
  '@babylonjs/loaders/glTF/2.0',
  // photoDomeChunk.ts — BackgroundMaterial (PhotoDome): GLSL in-chunk, WGSL
  // capability-gated.
  '@babylonjs/core/Shaders/background.vertex',
  '@babylonjs/core/Shaders/background.fragment',
  '@babylonjs/core/ShadersWGSL/background.vertex',
  '@babylonjs/core/ShadersWGSL/background.fragment',
  // shadowChunk.ts — the shadow-map shaders: GLSL in-chunk, WGSL capability-gated.
  '@babylonjs/core/Shaders/shadowMap.vertex',
  '@babylonjs/core/Shaders/shadowMap.fragment',
  '@babylonjs/core/Shaders/depthBoxBlur.fragment',
  '@babylonjs/core/Shaders/ShadersInclude/shadowMapFragmentSoftTransparentShadow',
  '@babylonjs/core/ShadersWGSL/shadowMap.vertex',
  '@babylonjs/core/ShadersWGSL/shadowMap.fragment',
  '@babylonjs/core/ShadersWGSL/depthBoxBlur.fragment',
  '@babylonjs/core/ShadersWGSL/ShadersInclude/shadowMapFragmentSoftTransparentShadow',
];

export default defineConfig({
  // Relative base: dist/ must work from any directory on any plain static
  // file server — no absolute-path or SPA-fallback assumptions (NFR1).
  base: './',
  // What StraightFour's page allows (src/host/straightFourStart.ts). This build says `either`: it takes a host
  // when one starts it and otherwise starts on its own, as it always has (the first publish). Unset, or anything
  // but `either`, the page requires a host. An environment variable of the same name overrides it.
  define: {
    'import.meta.env.VITE_STRAIGHTFOUR_BUILD': JSON.stringify(process.env.VITE_STRAIGHTFOUR_BUILD ?? 'either'),
  },
  resolve: {
    alias: {
      // NFR2: veml-parse's @xmldom/xmldom is Node-side machinery — in the
      // browser the platform DOMParser does the job at zero bundle cost.
      // The shim reproduces xmldom's throw-on-error contract. Keep in sync
      // with vite.boot.config.ts (both builds must alias identically).
      '@xmldom/xmldom': fileURLToPath(new URL('./src/veml/xmldomShim.ts', import.meta.url)),
    },
  },
  optimizeDeps: {
    include: shaderImportManifest,
    // The physics engine's wasm is found relative to its module; dependency
    // pre-bundling would move the module and lose it.
    exclude: ['@babylonjs/havok'],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  plugins: [
    {
      // The world frame's page (src/frame/frameChunk.ts) and the page kept
      // for a visitor's file (src/import/importFrame.ts): `index.html` as
      // built, with the line of markup by which each says what it is and
      // the stylesheet for the client inside another page
      // (tooling/framed-pages.mjs). Made from the built page and not as
      // entries of their own, so all three pages load the very same files
      // and `index.html`'s first paint is untouched.
      name: 'world-frame-page',
      enforce: 'post',
      generateBundle(_options, bundle) {
        const page = bundle['index.html'];
        if (!page || page.type !== 'asset') this.error('index.html was not built: no page to make frame.html from');
        const html = String(page.source);
        const framedCss = readFileSync(fileURLToPath(new URL('./src/frame/framedPage.css', import.meta.url)), 'utf8');
        this.emitFile({ type: 'asset', fileName: 'frame.html', source: framedPage(html, 'webverse-frame', framedCss) });
        this.emitFile({ type: 'asset', fileName: 'import.html', source: framedPage(html, 'webverse-import-frame', framedCss) });
        // The client's own page, and only it, takes the deployment's world origins and home world
        // (tooling/single-page.mjs): the framed pages above were made from it before, and open by their own rule.
        // A setting that is not what it should be fails the build here.
        try {
          page.source = withSinglePageSettings(html, process.env);
          for (const warning of singlePageSettings(process.env).warnings) this.warn(warning);
        } catch (err) {
          this.error(err instanceof Error ? err.message : String(err));
        }
        // The converter for .dae, .obj and .fbx is compiled code that the
        // build ships as an asset of its own (import/importMode.ts names it
        // by address). The licences it ships under go out beside the pages.
        const assimp = dirname(ingestRequire.resolve('assimpjs'));
        this.emitFile({
          type: 'asset',
          fileName: 'assimpjs.LICENSE.txt',
          source: `${readFileSync(join(assimp, 'license.assimpjs.txt'), 'utf8')}\n\n${readFileSync(join(assimp, 'license.assimp.txt'), 'utf8')}`,
        });
      },
    },
  ],
  // The self-boot loader (`src/boot/selfBoot.ts` → `webverse-boot.js`)
  // is built in a SEPARATE pass (`vite.boot.config.ts`, run after this one by
  // `npm run build`), NOT as a second entry HERE. A second entry sharing the
  // runtime with `index.html` would reshape the app's chunk graph (Rollup
  // hoists the shared app code into a chunk index.html modulepreloads),
  // inflating the honest main-bundle first-paint number by ~10 KB gzip of
  // chunk-fragmentation overhead. Keeping the app a single HTML entry preserves
  // its byte-identical first-paint (NFR2); the boot bundle carries its own copy
  // of the runtime (a self-boot page never loads the app, so there is nothing
  // to share) into `dist/boot-assets/`.
});
