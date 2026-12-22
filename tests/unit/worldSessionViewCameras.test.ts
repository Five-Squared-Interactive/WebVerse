// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The view and a world's own cameras through the session:
 *
 *  - a world that says nothing keeps today's camera: 5 cm near, the engine's
 *    far and field of view, the depth buffer the usual way round, the tier's
 *    shadow distance, and no cameras code fetched;
 *  - hints:view sets the planes, the field of view and the shadow reach, a
 *    script's ClientHints.Set changes them live, and leaving the world gives
 *    the engine its depth buffer back;
 *  - a reach never turns on shadows the tier draws none of;
 *  - the BoneStar world (one unit to 100 km), with its real script: the craft
 *    is drawn from 1 m, the Moon at 3844 units is inside the far plane, and
 *    the instrument camera's picture is on the console;
 *  - a world's camera may not use an entity an include brought, and
 *    PostMessage reaches an html entity's own page only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { CAMERA_NEAR_PLANE_M, createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, PeopleScriptHost, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { DEFAULT_FAR, DEFAULT_FOV_RAD } from '../../src/scene/view/viewCamera';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { buildWorld } from '../../src/scene/buildWorld';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { glbWithLight } from '../helpers/glb';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => fs.readFileSync(path.resolve(here, '../fixtures', name), 'utf8');

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

function noWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  return { scene, camera, controller: createFirstPersonController(scene, camera, input, Vector3.Zero(), () => []) };
}

