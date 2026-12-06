// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Declared bounds through the session (VEML 4.0 §4.8), with the composition
 * leftovers that rest on them, against the real parser, registry and a
 * NullEngine scene with the camera turned by hand.
 *
 *  1  A glb entity with declared bounds, behind the visitor at entry, is not
 *     fetched; turning to face it fetches and loads it. The visitor's view,
 *     not the entity's existence, is the trigger.
 *  2  An include whose carrier declares bounds is deferred the same way;
 *     the report says so, and settles without it.
 *  3  A lod with declared bounds builds no level until seen.
 *  4  With no entry point, the spawn frames the declared boxes before any
 *     geometry exists.
 *  5  An include's integrity is verified: a mismatch omits it.
 *  6  An include inside a lazily built lod level composes when the level does.
 *  7  Loaded content larger than its declaration is warned about, never hidden.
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
import { log } from '../../src/logging/runtimeLog';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const ENTRY = `<entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>`;

const veml = (body: string, entry = ENTRY): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    ${entry}
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="400" y="1" z="400"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

const ANNEX = `<veml xmlns="${NS}" version="4.0"><metadata><title>a</title></metadata><environment><primitive tag="annex-cube" shape="cube"/></environment></veml>`;

/** A glb entity 30 m behind the entry (the camera faces +z), with a declared box. */
const STATUE = `<asset tag="statue" id="statue" src="statue.glb">
  <transform><position x="0" y="0" z="-30"/></transform>
  <bounds center="0 1 0" size="2 2 2"/>
</asset>`;

function routedFetch(routes: Record<string, string | Uint8Array>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    for (const [suffix, body] of Object.entries(routes)) {
      if (!url.endsWith(suffix)) continue;
      if (typeof body === 'string') return new Response(body, { status: 200 });
      return new Response(body as unknown as BodyInit, { status: 200, headers: { 'content-length': String(body.length) } });
    }
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

/** A chunk loader that fabricates a one-box AssetContainer of `size` metres. */
function fakeChunk(size = 1): () => Promise<GltfChunkModule> {
  return async () => ({
    async loadGlbContainer(_bytes, s) {
      const container = new AssetContainer(s);
      const mesh = CreateBox('glbmesh', { size }, s);
      container.meshes.push(mesh);
      container.rootNodes.push(mesh);
      return container;
    },
  });
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(glbSize = 1): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader, gltfChunkLoader: fakeChunk(glbSize) });
}

/** Face the camera along `yawRad` (0 = +z) and let the session look. */
async function face(session: WorldSession, yawRad: number): Promise<void> {
  const camera = session.active().camera;
  camera.rotation.set(0, yawRad, 0);
  session.updateDeferred();
  await session.deferredIdle();
  await session.lodIdle();
}

const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);
const deferred = (session: WorldSession) => session.state().deferred;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a glb with declared bounds waits to be seen (test 1)', () => {
  it('is not fetched at entry with the visitor facing away; turning around fetches and loads it', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(STATUE), 'statue.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(seen.some((u) => u.endsWith('statue.glb'))).toBe(false);
    expect(deferred(session)).toEqual([{ entityId: 'statue', tag: 'statue', kind: 'asset', status: 'waiting' }]);
    expect(tags(session)).not.toContain('statue');

    await face(session, 0); // still facing +z: nothing
    expect(seen.some((u) => u.endsWith('statue.glb'))).toBe(false);

    await face(session, Math.PI); // the statue is 30 m away, now in view
    expect(seen.filter((u) => u.endsWith('statue.glb'))).toHaveLength(1);
    expect(deferred(session)).toEqual([{ entityId: 'statue', tag: 'statue', kind: 'asset', status: 'loaded' }]);
    const statue = session.state().entities.find((e) => e.tag === 'statue');
    expect(statue?.status).toBe('loaded');

    await face(session, 0); // loaded content stays loaded
    expect(seen.filter((u) => u.endsWith('statue.glb'))).toHaveLength(1);
  });

  it('a glb without declared bounds loads with the world, as before', async () => {
    const seen: string[] = [];
    const plain = `<asset tag="statue" src="statue.glb"><transform><position x="0" y="0" z="-30"/></transform></asset>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(plain), 'statue.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(seen.some((u) => u.endsWith('statue.glb'))).toBe(true);
    expect(deferred(session)).toEqual([]);
  });
});

describe('an include whose carrier declares bounds is deferred (test 2)', () => {
  it('is reported deferred, not fetched, and the report settles without it; seen, it composes', async () => {
    const seen: string[] = [];
    const body = `<container tag="annex" id="annex">
      <transform><position x="0" y="0" z="-40"/></transform>
      <bounds size="10 4 10"/>
      <include href="annex.veml"/>
    </container>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body), 'hall/annex.veml': ANNEX }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    const until = Date.now() + 2000;
    while (!session.state().includes.settled && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    expect(session.state().includes.settled).toBe(true);
    expect(session.state().includes.entries).toEqual([expect.objectContaining({ entityId: 'annex', status: 'deferred' })]);
    expect(seen.some((u) => u.endsWith('annex.veml'))).toBe(false);
    expect(deferred(session)).toEqual([{ entityId: 'annex', tag: 'annex', kind: 'include', status: 'waiting' }]);

    await face(session, Math.PI);
    expect(seen.filter((u) => u.endsWith('annex.veml'))).toHaveLength(1);
    expect(session.state().includes.entries).toEqual([expect.objectContaining({ entityId: 'annex', status: 'composed' })]);
    expect(tags(session)).toContain('annex-cube');
    expect(deferred(session)[0]?.status).toBe('loaded');
  });
});

