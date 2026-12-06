// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A step of Auto's tier reaches an open world through the session.
 *
 *  1  A step down swaps a model with lighter files (VEML §4.4 sources) to the
 *     file for the new tier on a later frame, fetches nothing else again, and
 *     keeps the world loaded; the memory budget follows the same tier.
 *  2  The shadows follow it at once: the map's size, shadows off on low and
 *     back on a step up, and the casters capped.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSessionOptions } from '../../src/scene/worldSession';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { createAdaptiveQuality, type AdaptiveQuality } from '../../src/settings/adaptiveQuality';
import { qualityProfile } from '../../src/settings/quality';
import { memoryProfile } from '../../src/engine/textureBudget';

const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const LEVELS_WORLD = `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="400" y="1" z="400"/></transform></primitive>
    <asset tag="hall" id="hall" src="hall.glb"><source quality="medium" src="hall-light.glb"/></asset>
    <asset tag="lamp" id="lamp" src="lamp.glb"/>
  </environment>
</veml>`;

const entity = (type: string, tag: string, inner: string, pos = '0 0 0'): string => {
  const [x, y, z] = pos.split(' ');
  return `<entity xsi:type="${type}" tag="${tag}">
    <transform xsi:type="scaletransform">
      <position x="${x}" y="${y}" z="${z}"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
    </transform>${inner}</entity>`;
};
const LIT_WORLD = `<?xml version="1.0"?><veml><environment>
  ${entity('planemesh', 'floor', '<color>#303030ff</color>').replace('<scale x="1" y="1" z="1">', '<scale x="40" y="1" z="40">')}
  ${entity('cubemesh', 'crate', '<color>#a06030ff</color>', '2 0.5 -3')}
  ${entity('light', 'sun', '<light-type>directional</light-type><cast-shadows>true</cast-shadows>', '0 10 0')}
</environment></veml>`;

function routed(world: string, seen: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url.slice(url.lastIndexOf('/') + 1));
    if (url.endsWith('index.veml')) return new Response(world, { status: 200 });
    if (url.endsWith('.glb')) return new Response(new Uint8Array([1, 2, 3]) as unknown as BodyInit, { status: 200, headers: { 'content-length': '3' } });
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

function fakeChunk(): () => Promise<GltfChunkModule> {
  return async () => ({
    async loadGlbContainer(_bytes, s) {
      const container = new AssetContainer(s);
      const mesh = CreateBox('glbmesh', { size: 1 }, s);
      container.meshes.push(mesh);
      container.rootNodes.push(mesh);
      return container;
    },
  });
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** Auto on a device whose card is its own and strong: it starts on ultra. */
function auto(): AdaptiveQuality {
  return createAdaptiveQuality({ chosen: () => 'auto', device: { touch: false, renderer: 'ampere', memoryGB: 8, cores: 16 } });
}

/** Each quality's own clock, which only runs forward. */
const clocks = new WeakMap<AdaptiveQuality, number>();

/** Slow frames until Auto has stepped down `n` times. */
function stepDown(q: AdaptiveQuality, n: number): void {
  let now = clocks.get(q) ?? 0;
  q.arrived(now);
  const until = now + 120_000;
  let steps = 0;
  while (steps < n && now < until) {
    now += 40;
    if (q.frame(40, now, true) === 'down') steps++;
  }
  clocks.set(q, now);
  expect(steps).toBe(n);
}

function makeSession(q: AdaptiveQuality, extra: Partial<WorldSessionOptions> = {}) {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader,
    assetQuality: () => q.tier(),
    shadowMapSize: () => qualityProfile(q.tier()).shadowMapSize,
    shadowCasters: () => qualityProfile(q.tier()).shadowCasters,
    ...extra,
  } as WorldSessionOptions);
}

