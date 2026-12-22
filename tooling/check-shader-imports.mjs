// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Shader-import manifest invariant checker — `npm run lint`.
 *
 * Enforces:
 *  1. No module other than the REGISTERED MANIFEST MODULES (below) imports
 *     Babylon materials, shaders, or loaders (`@babylonjs/core/Materials/...`,
 *     `@babylonjs/materials/...`, `@babylonjs/loaders/...`,
 *     `.../Shaders/...`, `.../ShadersWGSL/...`). The `@babylonjs/core` BARREL
 *     (and `/index`, `/Legacy`) is forbidden everywhere — including inside
 *     the manifests — and so is the `@babylonjs/loaders` barrel (it drags
 *     OBJ/STL/splat loaders): it grants material classes without their
 *     shader side-effects (the exact silent-failure class this guard exists
 *     for) and defeats tree-shaking.
 *  2. Every shader/loader side-effect import across ALL manifest modules is
 *     mirrored EXACTLY in the `shaderImportManifest` const in vite.config.ts
 *     (and vice versa), AND that const is actually wired as
 *     `optimizeDeps.include`.
 *  3. A CHUNK manifest module (e.g. src/engine/gltfChunk.ts) may only
 *     ever be imported DYNAMICALLY (`import()`): a static import from
 *     anywhere would silently pull the glTF loader + PBR shader stack into
 *     the importing bundle — for main-bundle modules that blows the budget without
 *     any test going red. Type-only imports (`import type`) are erased and
 *     legal.
 *
 * Scope: src/, tests/, tooling/ and the root config files — anywhere in the
 * codebase. Files that legitimately CONTAIN the forbidden strings
 * (the manifests, the mirror, this checker, and its test fixtures) are
 * explicitly allowlisted below.
 *
 * This is the guard for a bug class e2e cannot red-green (headless passes by
 * luck via warm shader caches). It is a regex checker, not a parser: a specifier assembled at runtime in a
 * variable can evade it. Code review owns that residue.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The registered manifest modules. `chunk: false` = main-bundle manifest
 * (statically imported by scene code); `chunk: true` = code-split manifest
 * (dynamic-import ONLY — rule 3).
 */
