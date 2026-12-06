// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * Shadows and colour temperature through the session: a declared light with
 * cast-shadows gets a generator the world's meshes cast into, the session
 * reports it, and the map size is the client's setting.
 *
 *  1  A directional and a spot light with cast-shadows each get a generator;
 *     the floor and the crate are in both render lists and receive shadows;
 *     a second directional light is declined and named; a point light is
 *     declined. The 2700 K sun is warm.
 *  2  The map size follows the session's setting, capped at the ceiling.
 *  3  A world with no cast-shadows light has no generator at all.
 *  4  Unloading leaves nothing: the report is empty again.
 *  5  Under the lighting profile, a directional light carried by a glb casts
 *     shadows without being asked (glTF has no flag to ask with); a point
 *     light carried by a glb does not, and is not reported either way.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { glbWithLight } from '../helpers/glb';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const URL_ = 'https://worlds.example/lit/index.veml';

const entity = (type: string, tag: string, inner: string, pos = '0 0 0'): string => {
  const [x, y, z] = pos.split(' ');
  return `<entity xsi:type="${type}" tag="${tag}">
    <transform xsi:type="scaletransform">
      <position x="${x}" y="${y}" z="${z}"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
    </transform>${inner}</entity>`;
};

const WORLD = (lights: string): string => `<?xml version="1.0"?><veml><environment>
  ${entity('planemesh', 'floor', '<color>#303030ff</color>').replace('<scale x="1" y="1" z="1">', '<scale x="40" y="1" z="40">')}
  ${entity('cubemesh', 'crate', '<color>#a06030ff</color>', '2 0.5 -3')}
  ${lights}
</environment></veml>`;

const SHADOWED = WORLD(
  entity('light', 'sun', '<light-type>directional</light-type><cast-shadows>true</cast-shadows><temperature>2700</temperature>', '0 10 0') +
    entity('light', 'moon', '<light-type>directional</light-type><cast-shadows>true</cast-shadows>', '0 10 0') +
    entity('light', 'lamp', '<light-type>spot</light-type><cast-shadows>true</cast-shadows><spot-angle>50</spot-angle>', '-3 5 -3') +
    entity('light', 'bulb', '<light-type>point</light-type><cast-shadows>true</cast-shadows>', '3 2 3'),
);
const PLAIN = WORLD(entity('light', 'sun', '<light-type>directional</light-type>', '0 10 0'));

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(shadowMapSize?: number): WorldSession {
  const engine = new NullEngine();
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
    // The real glTF chunk, for the world whose light rides in its glb.
    gltfChunkLoader: () => import('../../src/engine/gltfChunk'),
    ...(shadowMapSize === undefined ? {} : { shadowMapSize: () => shadowMapSize }),
  });
}

const serve = (body: string): typeof fetch =>
  (async () => new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } })) as unknown as typeof fetch;

/** A 4.0 world under the lighting profile whose only light is the glb's. */
const LIT_BY_GLB = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title><profile>lighting</profile></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><scale x="40" y="1" z="40"/></transform></primitive>
    <asset tag="lit-glb" src="lit.glb"><transform><position x="0" y="1" z="-3"/></transform></asset>
  </environment>
