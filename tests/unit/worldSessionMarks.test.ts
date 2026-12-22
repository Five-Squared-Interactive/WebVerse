// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The marks profile through the session (specs/veml/profiles/marks.md):
 *
 *  - a world that declares the profile draws the lines, points and labels
 *    its document places, each going where the entity that carries it goes,
 *    and reports none of them as unknown;
 *  - a world that does not declare it fetches nothing for marks;
 *  - a script in a world that declares it makes a mark carried by one of
 *    its own entities, and leaving the world removes every mark;
 *  - a script in a world that does not declare it is answered null.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { pointsGlb } from '../helpers/pointsGlb';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = (name: string): string => fs.readFileSync(path.resolve(here, '../fixtures/marks-sample', name), 'utf8');

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
  // The session fetches the marks' rules the first time a world asks for them. Fetched once here, so that no test
  // waits for them to be read and built.
  await import('../../src/scene/marks/marks');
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

function routed(routes: Record<string, string | Uint8Array>): typeof fetch {
  return (async (req: RequestInfo | URL) => {
    const url = String(req);
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body as BodyInit, { status: 200 });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

// The sandbox's time budgets are counted on a clock that stands still here, so none of them can run out. They are
// measured on the visitor's clock, and this build of the interpreter is the slow one made for finding faults: the
// sample's script takes longer than its budget to load on it, and how much longer depends on the machine.
const realSandbox = async (): Promise<SandboxModule> => ({
  createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(quickjs, { ...options, now: () => 0 }),
});

function session(o: { sandboxLoader?: () => Promise<SandboxModule>; marksLoader?: () => Promise<Pick<typeof import('../../src/scene/marks/marks'), 'createWorldMarksFor'>> } = {}) {
  const engine = new NullEngine();
  const logs: string[] = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
  const s = createWorldSession({
    engine,
    input,
    noWorld: noWorld(new Scene(engine)),
    htmlHost: { document },
    sandboxLoader: o.sandboxLoader ?? (async () => { throw new Error('no sandbox'); }),
    ...(o.marksLoader ? { marksLoader: o.marksLoader } : {}),
  });
  return { s, engine, logs };
}

const world = (body: string, metadata = '<profile>marks</profile>'): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
  xmlns:marks="http://www.fivesqd.com/schemas/veml/4.0/profiles/marks" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><scale x="20" y="1" z="20"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

const PLACED = `
  <marks:points at-infinity="true" points="0 1 0  1 1 0"/>
  <entity tag="boundary">
    <transform><position x="3" y="0.5" z="7"/></transform>
    <marks:line points="0 0 0  4 0 0  4 0 4" closed="true" width="2" dash="8"/>
    <marks:label text="Corner" point="4 0 4"/>
  </entity>`;

const markMeshes = (scene: Scene) => scene.meshes.filter((m) => m.name.startsWith('mark:'));

/** Waits for what arrives after the world is entered. How long that takes is not what these tests are about. */
const arrives = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 30_000 });

