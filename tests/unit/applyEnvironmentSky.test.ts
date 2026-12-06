// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// applyEnvironment lite-procedural-sky branch + deferred sun binding,
// unit tier under NullEngine with a FAKE skyChunkLoader (real
// ShaderMaterial/GLSL cannot compile headless — the e2e drives it in a browser).
// Asserts: sky background → the chunk ran, info.kind, neutral IBL, dome
// non-pickable, default sun direction before bind; the DEFERRED bind resolves
// sun-entity-tag → the named scene light's WORLD-space direction (sunBound,
// parent-aware); the missing / non-light / absent tag cases FALL BACK to a
// default sun direction + warn and never throw; a non-sky world NEVER loads the
// sky chunk (both directions).
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { ProceduralSkyModule, ProceduralSkyHandle } from '../../src/scene/environment/skyChunk';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground, VemlLiteProceduralSky } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function fakeNeutralFactory(scene: Scene): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  scene.environmentTexture = texture;
  return {
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
const NEUTRAL = { neutralEnvironmentFactory: fakeNeutralFactory };

/** A fake sky chunk recording invocation + the last sun direction it received. */
function fakeSkyChunk(): {
  loader: () => Promise<ProceduralSkyModule>;
  calls: () => number;
  pickableCalls: () => number;
  lastSunDir: () => Vector3 | null;
  disposed: () => boolean;
} {
  let calls = 0;
  let pickableCalls = 0;
  let lastSunDir: Vector3 | null = null;
  let disposed = false;
  const loader = async (): Promise<ProceduralSkyModule> => ({
    createProceduralSky(_config, _scene): ProceduralSkyHandle {
      calls++;
      return {
        setPickableFalse() {
          pickableCalls++;
        },
        setSunDirection(dir) {
          lastSunDir = dir.clone();
        },
        isReady() {
          return true;
        },
        dispose() {
          disposed = true;
        },
      };
    },
  });
  return {
    loader,
    calls: () => calls,
    pickableCalls: () => pickableCalls,
    lastSunDir: () => lastSunDir,
    disposed: () => disposed,
  };
}

/** A fake registry: only findByTag matters for the bind. */
function fakeRegistry(tagToType: Record<string, string>): EntityRegistry {
  return {
    findByTag(tag: string) {
      const type = Object.prototype.hasOwnProperty.call(tagToType, tag) ? tagToType[tag] : undefined;
      return type === undefined ? undefined : ({ tag, type } as never);
    },
  } as unknown as EntityRegistry;
}

const SKY_BG = (overrides: VemlLiteProceduralSky = {}): VemlBackground => ({
  kind: 'lite-procedural-sky',
  sky: overrides,
});

describe('applyEnvironment — lite-procedural-sky branch (AC1)', () => {
  it('loads the code-split sky chunk, sets info + neutral IBL, marks the dome non-pickable', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const env = await applyEnvironment(SKY_BG({ sunEntityTag: 'sun' }), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });

    expect(chunk.calls()).toBe(1);
    expect(chunk.pickableCalls()).toBe(1);
    expect(env.info.kind).toBe('lite-procedural-sky');
    expect(w.scene.environmentTexture).not.toBeNull(); // neutral IBL
    expect(env.info.sky?.sunEntityTag).toBe('sun');
    expect(env.info.sky?.sunBound).toBe(false); // not bound until after entities
    // Default sun direction present before any bind (defaults-only render path).
    expect(env.info.sky?.sunDirection).toBeDefined();

    env.dispose();
    expect(chunk.disposed()).toBe(true);
    expect(w.scene.environmentTexture).toBeNull();
    w.dispose();
  });
});

