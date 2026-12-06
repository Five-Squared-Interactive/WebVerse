// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's models are counted against its budget through the session.
 *
 *  1  Once a world is open, the session's estimate holds every model it built,
 *     linked pictures included and a shared one once, and the plan made while
 *     it was built is still in force: nothing after the build starts the
 *     count again.
 *  2  A new world starts its own count.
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
import type { MemoryProfile, TextureBudgetHandle } from '../../src/engine/textureBudget';

const MB = 1024 * 1024;
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const worldOf = (models: string[]): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="400" y="1" z="400"/></transform></primitive>
    ${models.map((m) => `<asset tag="${m}" id="${m}" src="${m}.glb"/>`).join('\n    ')}
  </environment>
</veml>`;

function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

/** A glb with no mesh whose images are files beside it. */
function glbLinked(uris: string[]): Uint8Array {
  let text = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, images: uris.map((uri) => ({ uri })) }));
  text = new Uint8Array([...text, ...new Array((4 - (text.length % 4)) % 4).fill(0x20)]);
  const out = new Uint8Array(20 + text.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  return out;
}

const GLBS: Record<string, string[]> = {
  block: ['tex/a.png', 'tex/b.png'],
  court: ['tex/a.png', 'tex/c.png'],
};
const PNGS: Record<string, [number, number]> = { 'a.png': [4096, 4096], 'b.png': [1024, 1024], 'c.png': [2048, 2048] };

function routedFetch(world: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const file = url.slice(url.lastIndexOf('/') + 1);
    if (file === 'index.veml') return new Response(world, { status: 200 });
    if (file.endsWith('.glb') && GLBS[file.slice(0, -4)]) return new Response(glbLinked(GLBS[file.slice(0, -4)]!) as unknown as BodyInit, { status: 200 });
    const size = PNGS[file];
    if (size) return new Response(png(size[0], size[1]) as unknown as BodyInit, { status: 200 });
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

/** A budget that records what is planned and when it is cleared. */
function recordingBudget(profile: MemoryProfile) {
  const events: string[] = [];
  const planned = new Map<string, { w: number; h: number }>();
  const handle: TextureBudgetHandle = {
    plan(sizes) {
      for (const [k, v] of sizes) planned.set(k, v);
      events.push('plan');
    },
    profile: () => profile,
    reset() {
      planned.clear();
      events.push('reset');
    },
  };
  return { handle, events, planned };
}

function makeSession(textureBudget: TextureBudgetHandle): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader, gltfChunkLoader: fakeChunk(), textureBudget });
}

const card = (w: number, h: number): number => w * h * 4 * (4 / 3);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a world’s models count through the session (test 1)', () => {
  it('the open world holds every model it built, a shared picture once, and the plan made while building stands', async () => {
    vi.stubGlobal('fetch', routedFetch(worldOf(['block', 'court'])));
    // Room for the first model whole; the second model's own picture steps down to fit.
    const budget = recordingBudget({ ceiling: 0, budgetBytes: 100 * MB });
    const session = makeSession(budget.handle);
    await session.loadWorld('https://worlds.example/city/index.veml');
    const memory = session.state().memory;
    expect(memory).not.toBeNull();
    expect(memory!.bytes).toBeGreaterThan(card(1024, 1024) + card(2048, 2048));
    expect(memory!.bytes).toBeLessThanOrEqual(100 * MB);
    // Nothing clears the plan once the world has been built against it.
    expect(budget.events.lastIndexOf('reset')).toBeLessThan(budget.events.indexOf('plan'));
    expect(budget.planned.get('2048x2048')).toEqual({ w: 1024, h: 1024 });
  });
});

describe('a new world starts its own count (test 2)', () => {
  it('the second world counts its own pictures from nothing', async () => {
    vi.stubGlobal('fetch', routedFetch(worldOf(['block'])));
    const budget = recordingBudget({ ceiling: 0, budgetBytes: 2048 * MB });
    const session = makeSession(budget.handle);
    await session.loadWorld('https://worlds.example/one/index.veml');
    vi.stubGlobal('fetch', routedFetch(worldOf(['block'])));
    await session.loadWorld('https://worlds.example/two/index.veml');
    expect(session.state().memory!.bytes).toBeCloseTo(card(4096, 4096) + card(1024, 1024), -3);
  });
});
