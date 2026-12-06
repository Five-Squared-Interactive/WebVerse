// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MANIFEST_MODULES,
  collectImportSpecifiers,
  collectManifestShaderImports,
  collectStaticRuntimeSpecifiers,
  diffManifestAndMirror,
  filterMirrorRequired,
  findBarrelSpecifiers,
  findForbiddenSpecifiers,
  findStaticChunkImports,
  mirrorIsWired,
  parseOptimizeDepsInclude,
} from '../../tooling/check-shader-imports.mjs';

const projectRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

describe('shader-import manifest invariant (NFR6)', () => {
  it('flags Babylon material/shader/loader imports outside the manifest', () => {
    const source = `
      import { Scene } from '@babylonjs/core/scene';
      import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
      import '@babylonjs/core/Shaders/default.vertex';
      import '@babylonjs/materials/sky/skyMaterial';
      import '@babylonjs/loaders/glTF/2.0';
    `;
    expect(findForbiddenSpecifiers(source)).toEqual([
      '@babylonjs/core/Materials/standardMaterial',
      '@babylonjs/core/Shaders/default.vertex',
      '@babylonjs/materials/sky/skyMaterial',
      '@babylonjs/loaders/glTF/2.0',
    ]);
  });

  it('registers both manifest modules (primary main-bundle + glTF chunk)', () => {
    const relPaths = MANIFEST_MODULES.map((m) => m.relPath);
    expect(relPaths).toContain('src/engine/shaderImports.ts');
    expect(relPaths).toContain('src/engine/gltfChunk.ts');
    const chunk = MANIFEST_MODULES.find((m) => m.relPath === 'src/engine/gltfChunk.ts');
    expect(chunk!.chunk).toBe(true);
    const primary = MANIFEST_MODULES.find((m) => m.relPath === 'src/engine/shaderImports.ts');
    expect(primary!.chunk).toBe(false);
    // The shadow chunk: shadow-map shaders ride only with a world whose light casts shadows.
    const shadows = MANIFEST_MODULES.find((m) => m.relPath === 'src/scene/shadowChunk.ts');
    expect(shadows!.chunk).toBe(true);
  });

  it('catches the @babylonjs/loaders barrel (drags OBJ/STL/splat)', () => {
    const source = `
      import { GLTFFileLoader } from '@babylonjs/loaders';
      import '@babylonjs/loaders/index';
    `;
    expect(findBarrelSpecifiers(source)).toEqual([
      '@babylonjs/loaders',
      '@babylonjs/loaders/index',
    ]);
  });

  it('detects a STATIC import of a chunk manifest module (rule 3)', () => {
    const staticImport = `import { loadGlbContainer } from '../engine/gltfChunk';`;
    const dynamicImport = `const m = await import('../engine/gltfChunk');`;
    const typeOnly = `import type { GltfChunkModule } from '../engine/gltfChunk';`;
    expect(findStaticChunkImports(staticImport, ['gltfChunk'])).toEqual(['../engine/gltfChunk']);
    // dynamic import() is legal — chunk manifests load ONLY that way.
    expect(findStaticChunkImports(dynamicImport, ['gltfChunk'])).toEqual([]);
    // type-only imports are erased at compile time — legal.
    expect(findStaticChunkImports(typeOnly, ['gltfChunk'])).toEqual([]);
  });

  it('collectStaticRuntimeSpecifiers skips type-only imports/re-exports', () => {
    const source = `
      import { A } from './a';
      import type { B } from './b';
      export type { C } from './c';
      export { D } from './d';
    `;
    expect(collectStaticRuntimeSpecifiers(source)).toEqual(['./a', './d']);
  });

  it('filterMirrorRequired keeps shaders + loaders, drops class-only material imports', () => {
    const entries = [
      '@babylonjs/core/Shaders/pbr.vertex',
      '@babylonjs/loaders/glTF/2.0',
      '@babylonjs/core/Materials/standardMaterial',
    ];
    expect(filterMirrorRequired(entries)).toEqual([
      '@babylonjs/core/Shaders/pbr.vertex',
      '@babylonjs/loaders/glTF/2.0',
    ]);
  });

  it('allows non-material Babylon imports anywhere', () => {
    const source = `
      import { Engine } from '@babylonjs/core/Engines/engine';
      import { Vector3 } from '@babylonjs/core/Maths/math.vector';
      import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
    `;
    expect(findForbiddenSpecifiers(source)).toEqual([]);
  });

  it('collects manifest shader imports: side-effect AND capability-gated dynamic', () => {
    const source = `
      import '@babylonjs/core/Shaders/default.vertex';
      import { A } from './a';
      export { B } from './b';
      export async function loadWebGPUShaders() {
        await import('@babylonjs/core/ShadersWGSL/default.vertex');
      }
    `;
    expect(collectManifestShaderImports(source)).toEqual([
      '@babylonjs/core/Shaders/default.vertex',
      '@babylonjs/core/ShadersWGSL/default.vertex',
    ]);
    expect(collectImportSpecifiers(source)).toEqual([
      '@babylonjs/core/Shaders/default.vertex',
      './a',
      './b',
      '@babylonjs/core/ShadersWGSL/default.vertex',
    ]);
  });

  it('catches forbidden DYNAMIC material/shader imports outside the manifest', () => {
    const source = `
      export async function sneaky() {
        await import('@babylonjs/core/ShadersWGSL/default.fragment');
        await import('@babylonjs/core/Engines/webgpuEngine'); // engines are fine
      }
    `;
    expect(findForbiddenSpecifiers(source)).toEqual([
      '@babylonjs/core/ShadersWGSL/default.fragment',
    ]);
  });

  it('catches the @babylonjs/core BARREL import (auto-import default) everywhere', () => {
    const source = `
      import { StandardMaterial } from '@babylonjs/core';
      import { Engine } from '@babylonjs/core/index';
      import { Scene } from '@babylonjs/core/Legacy/legacy';
      import { Vector3 } from '@babylonjs/core/Maths/math.vector';
    `;
    expect(findForbiddenSpecifiers(source)).toEqual([
      '@babylonjs/core',
      '@babylonjs/core/index',
      '@babylonjs/core/Legacy/legacy',
    ]);
  });

  it('catches template-literal dynamic imports, including interpolated Babylon paths', () => {
    const literal = 'import(`@babylonjs/core/Shaders/default.vertex`)';
    const interpolated = 'import(`@babylonjs/core/Materials/${name}`)';
    expect(findForbiddenSpecifiers(literal)).toEqual(['@babylonjs/core/Shaders/default.vertex']);
    expect(findForbiddenSpecifiers(interpolated)).toEqual([
      '@babylonjs/core/Materials/${name}',
    ]);
  });

  it('detects whether the mirror const is actually wired as optimizeDeps.include', () => {
    expect(
      mirrorIsWired('export default defineConfig({ optimizeDeps: { include: shaderImportManifest } })'),
    ).toBe(true);
    expect(
      mirrorIsWired('const shaderImportManifest = ["a"]; export default defineConfig({ optimizeDeps: { include: [] } })'),
    ).toBe(false);
    expect(mirrorIsWired('export default defineConfig({})')).toBe(false);
  });

  it('diffs manifest against the vite mirror in both directions', () => {
    expect(diffManifestAndMirror(['a', 'b'], ['a'])).toEqual([
      'missing from vite optimizeDeps.include: b',
    ]);
    expect(diffManifestAndMirror(['a'], ['a', 'c'])).toEqual([
      'in vite optimizeDeps.include but not in the manifest: c',
    ]);
    expect(diffManifestAndMirror(['a', 'b'], ['b', 'a'])).toEqual([]);
  });

  it('REAL invariant: the UNION of all manifest modules matches vite optimizeDeps.include exactly', () => {
    const manifest = [];
    for (const mod of MANIFEST_MODULES) {
      const src = readFileSync(join(projectRoot, ...mod.relPath.split('/')), 'utf8');
      manifest.push(...filterMirrorRequired(collectManifestShaderImports(src)));
    }
    const viteSource = readFileSync(join(projectRoot, 'vite.config.ts'), 'utf8');
    const mirror = parseOptimizeDepsInclude(viteSource);
    expect(manifest.length).toBeGreaterThan(0);
    expect(diffManifestAndMirror(manifest, mirror)).toEqual([]);
    expect(mirrorIsWired(viteSource)).toBe(true);
  });

  it('REAL invariant: gltfChunk.ts is never statically imported anywhere in src/', () => {
    // Rule 3 guard, exercised against the live tree — the whole point is that
    // the chunk never leaks into the main bundle via a static import.
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.ts$/.test(name)) out.push(p);
      }
      return out;
    };
    const srcFiles = walk(join(projectRoot, 'src'));
    for (const f of srcFiles) {
      if (f.endsWith(join('engine', 'gltfChunk.ts'))) continue;
      const bad = findStaticChunkImports(readFileSync(f, 'utf8'), ['gltfChunk']);
      expect(bad, `static gltfChunk import in ${f}`).toEqual([]);
    }
  });
});