describe('a lod with declared bounds builds nothing until seen (test 3)', () => {
  it('no level at entry; the level for the distance once in view', async () => {
    const body = `<lod tag="hero" id="hero">
      <transform><position x="0" y="0" z="-30"/></transform>
      <bounds size="4 4 4"/>
      <level range="0"><primitive tag="hero-near" shape="sphere"/></level>
      <level range="100"><primitive tag="hero-far" shape="cube"/></level>
    </lod>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body) }));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(session.state().lods).toEqual([{ entityId: 'hero', active: 0, built: [] }]);
    expect(tags(session)).not.toContain('hero-near');
    expect(deferred(session)).toEqual([{ entityId: 'hero', tag: 'hero', kind: 'lod', status: 'waiting' }]);

    await face(session, Math.PI);
    expect(session.state().lods).toEqual([{ entityId: 'hero', active: 0, built: [0] }]);
    expect(tags(session)).toContain('hero-near');
  });
});

describe('the spawn frames declared boxes before geometry exists (test 4)', () => {
  it('with no entry point, the camera is placed to see the declared box, and what it sees then loads', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(STATUE, ''), 'statue.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    const spawn = session.state().spawn;
    expect(spawn.source).toBe('auto-frame');
    expect(spawn.contentCenter).toEqual({ x: 0, y: 1, z: -30 });
    expect(seen.some((u) => u.endsWith('statue.glb'))).toBe(false);
    session.updateDeferred();
    await session.deferredIdle();
    expect(seen.filter((u) => u.endsWith('statue.glb'))).toHaveLength(1);
  });
});

describe('include integrity (test 5)', () => {
  it('a mismatch omits the include with reason integrity; a match composes', async () => {
    const right = await sha256(ANNEX);
    const body = `<container tag="good" id="good"><include href="annex.veml" integrity="${right}"/></container>
      <container tag="bad" id="bad"><include href="annex.veml" integrity="sha256-AAAA"/></container>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body), 'hall/annex.veml': ANNEX }));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    const until = Date.now() + 2000;
    while (!session.state().includes.settled && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    const byId = Object.fromEntries(session.state().includes.entries.map((e) => [e.entityId, e]));
    expect(byId['good']?.status).toBe('composed');
    expect(byId['bad']).toEqual(expect.objectContaining({ status: 'omitted', reason: 'integrity' }));
  });
});