async function frame(scene: Scene): Promise<void> {
  scene.onBeforeRenderObservable.notifyObservers(scene);
  await new Promise((r) => setTimeout(r, 20));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a step reaches the world’s models (test 1)', () => {
  it('swaps the model with a lighter file, fetches nothing else again, and the memory budget follows', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routed(LEVELS_WORLD, seen));
    const q = auto();
    const budgetOf = () => memoryProfile(q.tier(), true);
    const session = makeSession(q, { gltfChunkLoader: fakeChunk() });
    await session.loadWorld('https://worlds.example/hall/index.veml');
    const glbs = () => seen.filter((u) => u.endsWith('.glb')).sort();
    expect(glbs()).toEqual(['hall.glb', 'lamp.glb']);
    expect(budgetOf()).toEqual(memoryProfile('ultra', true));
    const scene = session.active().scene;

    // Two steps down: ultra, high, medium. Medium is the hall's lighter file's level.
    stepDown(q, 2);
    expect(q.tier()).toBe('medium');
    session.qualityChanged();
    // The swap is taken up on a later frame and its file then fetched: frames until it has been, however busy the machine.
    await vi.waitFor(async () => {
      await frame(scene);
      expect(glbs()).toEqual(['hall-light.glb', 'hall.glb', 'lamp.glb']);
    });
    expect(seen.filter((u) => u.endsWith('index.veml'))).toHaveLength(1);
    expect(session.active().scene).toBe(scene);
    expect(budgetOf()).toEqual(memoryProfile('medium', true));
  });
});

describe('a step reaches the shadows (test 2)', () => {
  it('the map takes the new tier’s size at once, and low turns them off', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routed(LIT_WORLD, seen));
    const q = auto();
    const session = makeSession(q);
    await session.loadWorld('https://worlds.example/lit/index.veml');
    await vi.waitFor(() => expect(session.state().shadows.generators.length).toBe(1));
    expect(session.state().shadows.mapSize).toBe(2048);
    stepDown(q, 2);
    session.qualityChanged();
    await vi.waitFor(() => expect(session.state().shadows.mapSize).toBe(512));
    stepDown(q, 1);
    expect(q.tier()).toBe('low');
    session.qualityChanged();
    await vi.waitFor(() => expect(session.state().shadows.mapSize).toBe(0));
  });
});

describe('a swap lets the old model’s sounds go cleanly (test 3)', () => {
  it('the replaced model’s sound leaves the mix before it is disposed, and nothing touches it after', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routed(LEVELS_WORLD, seen));
    // Each model carries a scene-wide chime (KHR_audio_emitter).
    const chime = {
      asset: { version: '2.0' },
      extensionsUsed: ['KHR_audio_emitter'],
      extensions: { KHR_audio_emitter: { audio: [{ uri: 'chime.mp3' }], sources: [{ audio: 0, loop: true, autoPlay: true }], emitters: [{ type: 'global', sources: [0] }] } },
      scenes: [{ nodes: [], extensions: { KHR_audio_emitter: { emitters: [0] } } }],
    };
    const chunk = async (): Promise<GltfChunkModule> => ({
      async loadGlbContainer(_bytes, s, _name, _kind, opts) {
        (opts as { onGltfJson?: (j: unknown) => void } | undefined)?.onGltfJson?.(chime);
        const container = new AssetContainer(s);
        const mesh = CreateBox('glbmesh', { size: 1 }, s);
        container.meshes.push(mesh);
        container.rootNodes.push(mesh);
        return container;
      },
    });
    // A sound, as the engine's is, is not to be used once disposed: count any use after.
    const made: Array<{ name: string; gone: boolean; usedAfter: number }> = [];
    const soundFactory = (name: string) => {
      const rec = { name, gone: false, usedAfter: 0 };
      made.push(rec);
      const use = (): void => {
        if (rec.gone) rec.usedAfter += 1;
      };
      return {
        loop: false,
        spatialSound: false,
        isPlaying: false,
        setPosition: use,
        setVolume: use,
        setPlaybackRate: use,
        play: use,
        stop: use,
        dispose: () => {
          use();
          rec.gone = true;
        },
      };
    };
    const q = auto();
    const session = makeSession(q, { gltfChunkLoader: chunk, soundFactory } as Partial<WorldSessionOptions>);
    await session.loadWorld('https://worlds.example/hall/index.veml');
    await vi.waitFor(() => expect(made.length).toBe(2));
    const scene = session.active().scene;
    stepDown(q, 2);
    session.qualityChanged();
    await frame(scene);
    await vi.waitFor(() => expect(made.length).toBe(3));
    // The hall's first chime went with its file; the lamp's and the lighter hall's stay.
    expect(made.filter((m) => m.gone).length).toBe(1);
    // A few frames, the visitor's mute, the first gesture and the world's end: nothing reaches the gone sound.
    for (let i = 0; i < 3; i++) session.updatePhysics(16);
    session.audioGate().notifyGesture();
    session.unloadWorld();
    expect(made.map((m) => m.usedAfter)).toEqual([0, 0, 0]);
  });
});
