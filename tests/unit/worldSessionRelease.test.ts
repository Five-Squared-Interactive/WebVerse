// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Letting go of what the visitor has left behind (VEML 4.0 §4.8, §4.10),
 * against the real parser, registry and a NullEngine scene, with the visitor
 * moved and the clock turned by hand.
 *
 *  1  A model behind declared bounds, once loaded, is let go when the visitor
 *     has been far from its box for long enough: its meshes, materials and
 *     textures are disposed. The entity stays, with its id and where a script
 *     put it; coming back fetches the file again and stands it there.
 *  2  Between the near and far distances nothing changes, however long, and a
 *     visitor who comes back before the wait is out starts the wait again: walking
 *     along the edge never loads and lets go over and over.
 *  3  A solid model's collision goes with it and comes back with it.
 *  4  A model the visitor is standing on or inside is never let go.
 *  5  A lod's level that has been out of use long enough lets its models go,
 *     and takes them back when it is in use again; its entities stay.
 *  6  A model a script has given a body keeps it, however far the visitor goes:
 *     the body holds the meshes it was made from. (A plain solid model's
 *     static collision is not such a body; test 3 lets it go.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import { RELEASE_AFTER_S, RELEASE_DISTANCE_M } from '../../src/scene/deferral';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { PhysicsChunkLoader } from '../../src/scene/physics/physics';
import type { PhysicsBodyHandle, PhysicsMotion } from '../../src/scene/physics/physicsChunk';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const ENTRY = `<entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>`;

const veml = (body: string, metadata = ''): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    ${ENTRY}
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="2000" y="1" z="2000"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

/** A city block 30 m ahead of the entry (the camera faces +z), with a declared box. */
const BLOCK = `<asset tag="block" id="block" src="block.glb">
  <transform><position x="0" y="0" z="30"/></transform>
  <bounds center="0 5 0" size="20 10 20"/>
</asset>`;

function routedFetch(routes: Record<string, string | Uint8Array>, seen: string[]): typeof fetch {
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

/** A chunk loader that fabricates a one-box model with its own material, named as the loader is asked (the entity's tag). */
function fakeChunk(): () => Promise<GltfChunkModule> {
  return async () => ({
    async loadGlbContainer(_bytes, s, name) {
      const container = new AssetContainer(s);
      const mesh = CreateBox(`glb:${name}`, { size: 10 }, s);
      const material = new StandardMaterial(`glbmat:${name}`, s);
      mesh.material = material;
      // A loader's content waits outside the scene until the container adds it.
      s.removeMesh(mesh);
      s.removeMaterial(material);
      container.meshes.push(mesh);
      container.materials.push(material);
      container.rootNodes.push(mesh);
      return container;
    },
  });
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** A physics engine whose bodies only remember how they move: enough for the rig to hold them. */
const recordingPhysics: PhysicsChunkLoader = async () => ({
  async createPhysicsWorld() {
    return {
      body(_node, spec): PhysicsBodyHandle {
        let motion: PhysicsMotion = spec.motion;
        return {
          setMotion: (m) => void (motion = m),
          motion: () => motion,
          setMass: () => {},
          setDamping: () => {},
          setLinearVelocity: () => {},
          linearVelocity: () => new Vector3(0, 0, 0),
          dispose: () => {},
        };
      },
      step: () => {},
      dispose: () => {},
    };
  },
});

function makeSession(clock: { t: number }, withScripts = false): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = withScripts
    ? async (): Promise<SandboxModule> => {
        const base = await newQuickJSWASMModuleFromVariant(debugVariant);
        return { createSandbox: async (o?: SandboxOptions) => createSandboxFromModule(new TestQuickJSWASMModule(base), o) };
      }
    : vi.fn(async () => {
        throw new Error('no sandbox in this test');
      });
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader,
    gltfChunkLoader: fakeChunk(),
    physicsChunkLoader: recordingPhysics,
    now: () => clock.t * 1000,
  });
}

/** Stand the visitor at (x, z), facing along `yawRad` (0 = +z), at time `t` seconds, and let the session look. */
async function standAt(session: WorldSession, clock: { t: number }, x: number, z: number, t: number, yawRad = 0): Promise<void> {
  clock.t = t;
  const view = session.active();
  view.controller.teleportFeet(new Vector3(x, 0, z));
  view.camera.position.set(x, EYE_HEIGHT_M, z);
  view.camera.rotation.set(0, yawRad, 0);
  session.updateLod();
  session.updateDeferred();
  await session.deferredIdle();
  await session.lodIdle();
}