describe('an include inside a lod level (test 6)', () => {
  it('composes when the level builds, under the level', async () => {
    const seen: string[] = [];
    const body = `<lod tag="hero" id="hero">
      <transform><position x="0" y="0" z="-10"/></transform>
      <level range="0"><primitive tag="near" shape="cube"/></level>
      <level range="50"><container tag="far-annex" id="far-annex"><include href="annex.veml"/></container></level>
    </lod>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body), 'hall/annex.veml': ANNEX }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(seen.some((u) => u.endsWith('annex.veml'))).toBe(false);

    const camera = session.active().camera;
    camera.position.set(0, EYE_HEIGHT_M, 50);
    camera.rotation.set(0, Math.PI, 0);
    session.updateLod();
    await session.lodIdle();
    expect(seen.filter((u) => u.endsWith('annex.veml'))).toHaveLength(1);
    expect(session.state().includes.entries).toEqual([expect.objectContaining({ entityId: 'far-annex', status: 'composed' })]);
    const cube = session.active().scene.meshes.find((m) => m.name === 'cubemesh:annex-cube');
    expect(cube?.parent?.parent?.name).toBe('lod-level:hero:1');
  });
});

describe('loaded content larger than declared (test 7)', () => {
  it('is warned about and still rendered whole', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(STATUE), 'statue.glb': new Uint8Array([1]) }));
    const session = makeSession(10); // the glb is a 10 m box; the declaration says 2
    await session.loadWorld(ROOT_URL);
    await face(session, Math.PI);
    expect(warned.some((w) => w.includes('statue') && /larger than.*declared/i.test(w))).toBe(true);
    const mesh = session.active().scene.meshes.find((m) => m.name === 'glbmesh');
    expect(mesh?.isEnabled()).toBe(true);
    expect(mesh?.getBoundingInfo().boundingBox.extendSizeWorld.x).toBeCloseTo(5, 3);
  });

  it('a size transform fits the content to the box by construction: nothing to say, whatever the glb measured', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    const sized = `<asset tag="statue" id="statue" src="statue.glb">
      <transform><position x="0" y="0" z="-30"/><size x="2" y="2" z="2"/></transform>
      <bounds center="0 1 0" size="2 2 2"/>
    </asset>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(sized), 'statue.glb': new Uint8Array([1]) }));
    const session = makeSession(10);
    await session.loadWorld(ROOT_URL);
    await face(session, Math.PI);
    expect(warned.some((w) => /larger than.*declared/i.test(w))).toBe(false);
    expect(warned.some((w) => /default transform/.test(w))).toBe(false);
    const mesh = session.active().scene.meshes.find((m) => m.name === 'glbmesh');
    mesh!.computeWorldMatrix(true);
    expect(mesh!.getBoundingInfo().boundingBox.extendSizeWorld.x).toBeCloseTo(1, 3);
  });

  it('a scale transform scales loaded and declared alike, so the comparison stands', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    const scaled = `<asset tag="statue" id="statue" src="statue.glb">
      <transform><position x="0" y="0" z="-30"/><scale x="0.1" y="0.1" z="0.1"/></transform>
      <bounds center="0 1 0" size="2 2 2"/>
    </asset>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(scaled), 'statue.glb': new Uint8Array([1]) }));
    const session = makeSession(10); // 10 m natural, declared 2 m: larger, whatever the scale
    await session.loadWorld(ROOT_URL);
    await face(session, Math.PI);
    expect(warned.some((w) => w.includes('statue') && /larger than.*declared/i.test(w))).toBe(true);
  });
});

describe('a boxed glb that carries an include (test 8)', () => {
  it('defers the include too, found by tag when the glb has no id', async () => {
    const seen: string[] = [];
    const body = `<asset tag="statue" src="statue.glb">
      <transform><position x="0" y="0" z="-30"/></transform>
      <bounds size="2 2 2"/>
      <include href="annex.veml"/>
    </asset>`;
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'hall/index.veml': veml(body), 'statue.glb': new Uint8Array([1]), 'hall/annex.veml': ANNEX }, seen),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    const until = Date.now() + 2000;
    while (!session.state().includes.settled && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    expect(seen.some((u) => u.endsWith('annex.veml'))).toBe(false);
    expect(seen.some((u) => u.endsWith('statue.glb'))).toBe(false);
    expect(session.state().includes.entries[0]?.status).toBe('deferred');
    await face(session, Math.PI);
    expect(seen.filter((u) => u.endsWith('annex.veml'))).toHaveLength(1);
    expect(tags(session)).toContain('annex-cube');
  });
});

describe('a boxed lod that arrives through an include (test 9)', () => {
  it('waits to be seen like a root lod: no level built when the include composes; the level once in view', async () => {
    const annexWithLod = `<veml xmlns="${NS}" version="4.0"><metadata><title>a</title></metadata><environment>
      <lod tag="hero" id="hero">
        <transform><position x="0" y="0" z="-30"/></transform>
        <bounds size="4 4 4"/>
        <level range="0"><primitive tag="hero-near" shape="sphere"/></level>
        <level range="100"><primitive tag="hero-far" shape="cube"/></level>
      </lod>
    </environment></veml>`;
    const body = `<container tag="annex" id="annex"><include href="annex.veml"/></container>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body), 'hall/annex.veml': annexWithLod }));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    const until = Date.now() + 2000;
    while (!session.state().includes.settled && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    await session.lodIdle();
    expect(session.state().includes.entries).toEqual([expect.objectContaining({ entityId: 'annex', status: 'composed' })]);
    // The include composed, the lod stands, and nothing of its levels was built.
    expect(session.state().lods).toEqual([{ entityId: 'hero', active: 0, built: [] }]);
    expect(tags(session)).not.toContain('hero-near');
    expect(deferred(session)).toEqual([{ entityId: 'hero', tag: 'hero', kind: 'lod', status: 'waiting' }]);

    await face(session, Math.PI);
    expect(session.state().lods).toEqual([{ entityId: 'hero', active: 0, built: [0] }]);
    expect(tags(session)).toContain('hero-near');
    expect(deferred(session)[0]?.status).toBe('loaded');
  });
});