describe('applyEnvironment — deferred sun binding (AC2)', () => {
  it('binds the sun to the named light entity and sets the sun direction (opposite the light)', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    // The sun light the builder would have made: name `light:sun`, pointing down.
    const light = new DirectionalLight('light:sun', new Vector3(0, -1, 0), w.scene);
    expect(light.name).toBe('light:sun');

    const env = await applyEnvironment(SKY_BG({ sunEntityTag: 'sun' }), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.bindSunAfterEntities!(fakeRegistry({ sun: 'light' }), w.scene);

    expect(env.info.sky?.sunBound).toBe(true);
    // Sky-space sun direction = −light.direction = (0,1,0).
    const dir = chunk.lastSunDir()!;
    expect(dir.x).toBeCloseTo(0, 6);
    expect(dir.y).toBeCloseTo(1, 6);
    expect(dir.z).toBeCloseTo(0, 6);
    expect(env.info.sky?.sunDirection.y).toBeCloseTo(1, 6);

    env.dispose();
    w.dispose();
  });

  it('binds ONCE from the light WORLD-space direction (parent rotation included), adds no per-frame observer', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    // A sun light pointing straight DOWN locally, parented to a node rotated
    // 180° about X — so its WORLD forward is straight UP. A parent-blind bind
    // (reading only local `.direction`) would get −(0,−1,0) = +Y; the correct
    // world-space bind gets −(0,+1,0) = −Y. Asserting −Y proves parent-aware.
    const parent = new TransformNode('sunParent', w.scene);
    parent.rotation = new Vector3(Math.PI, 0, 0); // flips local −Y → world +Y
    parent.computeWorldMatrix(true);
    const light = new DirectionalLight('light:sun', new Vector3(0, -1, 0), w.scene);
    light.parent = parent;

    const before = w.scene.onBeforeRenderObservable.observers.length;
    const env = await applyEnvironment(SKY_BG({ sunEntityTag: 'sun' }), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.bindSunAfterEntities!(fakeRegistry({ sun: 'light' }), w.scene);

    // Bound once — no per-frame observer added (R2: 3.2 has no runtime sun move).
    expect(w.scene.onBeforeRenderObservable.observers.length).toBe(before);
    expect(env.info.sky?.sunBound).toBe(true);
    // World forward is +Y → sky-space sun direction −(+Y) = −Y (NOT +Y, which a
    // parent-blind bind off the local direction would have produced).
    const dir = chunk.lastSunDir()!;
    expect(dir.y).toBeCloseTo(-1, 5);
    expect(env.info.sky?.sunDirection.y).toBeCloseTo(-1, 5);

    env.dispose();
    w.dispose();
  });
});

describe('applyEnvironment — missing-sun fallback (AC1/AC3, never fail)', () => {
  it('unresolved tag → warns, sunBound stays false, sky still present, no throw', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment(SKY_BG({ sunEntityTag: 'missing' }), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    expect(() => env.bindSunAfterEntities!(fakeRegistry({}), w.scene)).not.toThrow();
    expect(env.info.sky?.sunBound).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(chunk.calls()).toBe(1); // the sky still rendered
    warn.mockRestore();
    env.dispose();
    w.dispose();
  });

  it('tag resolves to a NON-light entity → warns + fallback', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment(SKY_BG({ sunEntityTag: 'box' }), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.bindSunAfterEntities!(fakeRegistry({ box: 'cubemesh' }), w.scene);
    expect(env.info.sky?.sunBound).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    env.dispose();
    w.dispose();
  });

  it('absent sun-entity-tag (defaults-only) → warns, no bind, sky renders', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment(SKY_BG({}), w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.bindSunAfterEntities!(fakeRegistry({}), w.scene);
    expect(env.info.sky?.sunEntityTag).toBeUndefined();
    expect(env.info.sky?.sunBound).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    env.dispose();
    w.dispose();
  });
});

describe('applyEnvironment — both-directions chunk load', () => {
  it('a color world NEVER loads the sky chunk', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const env = await applyEnvironment({ kind: 'color', color: '#4080c0ff' }, w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    expect(chunk.calls()).toBe(0);
    expect(env.info.kind).toBe('color');
    env.dispose();
    w.dispose();
  });

  it('an absent background NEVER loads the sky chunk', async () => {
    const w = makeScene();
    const chunk = fakeSkyChunk();
    const env = await applyEnvironment(undefined, w.scene, {
      skyChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    expect(chunk.calls()).toBe(0);
    expect(env.info.kind).toBe('neutral');
    env.dispose();
    w.dispose();
  });
});