const live = (session: WorldSession, name: string) => session.active().scene.meshes.filter((m) => m.name === name && !m.isDisposed());
const liveMaterials = (session: WorldSession, name: string) => session.active().scene.materials.filter((m) => m.name === name);
const status = (session: WorldSession, tag: string) => session.state().deferred.find((d) => d.tag === tag)?.status;
const fetched = (seen: string[], file: string) => seen.filter((u) => u.endsWith(file)).length;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a model left behind is let go, and comes back (test 1)', () => {
  it('disposes its content after the wait, keeps the entity, and fetches it again on return', async () => {
    const seen: string[] = [];
    const clock = { t: 0 };
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(BLOCK), 'block.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession(clock);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);
    expect(status(session, 'block')).toBe('loaded');
    expect(live(session, 'glb:block.glb')).toHaveLength(1);
    expect(liveMaterials(session, 'glbmat:block.glb')).toHaveLength(1);

    // A script moved it after it loaded: that is the world's, and must survive a release.
    const node = session.active().scene.getTransformNodeByName('mesh:block')!;
    node.position.x = 7;

    // Walk far away, facing away: not yet, until the wait is out.
    const far = 30 + RELEASE_DISTANCE_M + 50;
    await standAt(session, clock, 0, -far, 1, Math.PI);
    await standAt(session, clock, 0, -far, 1 + RELEASE_AFTER_S - 1, Math.PI);
    expect(live(session, 'glb:block.glb')).toHaveLength(1);

    await standAt(session, clock, 0, -far, 1 + RELEASE_AFTER_S + 1, Math.PI);
    expect(status(session, 'block')).toBe('released');
    expect(live(session, 'glb:block.glb')).toHaveLength(0);
    expect(liveMaterials(session, 'glbmat:block.glb')).toHaveLength(0);
    // The entity stays: same id, same tag, its node where the script put it.
    const entity = session.state().entities.find((e) => e.tag === 'block');
    expect(entity?.id).toBe('block');
    expect(node.isDisposed()).toBe(false);

    // Back, facing it: fetched again, standing where the script put it.
    await standAt(session, clock, 0, 0, 200, 0);
    expect(status(session, 'block')).toBe('loaded');
    expect(fetched(seen, 'block.glb')).toBe(2);
    expect(live(session, 'glb:block.glb')).toHaveLength(1);
    expect(node.position.x).toBe(7);
    expect(session.state().entities.filter((e) => e.tag === 'block')).toHaveLength(1);
  });
});

describe('the edge never thrashes (test 2)', () => {
  it('between the near and far distances nothing is let go, and coming back starts the wait again', async () => {
    const seen: string[] = [];
    const clock = { t: 0 };
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(BLOCK), 'block.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession(clock);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);

    // 200 m from the box: beyond where it loads, short of where it is let go.
    const between = -(200 - 20);
    for (let t = 1; t <= 120; t += 10) await standAt(session, clock, 0, between, t, Math.PI);
    expect(status(session, 'block')).toBe('loaded');

    // Out past the far distance and back, twice, each stay shorter than the wait.
    const far = -(30 + RELEASE_DISTANCE_M + 50);
    const short = RELEASE_AFTER_S * 0.7;
    await standAt(session, clock, 0, far, 200, Math.PI);
    await standAt(session, clock, 0, far, 200 + short, Math.PI);
    await standAt(session, clock, 0, between, 200 + short + 1, Math.PI);
    await standAt(session, clock, 0, far, 200 + short + 2, Math.PI);
    await standAt(session, clock, 0, far, 200 + 2 * short + 2, Math.PI);
    expect(status(session, 'block')).toBe('loaded');
    expect(fetched(seen, 'block.glb')).toBe(1);
  });
});

describe('a solid model takes its collision with it (test 3)', () => {
  it('leaves the walkable set when let go, and is back in it on return', async () => {
    const clock = { t: 0 };
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(BLOCK), 'block.glb': new Uint8Array([1, 2, 3]) }, []));
    const session = makeSession(clock);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);
    const walkable = () => session.walkableMeshes().filter((m) => m.name === 'glb:block.glb');
    expect(walkable()).toHaveLength(1);
    expect(walkable()[0]!.checkCollisions).toBe(true);

    const far = -(30 + RELEASE_DISTANCE_M + 50);
    await standAt(session, clock, 0, far, 1, Math.PI);
    await standAt(session, clock, 0, far, 2 + RELEASE_AFTER_S, Math.PI);
    expect(walkable()).toHaveLength(0);

    await standAt(session, clock, 0, 0, 100, 0);
    expect(walkable()).toHaveLength(1);
    expect(walkable()[0]!.checkCollisions).toBe(true);
  });
});