function routed(routes: Record<string, string | ArrayBuffer>): typeof fetch {
  return (async (req: RequestInfo | URL) => {
    const url = String(req);
    for (const [suffix, body] of Object.entries(routes)) {
      if (!url.endsWith(suffix)) continue;
      return typeof body === 'string'
        ? new Response(body, { status: 200 })
        : new Response(body, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

/** The hosts the session hands the sandbox, captured; the script itself is not run. */
function capturingSandbox() {
  const captured: { options?: SandboxOptions } = {};
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions) => {
      captured.options = options;
      return { runScript: () => null, evaluate: () => ({ ok: true, value: null }), dispatch: () => null, expose: () => {}, deferResume: () => {}, tick: () => {}, dispose: () => {} };
    },
  };
  return { captured, loader: async () => module };
}

/** The real sandbox, running the world's own scripts. */
const realSandbox = async (): Promise<SandboxModule> => ({ createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(quickjs, options ?? {}) });

function session(o: { engineKind?: string; sandboxLoader?: () => Promise<SandboxModule>; detail?: { distance: number; cascades: number; minCasterRadius: number } } = {}) {
  const engine = new NullEngine();
  const s = createWorldSession({
    engine,
    input,
    noWorld: noWorld(new Scene(engine)),
    htmlHost: { document },
    sandboxLoader: o.sandboxLoader ?? (async () => { throw new Error('no sandbox'); }),
    ...(o.engineKind ? { engineKind: o.engineKind } : {}),
    gltfChunkLoader: () => import('../../src/engine/gltfChunk'),
    shadowDetail: () => o.detail ?? { distance: 100, cascades: 3, minCasterRadius: 0 },
  });
  return { s, engine };
}

const world = (view: string, extra = '', metadata = ''): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
  xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>t</title><profile>client-hints</profile>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
    ${view ? `<hints:hints><hints:view ${view}/></hints:hints>` : ''}
    <primitive tag="floor" shape="plane"><transform><scale x="20" y="1" z="20"/></transform></primitive>
    ${extra}
  </environment>
</veml>`;

/** A sun carried in a glb, which casts under the lighting profile. */
const SUN = '<asset tag="lit-glb" src="lit.glb"><transform><position x="0" y="1" z="-3"/></transform></asset>';
const LIT = '<profile>lighting</profile>';
const sunGlb = (): ArrayBuffer => glbWithLight({ type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 683 });

describe('the main view through the session', () => {
  it('takes hints:view in a world with no script at all: the planes, the lens and the shadow reach are markup', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('near="0.001" far="50000" fov="30" shadow-reach="0.02"', SUN, LIT), 'lit.glb': sunGlb() }));
    const sandboxLoader = vi.fn(async (): Promise<SandboxModule> => {
      throw new Error('a world without scripts never loads the script engine');
    });
    const { s, engine } = session({ engineKind: 'webgpu', sandboxLoader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    const cam = s.active().camera;
    expect(cam.minZ).toBe(0.001);
    expect(cam.maxZ).toBe(50000);
    expect(cam.fov).toBeCloseTo(Math.PI / 6, 12);
    expect(engine.useReverseDepthBuffer).toBe(true);
    await vi.waitFor(() => expect(s.state().shadows.generators.length).toBeGreaterThan(0));
    s.qualityChanged();
    expect(s.state().shadows.reach).toBe(0.02);
    expect(sandboxLoader).not.toHaveBeenCalled();
    s.dispose();
    engine.dispose();
  });

  it('keeps the camera as it was for a world that says nothing, and fetches no cameras code', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('') }));
    const { s, engine } = session({ engineKind: 'webgpu' });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    const cam = s.active().camera;
    expect(cam.minZ).toBe(CAMERA_NEAR_PLANE_M);
    expect(cam.maxZ).toBe(DEFAULT_FAR);
    expect(cam.fov).toBe(DEFAULT_FOV_RAD);
    expect(engine.useReverseDepthBuffer).toBe(false);
    s.active().scene.render();
    expect(s.active().scene.activeCameras ?? []).toHaveLength(0);
    expect(s.active().scene.customRenderTargets).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('takes hints:view, changes live with ClientHints.Set, and gives the depth buffer back on leaving', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('near="0.001" far="50000" fov="30"', '', '<script src="a.js"/>'), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ engineKind: 'webgpu', sandboxLoader: loader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    const cam = s.active().camera;
    expect(cam.minZ).toBe(0.001);
    expect(cam.maxZ).toBe(50000);
    expect(cam.fov).toBeCloseTo(Math.PI / 6, 12);
    expect(engine.useReverseDepthBuffer).toBe(true);
    const people = captured.options!.peopleHost as PeopleScriptHost;
    expect(people.hintsSet('view.fov', '10')).toBe(true);
    expect(cam.fov).toBeCloseTo((10 * Math.PI) / 180, 12);
    expect((captured.options!.entityApi as EntityApiHost).cameraGetFieldOfView!()).toBeCloseTo(10, 9);
    s.unloadWorld();
    expect(engine.useReverseDepthBuffer).toBe(false);
    s.dispose();
    engine.dispose();
  });

  it("turns reversed depth on before the world's first mesh exists, so nothing that keeps its own depth sees it switch", async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('near="0.001" far="50000"') }));
    const { s, engine } = session({ engineKind: 'webgpu' });
    const atFirstMesh: boolean[] = [];
    const addMesh = Scene.prototype.addMesh;
    vi.spyOn(Scene.prototype, 'addMesh').mockImplementation(function (this: Scene, ...args) {
      atFirstMesh.push(engine.useReverseDepthBuffer);
      return addMesh.apply(this, args);
    });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(atFirstMesh.length).toBeGreaterThan(0);
    expect(atFirstMesh.every((on) => on)).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it('never switches the depth buffer while a world runs: a plane set later keeps the buffer the world began with', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('', '', '<script src="a.js"/>'), 'a.js': '1;' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ engineKind: 'webgpu', sandboxLoader: loader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(engine.useReverseDepthBuffer).toBe(false);
    const people = captured.options!.peopleHost as PeopleScriptHost;
    expect(people.hintsSet('view.near', '0.00001')).toBe(true);
    expect(engine.useReverseDepthBuffer).toBe(false);
    // The fixed-point buffer holds 10^6: near rises to the default far over that.
    expect(s.active().camera.minZ).toBeCloseTo(0.01, 12);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('veml:client-hints:clip-adjusted'))).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it("draws the world's shadows as far as it asks, and none where the tier draws none", async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('shadow-reach="0.02"', SUN, LIT), 'lit.glb': sunGlb() }));
    const lit = session();
    await lit.s.loadWorld('https://w.example/index.veml');
    await vi.waitFor(() => expect(lit.s.state().shadows.generators.length).toBeGreaterThan(0));
    lit.s.qualityChanged();
    expect(lit.s.state().shadows.reach).toBe(0.02);
    lit.s.dispose();
    lit.engine.dispose();

    vi.stubGlobal('fetch', routed({ 'index.veml': world('', SUN, LIT), 'lit.glb': sunGlb() }));
    const plain = session();
    await plain.s.loadWorld('https://w.example/index.veml');
    await vi.waitFor(() => expect(plain.s.state().shadows.generators.length).toBeGreaterThan(0));
    plain.s.qualityChanged();
    expect(plain.s.state().shadows.reach).toBe(100);
    plain.s.dispose();
    plain.engine.dispose();

    vi.stubGlobal('fetch', routed({ 'index.veml': world('shadow-reach="500"', SUN, LIT), 'lit.glb': sunGlb() }));
    const off = session({ detail: { distance: 0, cascades: 0, minCasterRadius: 0 } });
    await off.s.loadWorld('https://w.example/index.veml');
    off.s.qualityChanged();
    expect(off.s.state().shadows.reach ?? 0).toBe(0);
    off.s.dispose();
    off.engine.dispose();
  });

  it('draws a panorama sky before the world and leaves the depth alone, so a world that reaches past the sky is in front of it', async () => {
    // A planet 40,000 units off under a far plane of 50,000, with a picture for a sky.
    const planet = '<primitive tag="planet" shape="sphere"><transform><position x="0" y="10000" z="-40000"/><scale x="12000" y="12000" z="12000"/></transform></primitive>';
    vi.stubGlobal('fetch', routed({ 'index.veml': world('near="0.1" far="50000"', `<background panorama="sky.png"/>${planet}`), 'sky.png': new ArrayBuffer(8) }));
    const { s, engine } = session({ engineKind: 'webgpu' });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    const { scene, camera } = s.active();
    expect(camera.maxZ).toBe(50000);
    await vi.waitFor(() => expect(scene.getMeshByName('panoramaDome_mesh')).not.toBeNull());
    const sky = scene.getMeshByName('panoramaDome_mesh')!;
    const far = scene.meshes.find((m) => m.getTotalVertices() > 0 && m !== sky && Math.abs(m.getAbsolutePosition().z + 40000) < 1)!;
    expect(far, 'the planet is built').toBeDefined();
    // The order things are drawn in, as the engine draws them. The planet is drawn whichever way the visitor faces.
    far.alwaysSelectAsActiveMesh = true;
    const drawn: string[] = [];
    for (const m of [sky, far]) (m as Mesh).onBeforeRenderObservable.add(() => void drawn.push(m === sky ? 'sky' : 'planet'));
    scene.render();
    // The sky stands nearer than the planet, in the same group. Drawn after the planet it would be drawn over it;
    // drawn first but writing its depth, the planet would be behind it.
    sky.computeWorldMatrix(true);
    const e = sky.getBoundingInfo().boundingBox.extendSizeWorld;
    expect(Math.max(e.x, e.y, e.z)).toBeLessThan(40000 - 6000);
    expect(sky.renderingGroupId).toBe(far.renderingGroupId);
    expect(drawn).toEqual(['sky', 'planet']);
    expect(sky.material!.disableDepthWrite).toBe(true);
    s.dispose();
    engine.dispose();
  });
});

describe('the BoneStar world, one unit to 100 km', () => {
  const routes = { 'index.veml': fixture('bonestar-scale-world.veml'), 'bonestar-instrument.js': fixture('bonestar-instrument.js') };

  it('draws the craft from 1 m and the Moon inside the far plane, with its instrument picture on the console', async () => {
    vi.stubGlobal('fetch', routed(routes));
    const { s, engine } = session({ engineKind: 'webgpu', sandboxLoader: realSandbox });
    expect((await s.loadWorld('https://bonestar.example/index.veml')).ok).toBe(true);
    const { camera, scene } = s.active();
    expect(camera.minZ).toBe(0.00001);
    expect(camera.maxZ).toBe(10000);
    expect(engine.useReverseDepthBuffer).toBe(true);
    // The Moon's far side is 3844 + 17.37 units from Earth's center; the visitor stands near it.
    expect(3844 + 17.37).toBeLessThan(camera.maxZ);
    // The 10 m craft, 50 m away, is past the near plane; at the old 5 cm near plane (5 km) it would be cut away.
    expect(0.0005).toBeGreaterThan(camera.minZ);
    expect(0.0005).toBeLessThan(CAMERA_NEAR_PLANE_M);
    // The instrument camera's code arrives, then its picture is on the console.
    await vi.waitFor(() => {
      scene.render();
      expect(scene.customRenderTargets).toHaveLength(1);
    });
    const screen = scene.meshes.find((m) => m.name.includes('console-screen'))!;
    expect((screen.material as StandardMaterial).emissiveTexture).toBe(scene.customRenderTargets[0]);
    s.dispose();
    engine.dispose();
  });

  it('raises the near plane on an engine whose depth cannot hold the ratio, and says so', async () => {
    vi.stubGlobal('fetch', routed(routes));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { s, engine } = session({ engineKind: 'webgl2' });
    await s.loadWorld('https://bonestar.example/index.veml');
    expect(s.active().camera.minZ).toBeCloseTo(0.01, 12);
    expect(engine.useReverseDepthBuffer).toBe(false);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('veml:client-hints:clip-adjusted'))).toBe(true);
    s.dispose();
    engine.dispose();
  });
});

describe('what a script may use', () => {
  it('marks what an include brought, so a world camera cannot take it for its own', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const registry = createEntityRegistry();
    const doc = parseWorld40Xml(world('', '<primitive tag="sign" shape="cube"/>'), 'https://w.example/index.veml');
    expect(doc.ok).toBe(true);
    if (!doc.ok) return;
    await buildWorld(doc.document, scene, registry, { rootEntities: doc.document.environment.entities, included: true });
    const sign = registry.all().find((e) => e.tag === 'sign')!;
    expect(sign.included).toBe(true);
    // Built under a node of the root world's own (its prototypes, placements and lod levels are), it stays its own.
    const own = createEntityRegistry();
    await buildWorld(doc.document, scene, own, { rootEntities: doc.document.environment.entities });
    expect(own.all().find((e) => e.tag === 'sign')!.included).toBeUndefined();
    engine.dispose();
  });

  it("lets a world camera and PostMessage use the root world's own prototype instance", async () => {
    // A prototype fetched from its own file is composed after arrival, built under the instance's node like an
    // include's entities are, and is still the root world's own.
    const metadata = '<script src="a.js"/><prototype name="screen-panel" href="panel.vemlp"/>';
    const vemlp = `<prototype xmlns="http://www.fivesqd.com/schemas/veml/4.0"><template><entity tag="panel"><primitive tag="screen" shape="plane"/></entity></template></prototype>`;
    vi.stubGlobal(
      'fetch',
      routed({ 'index.veml': world('', '<container tag="cockpit"><instance prototype="screen-panel"/></container>', metadata), 'a.js': '1;', 'panel.vemlp': vemlp }),
    );
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    await vi.waitFor(() => expect(api.getByTag('screen')).toBeTruthy());
    const screen = api.getByTag('screen')!;
    const cam = api.worldCameraCreate!({})!;
    expect(api.worldCameraCall!(cam, 'showOnEntity', [screen, {}])).toBe(true);
    expect(api.worldCameraCall!(cam, 'attachToEntity', [screen, null, null])).toBe(true);
    // The root world's scripts draw on the visitor's view.
    expect(api.worldCameraCall!(cam, 'showInViewport', [0, 0, 0.5, 0.5])).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it("sends PostMessage to the entity's own page, and refuses a message over the bound", async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('', '<html tag="panel" url="https://panel.example/"/>', '<script src="a.js"/>'), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    const frame = document.querySelector('iframe[data-webverse-html-surface="panel"]') as HTMLIFrameElement;
    expect(frame).not.toBeNull();
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    const id = api.getByTag('panel')!;
    // Before the page's own load the frame holds its blank start page: nothing is sent.
    expect(api.htmlPostMessage!(id, { picked: 'moon' })).toBe(false);
    frame.dispatchEvent(new Event('load'));
    expect(api.htmlPostMessage!(id, { picked: 'moon' })).toBe(true);
    expect(post).toHaveBeenCalledWith({ picked: 'moon' }, '*');
    expect(api.htmlPostMessage!(id, 'x'.repeat(70_000))).toBe(false);
    expect(api.htmlPostMessage!(api.getByTag('floor')!, { picked: 'moon' })).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    s.dispose();
    engine.dispose();
  });
});
