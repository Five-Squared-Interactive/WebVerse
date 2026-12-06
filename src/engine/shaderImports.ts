// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Shader-import manifest — THE build invariant.
 *
 * Tree-shaken `@babylonjs/core` does NOT bundle GLSL/WGSL shaders. A material
 * imported without its shader side-effect imports fetches its shader at
 * runtime and fails (blank screen / `VERTEX SHADER ERROR: '<' : syntax error`
 * / `.vite/deps/*.fragment-*.js` 404).
 *
 * RULES (enforced by `tooling/check-shader-imports.mjs`, run as `npm run lint`):
 *  1. This is the ONLY module in the codebase allowed to import Babylon
 *     materials (`@babylonjs/core/Materials/...`, `@babylonjs/materials/...`)
 *     or shaders (`.../Shaders/...`, `.../ShadersWGSL/...`) — statically OR
 *     dynamically. Scene code imports material classes FROM this module.
 *  2. Every shader specifier below (static side-effect imports AND the
 *     capability-gated dynamic imports) MUST be mirrored in
 *     `optimizeDeps.include` in `vite.config.ts` (Vite's dep scanner cannot
 *     see Babylon's computed dynamic shader specifiers; without the mirror,
 *     dev-server shader chunks 404 mid-session).
 *  3. e2e CANNOT red-green a missing entry here (headless passes by luck via
 *     warm caches). The import + the mirror IS the guard — never fake a test
 *     for it.
 */

// StandardMaterial — GLSL (WebGL2 path, always loaded: WebGL2 is the floor).
import '@babylonjs/core/Shaders/default.vertex';
import '@babylonjs/core/Shaders/default.fragment';

// Engine extensions. Babylon installs engine methods as side-effect modules,
// and since 9.22 a texture class is a pure module that imports none of them:
// `DynamicTexture` compiles, and on a real engine `createDynamicTexture` is
// undefined, so a name label, a text entity or the VR messages board draws
// nothing. The null engine the unit suite runs on carries its own copies,
// which is why only a browser showed it. The WebGL extension is static (the
// floor engine, a few hundred bytes); the WebGPU one rides with the WebGPU
// shaders in `loadWebGPUShaders` below, because its static import closure
// pulls a WebGPU chunk into every visitor's first paint (measured: 56 KB
// gzip over the boot budget). `tests/unit/engineExtensions.test.ts` asks
// the real prototypes, after the same load the boot performs.
import '@babylonjs/core/Engines/Extensions/engine.dynamicTexture';

/**
 * StandardMaterial — WGSL (WebGPU path). Capability-gated: Babylon 9 core
 * WGSL shaders are only needed when the WebGPU engine is selected, and they
 * are heavy — loading them statically would put ~90 KB gzip of
 * WebGPU-only code in the main bundle for every WebGL2 user.
 * `bootstrap.ts` awaits this before creating a WebGPUEngine.
 */
export async function loadWebGPUShaders(): Promise<void> {
  await Promise.all([
    import('@babylonjs/core/ShadersWGSL/default.vertex'),
    import('@babylonjs/core/ShadersWGSL/default.fragment'),
    // The WebGPU engine's dynamic-texture method (see the engine extensions above).
    import('@babylonjs/core/Engines/WebGPU/Extensions/engine.dynamicTexture'),
  ]);
}

// The material classes the app may use, re-exported so application code has
// exactly one legal import site for materials.
export { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';

// Texture classes for the world-space UI tier (main-bundle): a
// `DynamicTexture` renders `text` via canvas-2D drawText and a `Texture` loads
// an `image` entity from its resolved URL, both onto StandardMaterial planes.
// They live under `@babylonjs/core/Materials/Textures/**`, which matches the
// forbidden-material regex in check-shader-imports.mjs — so, like the material
// classes, they are legal ONLY when re-exported from this manifest module.
// Textures carry NO shader side-effect import (StandardMaterial's default
// shaders above already cover the plane material), so the vite optimizeDeps
// mirror is unchanged.
export { Texture } from '@babylonjs/core/Materials/Textures/texture';
// A texture's base and a material of parts: classes, no shader of their own (a planet tile's shared pictures, and its parts).
export { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
export { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial';
export { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';

// The neutral IBL environment texture (background/color case). A
// small `RawCubeTexture` of neutral faces is set as `scene.environmentTexture`
// so PBR materials get uniform ambient IBL and are never black. It lives under
// `@babylonjs/core/Materials/Textures/**` (the forbidden-material regex) — so,
// like Texture/DynamicTexture, it is legal ONLY re-exported from this manifest
// module. It carries NO shader side-effect (the neutral cube feeds the already-
// bundled PBR/Standard shaders), so the vite optimizeDeps mirror is unchanged.
export { RawCubeTexture } from '@babylonjs/core/Materials/Textures/rawCubeTexture';
