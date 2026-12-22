// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier scope guard: the WebXR subsystem
// is CODE-SPLIT. The main-bundle FACE (xrTypes/xrSupport/enterVrButton/
// immersiveSession) must import NOTHING from @babylonjs (else the WebXR stack
// lands in first paint); xrChunk.ts is the ONLY @babylonjs/core/XR import site
// and must NOT pull materials/shaders/loaders (the shader manifest stays
// unchanged); and no module may STATICALLY import xrChunk (that would
// defeat the split — only the dynamic import() in xrTypes may name it). Scans
// the REAL source (the import-graph-scan pattern).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectRoot } from '../helpers/fixtures';

const xrDir = join(projectRoot, 'src', 'xr');
// vrEntry.ts (the Enter VR wiring shared by both boots) is Babylon-free too.
const CORE_FILES = ['xrTypes.ts', 'xrSupport.ts', 'enterVrButton.ts', 'immersiveSession.ts', 'vrEntry.ts'];

const babylonImport =
  /from\s+['"]@babylonjs|import\s*\(\s*['"]@babylonjs|require\s*\(\s*['"]@babylonjs|import\s+['"]@babylonjs/;

describe('src/xr import hygiene (code-split WebXR — NFR8)', () => {
  it('contains exactly the Story 5.1 + 5.2 + 5.3 xr modules', () => {
    const files = readdirSync(xrDir)
      .filter((f) => f.endsWith('.ts'))
      .sort();
    expect(files).toEqual(
      // vrLocomotion.ts; vrPointer.ts (Babylon-free pointer logic, rides the
      // chunk) + vrPointerAffordance.ts (the in-world visuals — Materials via
      // the sanctioned shaderImports re-export).
      [
        'enterVrButton.ts',
        'immersiveSession.ts',
        'vrControllerLoader.ts', // reads a controller's model into the scene; fetches the model reader when asked
        'vrControllerModels.ts', // which model a hand gets, and where it is held; Babylon-free
        'vrControllerParts.ts', // what a gamepad says of each moving part of a controller; Babylon-free
        'vrControllerPreview.ts', // the models on a flat page, to be looked at without a headset
        'vrEntry.ts', // #426 — the Enter VR wiring, shared by main.ts and self-boot
        'vrLocomotion.ts',
        'vrPanelController.ts', // the bar in a headset: opening, pointing, pressing, docking; Babylon-free
        'vrPanelLayout.ts', // its buttons, where it stands and where a ray meets it; numbers only
        'vrPanelPreview.ts', // the same pictures laid flat on a page, to be looked at without a headset
        'vrPanelSurface.ts', // its picture, on one plane (Materials via shaderImports)
        'vrPointer.ts',
        'vrPointerAffordance.ts',
        'vrReload.ts', // entering VR from a WebGPU page: loads it again in WebGL2; lazy, Babylon-free
        'vrRigFollow.ts', // the rig goes where the feet go, whatever moved them; Babylon-free
        'xrChunk.ts',
        'xrPose.ts', // a pose from the headset's coordinates to the scene's; Babylon-free, rides the chunk
        'xrSupport.ts',
        'xrTypes.ts',
      ].sort(),
    );
  });

  it('vrLocomotion.ts (Babylon-free VR math) imports nothing from @babylonjs', () => {
    const source = readFileSync(join(xrDir, 'vrLocomotion.ts'), 'utf8');
    expect(source).not.toMatch(babylonImport);
  });

  it('vrPointer.ts (Babylon-free VR pointer logic) imports nothing from @babylonjs', () => {
    // The pointer LOGIC takes every Babylon-touching collaborator (Ray factory,
    // pickPortal, pickGroundPoint, navigate, teleport, affordance) INJECTED, so
    // it is Babylon-free + unit-testable AND rides the code-split chunk.
    const source = readFileSync(join(xrDir, 'vrPointer.ts'), 'utf8');
    expect(source).not.toMatch(babylonImport);
  });

  it('vrPointerAffordance.ts imports Babylon Materials ONLY via ../engine/shaderImports', () => {
    // The in-world affordance needs StandardMaterial/DynamicTexture. It imports
    // them from the manifest's SINGLE legal Materials site (shaderImports) — NOT
    // a raw @babylonjs/core/Materials specifier — so the shader manifest stays
    // byte-unchanged. Mesh builders + math are allowed (geometry/math, no shader).
    const source = readFileSync(join(xrDir, 'vrPointerAffordance.ts'), 'utf8');
    expect(source).not.toMatch(/@babylonjs\/core\/Materials|@babylonjs\/core\/Shaders|ShadersWGSL|@babylonjs\/materials/);
    expect(source).toMatch(/from\s+['"]\.\.\/engine\/shaderImports['"]/);
    const babylonSpecs = [...source.matchAll(/from\s+['"](@babylonjs\/[^'"]+)['"]/g)]
      .map((m) => m[1])
      .filter((s): s is string => typeof s === 'string');
    for (const spec of babylonSpecs) {
      expect(
        spec.startsWith('@babylonjs/core/Meshes/') || spec.startsWith('@babylonjs/core/Maths/') || spec === '@babylonjs/core/scene',
        `vrPointerAffordance imports ${spec} — only Meshes/*, Maths/*, scene (+ shaderImports) are allowed`,
      ).toBe(true);
    }
  });

  it.each(CORE_FILES)('%s (main-bundle face) imports nothing from @babylonjs', (file) => {
    const source = readFileSync(join(xrDir, file), 'utf8');
    expect(source).not.toMatch(babylonImport);
  });

  it('xrChunk.ts imports @babylonjs/core/XR + scene + Maths + Culling/ray + Meshes ONLY — no materials/shaders/loaders', () => {
    const source = readFileSync(join(xrDir, 'xrChunk.ts'), 'utf8');
    const babylonSpecs = [...source.matchAll(/from\s+['"](@babylonjs\/[^'"]+)['"]/g)]
      .map((m) => m[1])
      .filter((s): s is string => typeof s === 'string');
    expect(babylonSpecs.length).toBeGreaterThan(0);
    for (const spec of babylonSpecs) {
      expect(
        // Maths/math.vector (Quaternion/Vector3 for the rig
        // turn/translate). Culling/ray.core (the class-only,
        // budget-safe Ray for the controller pointer — the SAME module
        // portalPicker/groundProbe use, shader-free) + a type-only Meshes/
        // abstractMesh (the AbstractMesh type for the ground-mesh cast).
        spec.startsWith('@babylonjs/core/XR/') ||
          spec === '@babylonjs/core/scene' ||
          spec.startsWith('@babylonjs/core/Maths/') ||
          spec === '@babylonjs/core/Culling/ray.core' ||
          spec.startsWith('@babylonjs/core/Meshes/'),
        `xrChunk imports ${spec} — only @babylonjs/core/XR/* + scene + Maths/* + Culling/ray.core + Meshes/* are allowed`,
      ).toBe(true);
    }
    // The shader-import manifest invariant: no material/shader/loader specifier.
    expect(source).not.toMatch(/@babylonjs\/core\/Materials|@babylonjs\/core\/Shaders|ShadersWGSL|@babylonjs\/loaders/);
  });

  it('no src module STATICALLY imports xrChunk (dynamic import() in xrTypes only)', () => {
    const srcRoot = join(projectRoot, 'src');
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) {
          const source = readFileSync(full, 'utf8');
          // A STATIC import naming xrChunk is illegal; the dynamic import() is fine.
          if (/(?:^|\n)\s*import\s[^\n]*['"][^'"]*xrChunk['"]/.test(source)) {
            offenders.push(full);
          }
        }
      }
    };
    walk(srcRoot);
    expect(offenders).toEqual([]);
  });

  it('the headset’s code asks the engine for nothing that needs a part of it a world may not have loaded', () => {
    // Babylon keeps a camera's forward ray, and picking through the scene, in a module that is loaded only for
    // its side effect. A world with models happens to load it; a world of plain shapes does not, and there the
    // call throws on every frame and the picture stops. The headset's code works a direction out from the
    // camera's own matrix, and picks with rays it makes itself (ray.core).
    for (const file of readdirSync(xrDir).filter((f) => f.endsWith('.ts'))) {
      const source = readFileSync(join(xrDir, file), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join('\n');
      expect(source, file).not.toMatch(/\.getForwardRay\(|\.createPickingRay\(|\.pickWithRay\(|scene\.pick\(|\.multiPick\(/);
      expect(source, file).not.toMatch(/from '@babylonjs\/core\/Culling\/ray'/);
    }
  });
});
