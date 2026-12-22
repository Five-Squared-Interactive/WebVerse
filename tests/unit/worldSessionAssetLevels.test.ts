// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The visitor's quality level reaches a world's models through the session:
 * a model with lighter files (VEML §4.4) is fetched as the level calls for,
 * and when the level changes while the world is open, the session fetches the
 * other file on a later frame without loading the world again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { QualityLevel } from '../../src/scene/assetLevels';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const WORLD = `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="400" y="1" z="400"/></transform></primitive>
    <asset tag="hall" id="hall" src="hall.glb"><source quality="medium" src="hall-light.glb"/></asset>
    <asset tag="lamp" id="lamp" src="lamp.glb"/>
  </environment>
</veml>`;

function routedFetch(seen: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url.slice(url.lastIndexOf('/') + 1));
    if (url.endsWith('index.veml')) return new Response(WORLD, { status: 200 });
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

function makeSession(assetQuality?: () => QualityLevel): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader, gltfChunkLoader: fakeChunk(), ...(assetQuality ? { assetQuality } : {}) });
}

const glbs = (seen: string[]): string[] => seen.filter((u) => u.endsWith('.glb')).sort();

/** One frame's worth of the session's own checks, and time for a fetch to land. */
async function frame(session: WorldSession): Promise<void> {
  const scene = session.active().scene;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  await new Promise((r) => setTimeout(r, 20));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the visitor’s quality level reaches a world’s models', () => {
  it('a low level fetches the lighter file, and a model with none its own', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch(seen));
    const session = makeSession(() => 'low');
    await session.loadWorld(ROOT_URL);
    expect(glbs(seen)).toEqual(['hall-light.glb', 'lamp.glb']);
  });

  it('a session told no level fetches each model’s own file', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch(seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(glbs(seen)).toEqual(['hall.glb', 'lamp.glb']);
  });

  it('when the level changes, a later frame fetches the other file and nothing else, and the world stays loaded', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch(seen));
    let level: QualityLevel = 'ultra';
    const session = makeSession(() => level);
    await session.loadWorld(ROOT_URL);
    expect(glbs(seen)).toEqual(['hall.glb', 'lamp.glb']);
    const scene = session.active().scene;

    await frame(session);
    expect(seen.filter((u) => u.endsWith('.glb'))).toHaveLength(2);

    level = 'low';
    await frame(session);
    // The fetch is asked for on that frame and lands a few turns later; on a busy machine more than 20 ms later.
    await vi.waitFor(() => expect(glbs(seen)).toEqual(['hall-light.glb', 'hall.glb', 'lamp.glb']));
    expect(seen.filter((u) => u.endsWith('index.veml'))).toHaveLength(1);
    expect(session.active().scene).toBe(scene);
    expect(session.state().entities.map((e) => e.tag).sort()).toEqual(['floor', 'hall', 'lamp']);
  });
});