</veml>`;

const serveGlbWorld = (glb: ArrayBuffer): typeof fetch =>
  (async (input: RequestInfo | URL) =>
    String(input).endsWith('lit.glb')
      ? new Response(glb, { status: 200, headers: { 'content-type': 'model/gltf-binary' } })
      : new Response(LIT_BY_GLB, { status: 200, headers: { 'content-type': 'application/xml' } })) as unknown as typeof fetch;

/** A world with two glb assets, each carrying its own sun, loading together. */
const LIT_BY_TWO_GLBS = LIT_BY_GLB.replace(
  '<asset tag="lit-glb" src="lit.glb"><transform><position x="0" y="1" z="-3"/></transform></asset>',
  '<asset tag="lit-a" src="lit-a.glb"><transform><position x="-2" y="1" z="-3"/></transform></asset>' +
    '<asset tag="lit-b" src="lit-b.glb"><transform><position x="2" y="1" z="-3"/></transform></asset>',
);
const serveTwoGlbWorld = (a: ArrayBuffer, b: ArrayBuffer): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('lit-a.glb')) return new Response(a, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    if (url.endsWith('lit-b.glb')) return new Response(b, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    return new Response(LIT_BY_TWO_GLBS, { status: 200, headers: { 'content-type': 'application/xml' } });
  }) as unknown as typeof fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shadows through the session', () => {
  it('1 — cast-shadows lights get generators the world meshes cast into; extras are declined and named', async () => {
    vi.stubGlobal('fetch', serve(SHADOWED));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const session = makeSession();
    await session.loadWorld(URL_);

    const shadows = session.state().shadows;
    expect(shadows.generators.map((g) => g.tag)).toEqual(['sun', 'lamp']);
    expect(shadows.generators.map((g) => g.casters)).toEqual([2, 2]);
    expect(shadows.generators[1]!.kind).toBe('spot');
    expect(shadows.declined.map((d) => d.tag)).toEqual(['moon', 'bulb']);
    expect(shadows.declined[0]!.reason).toContain('sun');

    const scene = session.active().scene;
    const sun = scene.getLightByName('light:sun')!;
    const lamp = scene.getLightByName('light:lamp')!;
    const floor = scene.getMeshByName('planemesh:floor')!;
    const crate = scene.getMeshByName('cubemesh:crate')!;
    for (const light of [sun, lamp]) {
      const list = light.getShadowGenerator()!.getShadowMap()!.renderList!;
      expect(list).toContain(floor);
      expect(list).toContain(crate);
    }
    expect(floor.receiveShadows).toBe(true);
    expect(crate.receiveShadows).toBe(true);
    expect(scene.getLightByName('light:moon')!.getShadowGenerator()).toBeNull();
    expect(scene.getLightByName('light:bulb')!.getShadowGenerator()).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("'moon'"));
    // 2700 K: the sun is warm even though no colour was authored.
    expect(sun.diffuse.r / sun.diffuse.b).toBeGreaterThan(2.5);
  });

  it('2 — the map size is the client setting, capped', async () => {
    vi.stubGlobal('fetch', serve(SHADOWED));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const small = makeSession(512);
    await small.loadWorld(URL_);
    expect(small.state().shadows.mapSize).toBe(512);
    expect((small.active().scene.getLightByName('light:sun')!.getShadowGenerator() as ShadowGenerator).mapSize).toBe(512);

    const huge = makeSession(8192);
    await huge.loadWorld(URL_);
    expect(huge.state().shadows.mapSize).toBe(2048);
  });

  it('3 — no cast-shadows light, no generator', async () => {
    vi.stubGlobal('fetch', serve(PLAIN));
    const session = makeSession();
    await session.loadWorld(URL_);
    expect(session.state().shadows.generators).toEqual([]);
    expect(session.state().shadows.declined).toEqual([]);
    expect(session.active().scene.lights.every((l) => l.getShadowGenerator() === null)).toBe(true);
  });

  it('4 — unloading empties the report', async () => {
    vi.stubGlobal('fetch', serve(SHADOWED));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const session = makeSession();
    await session.loadWorld(URL_);
    expect(session.state().shadows.generators).toHaveLength(2);
    await session.unloadWorld();
    expect(session.state().shadows).toEqual({ mapSize: 1024, generators: [], declined: [] });
  });
  it("5 — a glb's directional light casts by default under the lighting profile; its point light does not", async () => {
    vi.stubGlobal('fetch', serveGlbWorld(glbWithLight({ type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 683 })));
    const sunlit = makeSession();
    await sunlit.loadWorld(URL_);
    expect(sunlit.state().entities.find((e) => e.tag === 'lit-glb')?.status).toBe('loaded');
    const shadows = sunlit.state().shadows;
    expect(shadows.generators.map((g) => g.tag)).toEqual(['Sun']);
    expect(shadows.declined).toEqual([]);
    // The floor and the glb's own mesh cast into the sun's generator.
    const sun = sunlit.active().scene.lights.find((l) => l.getShadowGenerator() !== null)!;
    const list = sun.getShadowGenerator()!.getShadowMap()!.renderList!;
    expect(list).toContain(sunlit.active().scene.getMeshByName('planemesh:floor'));
    expect(shadows.generators[0]!.casters).toBeGreaterThanOrEqual(2);

    vi.stubGlobal('fetch', serveGlbWorld(glbWithLight({ type: 'point', name: 'Bulb', color: [1, 1, 1], intensity: 100 })));
    const bulbLit = makeSession();
    await bulbLit.loadWorld(URL_);
    expect(bulbLit.state().entities.find((e) => e.tag === 'lit-glb')?.status).toBe('loaded');
    expect(bulbLit.state().shadows).toEqual({ mapSize: 1024, generators: [], declined: [] });
  });
  it('6 — two glbs each carrying a sun, loading together, make one generator; the second sun is declined', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      serveTwoGlbWorld(
        glbWithLight({ type: 'directional', name: 'SunA', color: [1, 1, 1], intensity: 683 }),
        glbWithLight({ type: 'directional', name: 'SunB', color: [1, 1, 1], intensity: 683 }),
      ),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    expect(session.state().entities.filter((e) => e.type === 'asset' || e.type === 'mesh').map((e) => e.status)).toEqual(['loaded', 'loaded']);
    const shadows = session.state().shadows;
    expect(shadows.generators).toHaveLength(1);
    expect(shadows.declined).toHaveLength(1);
    expect(new Set([shadows.generators[0]!.tag, shadows.declined[0]!.tag])).toEqual(new Set(['SunA', 'SunB']));
    expect(shadows.declined[0]!.reason).toContain(shadows.generators[0]!.tag);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`'${shadows.declined[0]!.tag}'`));
  });
});