export const MANIFEST_MODULES = [
  { relPath: 'src/engine/shaderImports.ts', chunk: false },
  { relPath: 'src/engine/gltfChunk.ts', chunk: true },
  // The audio chunk (real Babylon Sound + WebAudio engine). It has
  // no shader/loader specifiers (contributes nothing to the vite mirror) but
  // is code-split — rule 3 forbids any static import so a silent world never
  // pays for WebAudio at first paint (the budget gate cannot catch this while
  // under-ceiling; the lint is the guard).
  { relPath: 'src/scene/audioChunk.ts', chunk: true },
  // The equirect->LDR-cube environment chunk. RawCubeTexture +
  // HDRFiltering are Materials/Textures specifiers (rule 1) and the module is
  // code-split (rule 3) — a color-only world without an environment map never
  // pays for it at first paint.
  { relPath: 'src/scene/environment/equirectCubeChunk.ts', chunk: true },
  // The panorama PhotoDome chunk. PhotoDome pulls BackgroundMaterial; its GLSL
  // background shaders are side-effect-imported here and mirrored in
  // optimizeDeps, and the WGSL pair is capability-gated. Code-split — a static
  // import would pull BackgroundMaterial into the main bundle for a color-only
  // world.
  { relPath: 'src/scene/environment/photoDomeChunk.ts', chunk: true },
  // The procedural-sky chunk. It imports `ShaderMaterial` (a
  // `@babylonjs/core/Materials/**` class) but with INLINE GLSL — there is no
  // prebuilt Babylon sky shader (`SkyMaterial` is deliberately NOT used), so it
  // contributes NO shader/loader specifier and NOTHING to the vite mirror
  // (exactly like audioChunk). Code-split — a static import would pull
  // ShaderMaterial into the main bundle for a world without a procedural sky
  // (budget).
  { relPath: 'src/scene/environment/skyChunk.ts', chunk: true },
  // The shadow chunk: the shadow-map shaders (GLSL in-chunk, WGSL
  // capability-gated) and the shadow generators. Code-split — a world whose
  // lights cast no shadows never fetches it.
  { relPath: 'src/scene/shadowChunk.ts', chunk: true },
  // The water chunk: the surface's ShaderMaterial with inline GLSL and WGSL
  // (nothing for the vite mirror). Code-split — a world with no water body
  // never fetches it.
  { relPath: 'src/scene/water/waterChunk.ts', chunk: true },
  // The fog profile's volumes: a ShaderMaterial per volume with inline GLSL
  // and WGSL, and the depth map that stops each ray. Code-split — a world
  // that places no volume never fetches it.
  { relPath: 'src/scene/fog/fogVolumeChunk.ts', chunk: true },
  // The fog profile's height and patches: a material plugin on every lit
  // material, with inline GLSL and WGSL. Code-split — a world whose fog is
  // even, or that has none, never fetches it.
  { relPath: 'src/scene/fog/fogHeightChunk.ts', chunk: true },
  // The planet's atmosphere: a ShaderMaterial with inline GLSL and WGSL
  // (nothing for the vite mirror). Code-split — a world that is not a planet
  // never fetches it.
  { relPath: 'src/scene/planet/atmosphereChunk.ts', chunk: true },
  // A planet's clouds: a ShaderMaterial with inline GLSL and WGSL (nothing for
  // the vite mirror). Code-split — a world without clouds never fetches it.
  { relPath: 'src/scene/planet/cloudChunk.ts', chunk: true },
  // A planet's night lights and cloud map: ShaderMaterials with inline GLSL
  // and WGSL, and the pictures' textures (nothing for the vite mirror).
  // Code-split: a planet whose description names no picture never fetches it.
  { relPath: 'src/scene/planet/picturesChunk.ts', chunk: true },
  // The sun's flare and the bloom: the lens flare system, its pictures' textures and the
  // rendering pipeline. Code-split — a world that wants neither never fetches it.
  { relPath: 'src/scene/planet/sunEffectsChunk.ts', chunk: true },
  // The eye: its adapting and the sun's beams, post-processes and small render
  // targets with inline GLSL and WGSL (nothing for the vite mirror).
  // Code-split — a world whose eye neither adapts nor sees beams never fetches it.
  { relPath: 'src/scene/planet/eyeChunk.ts', chunk: true },
  // A planet's water reflections: a material plugin with inline GLSL and WGSL
  // (nothing for the vite mirror). Code-split — water that does not reflect
  // never fetches it.
  { relPath: 'src/scene/planet/waterReflectChunk.ts', chunk: true },
  // A planet's swaying plants and leaves: a material plugin with inline GLSL
  // and WGSL (nothing for the vite mirror). Code-split — a world whose plants
  // stand still never fetches it.
  { relPath: 'src/scene/planet/swayChunk.ts', chunk: true },
  // A planet's blocks in the light their chunks carry (corner shade, light
  // sources' glow): a material plugin with inline GLSL and WGSL (nothing for
  // the vite mirror). Code-split — a tier that draws neither never fetches it.
  { relPath: 'src/scene/planet/blockLightChunk.ts', chunk: true },
  // A script's grid beyond its colour and shade (a ramp, a shade map) and a model's copies: a material plugin with
  // inline GLSL and WGSL, a raw texture, and the engine's thin instances (nothing for the vite mirror). Code-split,
  // fetched the first time a world's script asks for one of them.
  { relPath: 'src/scene/gridLookChunk.ts', chunk: true },
  // A planet's terrain tiles dissolving into the finer or coarser ones that replace them: a material plugin with
  // inline GLSL and WGSL (nothing for the vite mirror). Code-split, fetched as a planet's view starts.
  { relPath: 'src/scene/planet/tileFadeChunk.ts', chunk: true },
  // A planet's terrain shadowed by the horizon data its tiles carry: a material plugin with inline GLSL and WGSL
  // (nothing for the vite mirror). Code-split, fetched only by a planet whose description names horizon data.
  { relPath: 'src/scene/planet/horizonShadowsChunk.ts', chunk: true },
  // A planet's temporal anti-aliasing and upscaling: two post-processes and a
  // material plugin with inline GLSL and WGSL (nothing for the vite mirror).
  // Code-split — a tier or a visitor that does not smooth edges never fetches it.
  { relPath: 'src/scene/planet/temporalChunk.ts', chunk: true },
  // Digging and placing on a planet: a material plugin with inline GLSL and
  // WGSL that cuts a predicted dig out of the blocks (nothing for the vite
  // mirror). Code-split — a planet that offers no editing never fetches it.
  { relPath: 'src/scene/planet/editChunk.ts', chunk: true },
  // A planet's contact shadows, and its motion blur: one post-process each, with
  // inline GLSL and WGSL (nothing for the vite mirror). Code-split — a tier without
  // contact shadows, or a visitor who leaves motion blur off, never fetches them.
  { relPath: 'src/scene/planet/contactShadowsChunk.ts', chunk: true },
  // Ambient occlusion over any world's view: the passes' shader language (a Materials specifier, rule 1), inline
  // GLSL and WGSL, nothing for the vite mirror. Code-split: a world on a tier that does not draw it never fetches it.
  { relPath: 'src/scene/view/ambientOcclusionChunk.ts', chunk: true },
  { relPath: 'src/scene/planet/motionBlurChunk.ts', chunk: true },
  // A planet's colour grade and focus: one post-process with inline GLSL and WGSL and the look-up
  // table's texture (nothing for the vite mirror). Code-split — a world that grades nothing, seen from
  // the ground, never fetches it.
  { relPath: 'src/scene/planet/gradeFocusChunk.ts', chunk: true },
  // The physics chunk: the engine (Havok through Babylon's plugin) and the
  // body factory. No shader specifiers (nothing for the vite mirror);
  // code-split — a world that never asks for a body never fetches it.
  { relPath: 'src/scene/physics/physicsChunk.ts', chunk: true },
  // A world's own cameras: their render targets and the cameras that draw into
  // them or into a rectangle of the view. No shader specifiers (the pictures are
  // drawn with the world's own materials); code-split — a world that makes no
  // camera never fetches it.
  { relPath: 'src/scene/cameras/worldCamerasChunk.ts', chunk: true },
  // The marks profile's lines, points and labels: a ShaderMaterial per mark with
  // inline GLSL and WGSL, and a label's text texture (nothing for the vite
  // mirror). Code-split: a world with no mark never fetches it.
  { relPath: 'src/scene/marks/marksChunk.ts', chunk: true },
];