describe('the marks profile through the session', () => {
  it('draws what a document places, each mark going where its entity goes, and reports none as unknown', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(PLACED) }));
    const { s, engine } = session();
    const result = await s.loadWorld('https://w.example/index.veml');
    expect(result.ok).toBe(true);
    const names = (result.ok ? result.report.warnings : []).map((w) => w.name);
    expect(names).not.toContain('veml:2:unknown-element');
    expect(names).not.toContain('veml:10:unsupported-profile');
    const scene = s.active().scene;
    await arrives(() => {
      scene.render();
      expect(markMeshes(scene)).toHaveLength(3);
    });
    // The entity's marks are met as the world is built, and environment's after.
    const [line, label, points] = markMeshes(scene);
    // In environment: the world's own coordinates. On the entity: where the entity stands.
    expect(points!.getWorldMatrix().getTranslation().length()).toBe(0);
    expect(line!.getWorldMatrix().getTranslation().asArray()).toEqual([3, 0.5, 7]);
    expect(label!.getWorldMatrix().getTranslation().asArray()).toEqual([3, 0.5, 7]);
    expect(line!.getTotalVertices()).toBe(12);
    expect(points!.getTotalVertices()).toBe(8);
    // Nothing the visitor walks on or presses.
    for (const m of markMeshes(scene)) expect(m.isPickable).toBe(false);
    s.unloadWorld();
    expect(markMeshes(scene)).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('fetches nothing for marks in a world that does not declare the profile', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(PLACED, '') }));
    const marksLoader = vi.fn(async () => import('../../src/scene/marks/marks'));
    const { s, engine } = session({ marksLoader });
    const result = await s.loadWorld('https://w.example/index.veml');
    expect(result.ok).toBe(true);
    expect((result.ok ? result.report.warnings : []).filter((w) => w.name === 'veml:2:unknown-element')).toHaveLength(3);
    s.active().scene.render();
    expect(marksLoader).not.toHaveBeenCalled();
    expect(markMeshes(s.active().scene)).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('fetches the rules once for a world that declares the profile, even with no mark placed', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('') }));
    const marksLoader = vi.fn(async () => import('../../src/scene/marks/marks'));
    const { s, engine } = session({ marksLoader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(marksLoader).toHaveBeenCalledTimes(1);
    s.active().scene.render();
    expect(markMeshes(s.active().scene)).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('lets a script make a mark carried by one of its entities, change it, and takes every mark away on leaving', async () => {
    const script = `
      var craft = Entity.GetByTag('craft');
      var ahead = Marks.CreateLine({ entity: craft, points: [0, 0, 0, 0, 0, 5], color: new Color(0, 1, 0, 1), width: 2 });
      var name = Marks.CreateLabel({ entity: craft, text: 'Craft' });
      Logging.Log('made:' + (ahead !== null) + ':' + (name !== null) + ':' + ahead.SetPoints([0, 0, 0, 0, 0, 5, 0, 5, 5]));
    `;
    vi.stubGlobal(
      'fetch',
      routed({
        'index.veml': world('<primitive tag="craft" shape="cube"><transform><position x="2" y="1" z="9"/></transform></primitive>', '<profile>marks</profile><script src="a.js"/>'),
        'a.js': script,
      }),
    );
    const { s, engine } = session({ sandboxLoader: realSandbox });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(s.state().scriptReport.testLog).toContain('made:true:true:true');
    const scene = s.active().scene;
    await arrives(() => {
      scene.render();
      expect(markMeshes(scene)).toHaveLength(2);
    });
    const line = markMeshes(scene)[0]!;
    expect(line.getWorldMatrix().getTranslation().asArray()).toEqual([2, 1, 9]);
    expect(line.getTotalVertices()).toBe(8);
    s.unloadWorld();
    expect(markMeshes(scene)).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('answers a script null in a world that does not declare the profile', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('', '<script src="a.js"/>'), 'a.js': `Logging.Log('made:' + Marks.CreateLine({ points: [0, 0, 0, 1, 0, 0] }));` }));
    const marksLoader = vi.fn(async () => import('../../src/scene/marks/marks'));
    const { s, engine } = session({ sandboxLoader: realSandbox, marksLoader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(s.state().scriptReport.testLog).toContain('made:null');
    expect(marksLoader).not.toHaveBeenCalled();
    s.dispose();
    engine.dispose();
  });

  it('runs the sample world: marks from markup, from a file and from a script, changed every frame', async () => {
    // The sample's file of points, smaller here: 500 on a sphere, each with a colour and a size.
    const positions: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < 500; i++) {
      positions.push(Math.cos(i), Math.sin(i * 1.7), Math.sin(i));
      colors.push(1, 0.9, 0.8);
      sizes.push(1 + (i % 5));
    }
    vi.stubGlobal('fetch', routed({ 'index.veml': sample('index.veml'), 'world.js': sample('world.js'), 'stars.glb': pointsGlb({ positions, colors, sizes }) }));
    const { s, engine } = session({ sandboxLoader: realSandbox });
    const result = await s.loadWorld('https://w.example/index.veml');
    expect(result.ok).toBe(true);
    expect((result.ok ? result.report.warnings : []).map((w) => w.name)).not.toContain('veml:2:unknown-element');
    expect(s.state().scriptReport.errors).toEqual([]);
    const scene = s.active().scene;
    // 19 from the document (one of them the file's points) and 6 from the script.
    await arrives(() => {
      scene.render();
      expect(markMeshes(scene)).toHaveLength(25);
    });
    // The file's 500 points arrive after the marks do.
    await arrives(() => {
      scene.render();
      expect(markMeshes(scene).some((m) => m.getTotalVertices() === 500 * 4)).toBe(true);
    });
    // The script flies the craft and draws its path again each frame: 60 pieces behind it.
    const craft = scene.getMeshByName('craft') ?? scene.meshes.find((m) => m.name.includes('craft'))!;
    const before = craft.getAbsolutePosition().clone();
    for (let i = 0; i < 3; i++) {
      s.tickScripts(16, true);
      scene.render();
    }
    expect(s.state().scriptReport.errors).toEqual([]);
    expect(craft.getAbsolutePosition().subtract(before).length()).toBeGreaterThan(0);
    expect(markMeshes(scene).filter((m) => m.getTotalVertices() === 60 * 4)).toHaveLength(2);
    // The mark the far site carries stands 7,000 km out, where its entity is.
    expect(markMeshes(scene).some((m) => m.getWorldMatrix().getTranslation().x === 7_000_000)).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it('makes nothing for a world that was left before its marks\' rules arrived', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(PLACED) }));
    let arrive!: () => void;
    const created: string[] = [];
    const marksLoader = async () => {
      await new Promise<void>((resolve) => (arrive = resolve));
      const real = await import('../../src/scene/marks/marks');
      return {
        createWorldMarksFor: (w: Parameters<typeof real.createWorldMarksFor>[0]) => {
          created.push(w.worldUrl);
          return real.createWorldMarksFor(w);
        },
      };
    };
    const { s, engine } = session({ marksLoader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    await arrives(() => expect(arrive).toBeDefined());
    s.unloadWorld();
    arrive();
    await new Promise((r) => setTimeout(r, 20));
    expect(created).toEqual([]);
    s.dispose();
    engine.dispose();
  });

  it('enters the world with no marks where their rules fail to load', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(PLACED) }));
    const { s, engine, logs } = session({ marksLoader: async () => Promise.reject(new Error('offline')) });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    await arrives(() => expect(logs.some((m) => m.includes('marks') && m.includes('failed to load'))).toBe(true));
    s.active().scene.render();
    expect(markMeshes(s.active().scene)).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });
});