describe('never from under the visitor (test 4)', () => {
  it('a model whose box the visitor stands in is kept, however long and however far its middle', async () => {
    const clock = { t: 0 };
    // A plaza 1 km across: its middle is far, its edge is under the visitor.
    const PLAZA = `<asset tag="plaza" id="plaza" src="plaza.glb">
      <transform><position x="0" y="0" z="0"/></transform>
      <bounds center="0 0 0" size="1000 2 1000"/>
    </asset>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(PLAZA), 'plaza.glb': new Uint8Array([1, 2, 3]) }, []));
    const session = makeSession(clock);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);
    expect(status(session, 'plaza')).toBe('loaded');
    for (let t = 1; t <= 4 * RELEASE_AFTER_S; t += 5) await standAt(session, clock, 0, 480, t, Math.PI);
    expect(status(session, 'plaza')).toBe('loaded');
    expect(live(session, 'glb:plaza.glb')).toHaveLength(1);
  });
});

describe('a lod level out of use lets its models go (test 5)', () => {
  it('disposes the near level’s model after the wait, keeps its entity, and brings it back when near again', async () => {
    const seen: string[] = [];
    const clock = { t: 0 };
    const TOWER = `<lod tag="tower" id="tower">
      <transform><position x="0" y="0" z="30"/></transform>
      <level range="0"><asset tag="tower-near" id="tower-near" src="tower.glb"/></level>
      <level range="60"><primitive tag="tower-far" shape="cube"/></level>
    </lod>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(TOWER), 'tower.glb': new Uint8Array([1, 2, 3]) }, seen));
    const session = makeSession(clock);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);
    expect(live(session, 'glb:tower-near.glb')).toHaveLength(1);

    // 200 m off: the far level is in use; the near one waits, then lets go.
    await standAt(session, clock, 0, -170, 1, Math.PI);
    expect(live(session, 'glb:tower-near.glb')).toHaveLength(1);
    await standAt(session, clock, 0, -170, 2 + RELEASE_AFTER_S, Math.PI);
    expect(live(session, 'glb:tower-near.glb')).toHaveLength(0);
    expect(session.state().entities.some((e) => e.id === 'tower-near')).toBe(true);

    // Near again: the near level is in use and its model is fetched again.
    await standAt(session, clock, 0, 0, 100, 0);
    expect(live(session, 'glb:tower-near.glb')).toHaveLength(1);
    expect(fetched(seen, 'tower.glb')).toBe(2);
    expect(session.state().entities.filter((e) => e.id === 'tower-near')).toHaveLength(1);
  });
});

describe('a model a script has given a body keeps it (test 6)', () => {
  it('a Physical model is never let go, however far and however long', async () => {
    const clock = { t: 0 };
    const GAME = `world.actions.on('probe', function () { Logging.Log('physical=' + Entity.Get('block').SetInteractionState(InteractionState.Physical)); });`;
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'hall/index.veml': veml(BLOCK, '<script src="game.js"/><input-binding input="use" action="probe"/>'), 'game.js': GAME, 'block.glb': new Uint8Array([1, 2, 3]) }, []),
    );
    const session = makeSession(clock, true);
    await session.loadWorld(ROOT_URL);
    await standAt(session, clock, 0, 0, 0);
    expect(status(session, 'block')).toBe('loaded');
    session.coreInput('use', {});
    session.tickScripts(16);
    await new Promise((r) => setTimeout(r, 0));
    session.tickScripts(16);
    expect(session.state().scriptReport.testLog.at(-1)).toBe('physical=true');
    for (let i = 0; i < 20 && session.state().physics.dynamic === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(session.state().physics.dynamic).toBe(1);

    const far = -(30 + RELEASE_DISTANCE_M + 50);
    for (let t = 1; t <= 4 * RELEASE_AFTER_S; t += 5) await standAt(session, clock, 0, far, t, Math.PI);
    expect(status(session, 'block')).toBe('loaded');
    expect(live(session, 'glb:block.glb')).toHaveLength(1);
  });
});