/** Files allowed to contain forbidden-looking specifiers, with the reason. */
const ALLOWLIST = new Set([
  'src/engine/shaderImports.ts', // THE primary manifest — rule 1 protects it
  'src/engine/gltfChunk.ts', // the glTF chunk manifest
  'src/scene/environment/photoDomeChunk.ts', // the panorama chunk manifest
  'src/scene/environment/skyChunk.ts', // the procedural-sky chunk manifest
  'src/scene/environment/equirectCubeChunk.ts', // the environment-map chunk
  'src/scene/shadowChunk.ts', // the shadow chunk manifest
  'src/scene/water/waterChunk.ts', // the water chunk manifest
  'src/scene/fog/fogVolumeChunk.ts', // the fog volume chunk manifest
  'src/scene/fog/fogHeightChunk.ts', // the height fog chunk manifest
  'src/scene/planet/atmosphereChunk.ts', // the planet atmosphere chunk manifest
  'src/scene/planet/cloudChunk.ts', // the planet cloud chunk manifest
  'src/scene/planet/picturesChunk.ts', // the planet pictures chunk manifest
  'src/scene/planet/sunEffectsChunk.ts', // the sun flare and bloom chunk manifest
  'src/scene/planet/eyeChunk.ts', // the planet eye chunk manifest
  'src/scene/planet/waterReflectChunk.ts', // the planet water reflections chunk manifest
  'src/scene/planet/swayChunk.ts', // the planet sway chunk manifest
  'src/scene/planet/blockLightChunk.ts', // the planet block light chunk manifest
  'src/scene/gridLookChunk.ts', // the grid look chunk manifest
  'src/scene/planet/tileFadeChunk.ts', // the planet terrain tiles' dissolve chunk manifest
  'src/scene/planet/horizonShadowsChunk.ts', // the planet terrain's horizon shadows chunk manifest
  'src/scene/planet/temporalChunk.ts', // the planet temporal anti-aliasing chunk manifest
  'src/scene/planet/editChunk.ts', // the planet editing chunk manifest
  'src/scene/planet/contactShadowsChunk.ts', // the planet contact shadows chunk manifest
  'src/scene/view/ambientOcclusionChunk.ts', // the view's ambient occlusion chunk manifest
  'src/scene/planet/motionBlurChunk.ts', // the planet motion blur chunk manifest
  'src/scene/planet/gradeFocusChunk.ts', // the planet colour grade and focus chunk manifest
  'src/scene/physics/physicsChunk.ts', // the physics chunk manifest: which scene the engine's plugin asks, no shader
  'src/scene/cameras/worldCamerasChunk.ts', // the world cameras chunk manifest
  'src/scene/marks/marksChunk.ts', // the marks chunk manifest
  'vite.config.ts', // the optimizeDeps mirror of the manifests
  'tooling/check-shader-imports.mjs', // this checker's own patterns
  'tests/unit/shaderManifest.test.ts', // fixture strings exercising the checker
]);

const FORBIDDEN_OUTSIDE_MANIFEST =
  /^@babylonjs\/(?:materials(?:\/|$)|loaders(?:\/|$)|core\/(?:Materials|Shaders|ShadersWGSL)(?:\/|$))/;

/** Barrels forbidden EVERYWHERE, manifests included. */
const BARREL_FORBIDDEN =
  /^@babylonjs\/core(?:\/index(?:\.js)?)?$|^@babylonjs\/core\/Legacy(?:\/|$)|^@babylonjs\/loaders(?:\/index(?:\.js)?)?$/;

/**
 * Manifest entries that must be mirrored in optimizeDeps.include: shaders
 * (computed dynamic specifiers Vite's scanner cannot see) and the loader
 * modules the chunk side-effect-imports.
 */
const MIRROR_REQUIRED =
  /^@babylonjs\/(?:materials\/|loaders\/|core\/(?:Shaders|ShadersWGSL)\/)/;

/** All import specifiers in a TS/JS source: static, re-export, and dynamic. */
export function collectImportSpecifiers(source) {
  const specs = [];
  const staticRe = /(?:^|\n)\s*(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = staticRe.exec(source)) !== null) {
    specs.push(m[1]);
  }
  const dynamicRe = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynamicRe.exec(source)) !== null) {
    specs.push(m[1]);
  }
  // Template-literal dynamic imports: import(`...`). A fully-literal template
  // is a specifier like any other; one with ${...} interpolation is pushed
  // raw so a computed Babylon path still trips the forbidden-prefix check.
  const templateRe = /import\s*\(\s*`([^`]*)`\s*\)/g;
  while ((m = templateRe.exec(source)) !== null) {
    specs.push(m[1]);
  }
  return specs;
}

/**
 * STATIC (non-dynamic) runtime import specifiers only — rule 3's input.
 * Skips type-only imports/re-exports (`import type` / `export type`): they
 * are erased at compile time and cannot pull a chunk into a bundle.
 */
export function collectStaticRuntimeSpecifiers(source) {
  const specs = [];
  const staticRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:([^'";]*?)\sfrom\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = staticRe.exec(source)) !== null) {
    const clause = m[1];
    if (clause !== undefined && /^\s*type\s/.test(clause)) continue; // type-only
    specs.push(m[2]);
  }
  return specs;
}

/**
 * Shader/loader imports declared by a manifest: static side-effect imports
 * (`import 'x';`, the always-loaded path) plus capability-gated dynamic
 * imports (`import('x')`, the WebGPU WGSL path).
 */
export function collectManifestShaderImports(source) {
  const specs = [];
  const sideEffectRe = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = sideEffectRe.exec(source)) !== null) {
    specs.push(m[1]);
  }
  const dynamicRe = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynamicRe.exec(source)) !== null) {
    specs.push(m[1]);
  }
  return specs;
}

/** Filter manifest entries down to those the vite mirror must carry. */
export function filterMirrorRequired(entries) {
  return entries.filter((s) => MIRROR_REQUIRED.test(s));
}

/** Specifiers that violate the manifest rule for a non-manifest module. */
export function findForbiddenSpecifiers(source) {
  return collectImportSpecifiers(source).filter(
    (s) => FORBIDDEN_OUTSIDE_MANIFEST.test(s) || BARREL_FORBIDDEN.test(s),
  );
}

/** Barrel specifiers — forbidden even inside manifest modules. */
export function findBarrelSpecifiers(source) {
  return collectImportSpecifiers(source).filter((s) => BARREL_FORBIDDEN.test(s));
}

/**
 * Static runtime specifiers referencing a chunk manifest module (rule 3).
 * `chunkModuleNames` are module basenames without extension, e.g.
 * ['gltfChunk'].
 */
export function findStaticChunkImports(source, chunkModuleNames) {
  const patterns = chunkModuleNames.map(
    (name) => new RegExp(`(?:^|/)${name}(?:\\.ts|\\.js)?$`),
  );
  return collectStaticRuntimeSpecifiers(source).filter((s) =>
    patterns.some((re) => re.test(s)),
  );
}

/** Parse the optimizeDeps.include string entries out of vite.config.ts. */
export function parseOptimizeDepsInclude(viteConfigSource) {
  // The manifest mirror is declared as a single const array in vite.config.ts.
  const arrayMatch = viteConfigSource.match(
    /const\s+shaderImportManifest\s*=\s*\[([\s\S]*?)\]/,
  );
  if (!arrayMatch) return [];
  const entries = [];
  const re = /['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(arrayMatch[1])) !== null) {
    entries.push(m[1]);
  }
  return entries;
}

/**
 * The mirror const must actually be WIRED as `optimizeDeps.include` — a
 * matching list that Vite never reads guards nothing.
 */
export function mirrorIsWired(viteConfigSource) {
  return /optimizeDeps\s*:\s*\{[^}]*include\s*:\s*shaderImportManifest/s.test(viteConfigSource);
}

/** Compare manifest shader entries with the vite mirror. Returns problems. */
export function diffManifestAndMirror(manifestEntries, mirrorEntries) {
  const problems = [];
  const mirror = new Set(mirrorEntries);
  const manifest = new Set(manifestEntries);
  for (const e of manifestEntries) {
    if (!mirror.has(e)) problems.push(`missing from vite optimizeDeps.include: ${e}`);
  }
  for (const e of mirrorEntries) {
    if (!manifest.has(e)) problems.push(`in vite optimizeDeps.include but not in the manifest: ${e}`);
  }
  return problems;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'dist' || name === 'test-results') continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(?:ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

function main() {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = [];

  const chunkModuleNames = MANIFEST_MODULES.filter((mod) => mod.chunk).map((mod) =>
    mod.relPath
      .split('/')
      .pop()
      .replace(/\.(?:ts|js)$/, ''),
  );
  const manifestRelPaths = new Set(MANIFEST_MODULES.map((mod) => mod.relPath));

  // Collect the scannable file set.
  const scanRoots = ['src', 'tests', 'tooling']
    .map((d) => join(projectRoot, d))
    .filter((d) => existsDir(d));
  const files = scanRoots.flatMap((d) => walk(d));
  for (const cfg of ['vite.config.ts', 'vitest.config.ts', 'playwright.config.ts']) {
    const p = join(projectRoot, cfg);
    try {
      statSync(p);
      files.push(p);
    } catch {
      /* config not present — nothing to scan */
    }
  }

  for (const file of files) {
    const rel = relative(projectRoot, file).split(sep).join('/');
    const source = readFileSync(file, 'utf8');

    // Rule 3: chunk manifests are dynamic-import-only, checked in EVERY file
    // (including the other manifests) except the chunk module itself and the
    // checker/test fixtures.
    if (!manifestRelPaths.has(rel) && rel !== 'tooling/check-shader-imports.mjs' && rel !== 'tests/unit/shaderManifest.test.ts') {
      for (const spec of findStaticChunkImports(source, chunkModuleNames)) {
        errors.push(
          `${rel}: static import '${spec}' of a chunk manifest module — ` +
            `chunk manifests load via dynamic import() ONLY (a static import silently ` +
            `pulls the glTF loader + PBR shaders into the bundle; NFR2/NFR6)`,
        );
      }
    }

    if (ALLOWLIST.has(rel)) {
      // Manifest modules still may not use barrels (rule 1's barrel clause
      // applies EVERYWHERE — scoped deep imports only).
      if (manifestRelPaths.has(rel)) {
        for (const spec of findBarrelSpecifiers(source)) {
          errors.push(
            `${rel}: barrel import '${spec}' inside a manifest module — ` +
              `use scoped deep imports (the barrel defeats tree-shaking and drags unused loaders; NFR2)`,
          );
        }
      }
      continue;
    }

    // Rule 1: no forbidden Babylon material/shader/loader/barrel imports
    // anywhere else.
    for (const spec of findForbiddenSpecifiers(source)) {
      errors.push(
        `${rel}: illegal import '${spec}' — ` +
          `Babylon materials/shaders/loaders may only be imported in a registered manifest module ` +
          `(${[...manifestRelPaths].join(', ')}), and the @babylonjs/core and @babylonjs/loaders ` +
          `barrels are banned outright (NFR6/NFR2)`,
      );
    }
  }

  // Rule 2: the UNION of manifest shader/loader entries mirrored exactly in
  // optimizeDeps.include, and the mirror actually wired into Vite.
  const manifestEntries = [];
  for (const mod of MANIFEST_MODULES) {
    const source = readFileSync(join(projectRoot, ...mod.relPath.split('/')), 'utf8');
    manifestEntries.push(...filterMirrorRequired(collectManifestShaderImports(source)));
  }
  const viteConfigSource = readFileSync(join(projectRoot, 'vite.config.ts'), 'utf8');
  const mirrorEntries = parseOptimizeDepsInclude(viteConfigSource);
  if (manifestEntries.length === 0) {
    errors.push('manifest modules declare no shader side-effect imports — suspicious.');
  }
  errors.push(...diffManifestAndMirror(manifestEntries, mirrorEntries));
  if (!mirrorIsWired(viteConfigSource)) {
    errors.push(
      'vite.config.ts: shaderImportManifest is not wired as optimizeDeps.include — the mirror guards nothing.',
    );
  }

  if (errors.length > 0) {
    console.error('[shader-imports] FAIL:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `[shader-imports] OK — ${manifestEntries.length} shader/loader imports across ` +
      `${MANIFEST_MODULES.length} manifest modules, mirrored AND wired in optimizeDeps.include; ` +
      `no illegal material/shader/loader/barrel imports and no static chunk-manifest imports ` +
      `in ${files.length} scanned files.`,
  );
}

function existsDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
