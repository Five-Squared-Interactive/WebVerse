// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * The default look through the session: what a world that declares no lighting gets, and how a declared look wins.
 *
 *  1  A world with no lights is drawn through the neutral tone curve, set before anything is built in its scene;
 *     its default sun casts shadows, which its floor and crate cast into.
 *  2  A world whose visitors arrive under a roof keeps the default light, and its default sun casts no shadow.
 *  3  A world whose model brings its own sun has no default light at all; the model's sun casts.
 *  4  `hints:view tone` wins: `none` and `aces` are drawn as asked; `agx` is reserved and drawn with the shell's
 *     default curve, and says so; naming a tone declares the world's look; a script's
 *     `ClientHints.Set('view.tone', …)` changes the curve while the world is open.
 *  5  A glb material marked unlit is drawn through no curve; the lit one beside it through the world's.
 *  6  Ambient occlusion is fetched only once the world is entered, where the tier draws it, and follows the tier.
 *  7  A model's lights: its brightest sun casts and a dimmer fill beside it lights without a word; its first spot
 *     light casts too, its second lights without casting, and another model's spot is declined quietly.
 *  8  A world with a look of its own keeps the view it had: a model's sun, or a sky (its sun below the horizon
 *     too), means no curve, no occlusion, the plain rig and environment, and unlit surfaces that still cast.
 *  9  A light that arrives after entry stands the default look down: its rig gives way to the plain rig (the world
 *     stays lit), its sun's shadow slot is freed, and the curve and the occlusion go. An included model's sun casts
 *     with no warning naming the default sun; a lamp added after entry, or a non-casting light an include brings,
 *     leaves the plain rig lighting the rest of the world.
 * 10  The arrival point's cover is judged after entry and again as content arrives: a roof that comes after entry
 *     takes the default sun's shadow away.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { glbWithLight, glbWithLights, readGlbBytes, rewriteGlbJson } from '../helpers/glb';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, DEFAULT_SUN_SHADOW_TAG, type ActiveView, type WorldSession, type WorldSessionOptions } from '../../src/scene/worldSession';
import { DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME } from '../../src/scene/environment/defaultLighting';
import { hasDefaultLook } from '../../src/scene/environment/defaultLook';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { AmbientOcclusionModule } from '../../src/scene/view/ambientOcclusion';

const URL_ = 'https://worlds.example/look/index.veml';

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(extra: Partial<WorldSessionOptions> = {}): WorldSession {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: vi.fn(async () => {
      throw new Error('no sandbox in this test');
    }),
    gltfChunkLoader: () => import('../../src/engine/gltfChunk'),
    ...extra,
  });
}

/** A 4.0 world: a floor and a crate in front of the entry point, and whatever else is asked. */
const world = (opts: { profiles?: string[]; hints?: string; extra?: string } = {}): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>t</title>${(opts.profiles ?? []).map((p) => `<profile>${p}</profile>`).join('')}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/></entry-point>
    <primitive tag="floor" shape="plane" color="#808080"><transform><scale x="40" y="1" z="40"/></transform></primitive>
    <primitive tag="crate" shape="cube" color="#a06030"><transform><position x="2" y="0.5" z="-3"/></transform></primitive>
    ${opts.extra ?? ''}
    ${opts.hints ? `<hints:hints>${opts.hints}</hints:hints>` : ''}
  </environment>
</veml>`;

const serve = (doc: string, files: Record<string, ArrayBuffer> = {}): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [name, body] of Object.entries(files)) {
      if (url.endsWith(name)) return new Response(body, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    }
    return new Response(doc, { status: 200, headers: { 'content-type': 'application/xml' } });
  }) as unknown as typeof fetch;

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
/** The scene's own configuration class, for its curve constants and its setter. */
const ImageProcessingConfiguration = new Scene(new NullEngine()).imageProcessingConfiguration.constructor as unknown as { TONEMAPPING_ACES: number; TONEMAPPING_KHR_PBR_NEUTRAL: number } & { prototype: Scene['imageProcessingConfiguration'] };
type ImageProcessingConfiguration = Scene['imageProcessingConfiguration'];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the default look through the session', () => {
  it('1 — no lights: the neutral curve, set before anything is built, and a default sun that casts', async () => {
    // What happens first while the world loads: its first material, or its curve.
    const order: string[] = [];
    const original = ImageProcessingConfiguration.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(original, 'toneMappingEnabled')!;
    const realAdd = Scene.prototype.addMaterial;
    vi.spyOn(Scene.prototype, 'addMaterial').mockImplementation(function (this: Scene, material) {
      order.push('material');
      return realAdd.call(this, material);
    });
    Object.defineProperty(original, 'toneMappingEnabled', {
      configurable: true,
      get: descriptor.get,
      set(this: ImageProcessingConfiguration, v: boolean) {
        if (v) order.push('curve');
        descriptor.set!.call(this, v);
      },
    });
    try {
      vi.stubGlobal('fetch', serve(world()));
      const session = makeSession();
      order.length = 0;
      await session.loadWorld(URL_);
      const scene = session.active().scene;
      expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
      expect(scene.imageProcessingConfiguration.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL);
      // The curve was set before the first of the world's materials was made, so none is compiled twice.
      expect(order.indexOf('material')).toBeGreaterThan(order.indexOf('curve'));
      expect(order[0]).toBe('curve');
      // The shadow's code arrives behind the world: the report follows once it has.
      await vi.waitFor(() => expect(session.state().shadows.generators.map((g) => g.tag)).toEqual([DEFAULT_SUN_SHADOW_TAG]));
      const sun = scene.getLightByName(DEFAULT_KEY_NAME)!;
      const list = sun.getShadowGenerator()!.getShadowMap()!.renderList!;
      expect(list).toContain(scene.getMeshByName('planemesh:floor') ?? scene.meshes.find((m) => m.name.includes('floor')));
      expect(list.length).toBeGreaterThanOrEqual(2);
    } finally {
      Object.defineProperty(original, 'toneMappingEnabled', descriptor);
    }
  });

  it('2 — arriving under a roof: the default light stays, its sun casts no shadow', async () => {
    const roof = '<primitive tag="roof" shape="cube" color="#707070"><transform><position x="0" y="4" z="4"/><scale x="30" y="0.3" z="30"/></transform></primitive>';
    vi.stubGlobal('fetch', serve(world({ extra: roof })));
    // The shadow's code already here, so a shadow asked for would be made within these few turns.
    await import('../../src/scene/shadowChunk');
    const session = makeSession();
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    expect(scene.getLightByName(DEFAULT_KEY_NAME)).not.toBeNull();
    expect(scene.getLightByName(DEFAULT_HEMISPHERIC_NAME)).not.toBeNull();
    for (let i = 0; i < 10; i++) await settle();
    expect(session.state().shadows.generators).toEqual([]);
    expect(scene.getLightByName(DEFAULT_KEY_NAME)!.getShadowGenerator()).toBeNull();
  });

  it("3 — a model's own sun: no default light at all, and the model's sun casts", async () => {
    vi.stubGlobal(
      'fetch',
      serve(world({ profiles: ['lighting'], extra: '<asset tag="lit" src="lit.glb"><transform><position x="0" y="1" z="-3"/></transform></asset>' }), {
        'lit.glb': glbWithLight({ type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 683 }),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    expect(scene.getLightByName(DEFAULT_KEY_NAME)).toBeNull();
    expect(scene.getLightByName(DEFAULT_HEMISPHERIC_NAME)).toBeNull();
    expect(session.state().shadows.generators.map((g) => g.tag)).toEqual(['Sun']);
  });

  it("4 — the world's tone wins, and a script may change it", async () => {
    const toneOf = async (tone: string) => {
      vi.stubGlobal('fetch', serve(world({ profiles: ['client-hints'], hints: `<hints:view tone="${tone}"/>` })));
      const session = makeSession();
      await session.loadWorld(URL_);
      return { session, config: session.active().scene.imageProcessingConfiguration };
    };
    expect((await toneOf('none')).config.toneMappingEnabled).toBe(false);
    const aces = (await toneOf('aces')).config;
    expect(aces.toneMappingEnabled).toBe(true);
    expect(aces.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_ACES);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { session, config } = await toneOf('agx');
    // AgX is not drawn here: the shell's default curve is, with a warning.
    expect(config.toneMappingEnabled).toBe(true);
    expect(config.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL);
    expect(warn.mock.calls.flat().join(' ')).toContain('veml:client-hints:tone-unavailable');
    // Naming a tone declares the world's look: the rest of the default look stays away.
    expect(hasDefaultLook(session.active().scene)).toBe(false);

    expect(session.hints().set('view.tone', 'none')).toBe(true);
    expect(config.toneMappingEnabled).toBe(false);
    session.hints().set('view.tone', 'neutral');
    expect(config.toneMappingEnabled).toBe(true);
    expect(config.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL);

    // `auto` said outright is no declaration: the default look and its curve.
    const auto = await toneOf('auto');
    expect(auto.config.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL);
    expect(auto.config.toneMappingEnabled).toBe(true);
  });

  it('5 — a glb material marked unlit is drawn through no curve; a lit one through the world curve', async () => {
    const unlit = rewriteGlbJson(readGlbBytes('embedded-light.glb'), (json) => {
      const materials = json['materials'] as Array<Record<string, unknown>>;
      materials[0]!['extensions'] = { KHR_materials_unlit: {} };
      json['extensionsUsed'] = ['KHR_materials_unlit'];
      delete json['extensions'];
      const nodes = json['nodes'] as Array<Record<string, unknown>>;
      json['nodes'] = [nodes[0]];
      json['scenes'] = [{ nodes: [0] }];
    });
    vi.stubGlobal(
      'fetch',
      serve(world({ extra: '<asset tag="painted" src="painted.glb"><transform><position x="0" y="1" z="-3"/></transform></asset><asset tag="lit" src="lit.glb"><transform><position x="2" y="1" z="-3"/></transform></asset>' }), {
        'painted.glb': unlit,
        'lit.glb': rewriteGlbJson(readGlbBytes('embedded-light.glb'), (json) => {
          delete json['extensions'];
          json['extensionsUsed'] = [];
          json['nodes'] = [(json['nodes'] as unknown[])[0]];
          json['scenes'] = [{ nodes: [0] }];
        }),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    await settle();
    const materials = scene.materials.filter((m) => m.name === 'lit-box') as unknown as Array<{ unlit: boolean; imageProcessingConfiguration: ImageProcessingConfiguration }>;
    const painted = materials.find((m) => m.unlit)!;
    const litBox = materials.find((m) => !m.unlit)!;
    expect(painted.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(litBox.imageProcessingConfiguration).toBe(scene.imageProcessingConfiguration);
    expect(litBox.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
  });

  it('6 — ambient occlusion waits for the world to be entered, is drawn only where the tier says, and follows it', async () => {
    let tier = true;
    const made: string[] = [];
    let enteredWhenLoaded: boolean | undefined;
    let session!: WorldSession;
    const loader = vi.fn(async (): Promise<AmbientOcclusionModule> => {
      enteredWhenLoaded = session.state().loaded;
      return { createAmbientOcclusion: () => (made.push('pass'), { dispose: () => void made.push('gone') }) };
    });
    vi.stubGlobal('fetch', serve(world()));
    session = makeSession({ ambientOcclusion: () => tier, ambientOcclusionLoader: loader });
    await session.loadWorld(URL_);
    await vi.waitFor(() => expect(made).toEqual(['pass']));
    expect(loader).toHaveBeenCalledTimes(1);
    expect(enteredWhenLoaded).toBe(true);
    tier = false;
    session.qualityChanged();
    expect(made).toEqual(['pass', 'gone']);

    const never = vi.fn(async (): Promise<AmbientOcclusionModule> => ({ createAmbientOcclusion: () => ({ dispose() {} }) }));
    const low = makeSession({ ambientOcclusion: () => false, ambientOcclusionLoader: never });
    await low.loadWorld(URL_);
    await settle();
    expect(never).not.toHaveBeenCalled();
  });

  it("7 — a model's lights: its brightest sun casts, its fill does not and says nothing; one spot casts, a second is declined quietly", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down: [number, number, number, number] = [-0.7071068, 0, 0, 0.7071068];
    vi.stubGlobal(
      'fetch',
      serve(world({ profiles: ['lighting'], extra: '<asset tag="lights" src="lights.glb"/><asset tag="more" src="more.glb"/>' }), {
        'more.glb': glbWithLights([{ light: { type: 'spot', name: 'Spot C', color: [1, 1, 1], intensity: 20000, spot: { innerConeAngle: 0.3, outerConeAngle: 0.5 } }, rotation: down, translation: [-3, 6, 0] }]),
        'lights.glb': glbWithLights([
          { light: { type: 'directional', name: 'Fill', color: [0.6, 0.7, 1], intensity: 300 }, rotation: down },
          { light: { type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 1500 }, rotation: down },
          { light: { type: 'spot', name: 'Spot A', color: [1, 1, 1], intensity: 20000, spot: { innerConeAngle: 0.3, outerConeAngle: 0.5 } }, rotation: down, translation: [0, 6, 0] },
          { light: { type: 'spot', name: 'Spot B', color: [1, 1, 1], intensity: 20000, spot: { innerConeAngle: 0.3, outerConeAngle: 0.5 } }, rotation: down, translation: [3, 6, 0] },
        ]),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    const shadows = session.state().shadows;
    expect(shadows.generators.filter((g) => g.kind === 'spot')).toHaveLength(1);
    expect(shadows.generators.map((g) => g.tag)).toContain('Sun');
    expect(shadows.generators.map((g) => g.tag)).not.toContain('Fill');
    expect(shadows.generators.map((g) => g.tag)).not.toContain('Spot B');
    // Of the two models' first spots, one casts and the other is declined, quietly: their author cannot act on a warning.
    const spots = [shadows.generators.find((g) => g.kind === 'spot')!.tag, ...shadows.declined.map((d) => d.tag)].sort();
    expect(spots).toEqual(['Spot A', 'Spot C']);
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/Fill|Spot B|Spot C|Spot A/);
  });
});

/** Serves documents and models by the end of their address; a held route waits until it is released. */
function route(routes: Record<string, string | ArrayBuffer | { held: Promise<void>; body: string }>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [suffix, body] of Object.entries(routes)) {
      if (!url.endsWith(suffix)) continue;
      if (body instanceof ArrayBuffer) return new Response(body, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
      if (typeof body === 'string') return new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });
      await body.held;
      return new Response(body.body, { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

const included = (body: string, profiles: string[] = []): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>annex</title>${profiles.map((p) => `<profile>${p}</profile>`).join('')}</metadata>
  <environment>${body}</environment>
</veml>`;
const includeHere = (href: string): string => `<container tag="annex" id="annex"><include href="${href}"/></container>`;
const SUN_GLB = (): ArrayBuffer => glbWithLight({ type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 683 });
const includesSettled = (session: WorldSession): Promise<void> => vi.waitFor(() => expect(session.state().includes.settled).toBe(true), { timeout: 4000 });

describe('a world with a look of its own keeps it', () => {
  it("a model's own sun: no curve, no occlusion, the plain environment, and a surface drawn unlit still casts into the sun's shadow", async () => {
    const painted = rewriteGlbJson(readGlbBytes('embedded-light.glb'), (json) => {
      const materials = json['materials'] as Array<Record<string, unknown>>;
      materials[0]!['extensions'] = { KHR_materials_unlit: {} };
      json['extensionsUsed'] = ['KHR_materials_unlit'];
      delete json['extensions'];
      json['nodes'] = [(json['nodes'] as unknown[])[0]];
      json['scenes'] = [{ nodes: [0] }];
    });
    vi.stubGlobal(
      'fetch',
      serve(world({ profiles: ['lighting'], extra: '<asset tag="lit" src="lit.glb"/><asset tag="painted" src="painted.glb"><transform><position x="0" y="1" z="-3"/></transform></asset>' }), {
        'lit.glb': SUN_GLB(),
        'painted.glb': painted,
      }),
    );
    const occlusion = vi.fn(async (): Promise<AmbientOcclusionModule> => ({ createAmbientOcclusion: () => ({ dispose() {} }) }));
    const session = makeSession({ ambientOcclusion: () => true, ambientOcclusionLoader: occlusion });
    await session.loadWorld(URL_);
    await settle();
    const scene = session.active().scene;
    expect(hasDefaultLook(scene)).toBe(false);
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(occlusion).not.toHaveBeenCalled();
    const sun = scene.getLightByName('Sun')!;
    const unlitMesh = scene.meshes.find((m) => (m.material as unknown as { unlit?: boolean } | null)?.unlit === true)!;
    expect(unlitMesh).toBeDefined();
    session.state(); // the report applies the casters
    expect(sun.getShadowGenerator()!.getShadowMap()!.renderList).toContain(unlitMesh);
  });

  it("a sky of its own, its sun below the horizon: no curve, no occlusion, no shadow-casting sun, and the rig every world had", async () => {
    const skyChunk = async () => ({ createProceduralSky: () => ({ setPickableFalse() {}, setSunDirection() {}, isReady: () => true, dispose() {} }) });
    const doc = world({ profiles: ['sky'], extra: '<sky:sky xmlns:sky="http://www.fivesqd.com/schemas/veml/4.0/profiles/sky"><sky:sun elevation="-10" azimuth="90"/></sky:sky>' });
    vi.stubGlobal('fetch', serve(doc));
    const occlusion = vi.fn(async (): Promise<AmbientOcclusionModule> => ({ createAmbientOcclusion: () => ({ dispose() {} }) }));
    const session = makeSession({ ambientOcclusion: () => true, ambientOcclusionLoader: occlusion, skyChunkLoader: skyChunk as never });
    await session.loadWorld(URL_);
    for (let i = 0; i < 10; i++) await settle();
    const scene = session.active().scene;
    expect(session.active().scene.meshes.length).toBeGreaterThan(0);
    expect(hasDefaultLook(scene)).toBe(false);
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(occlusion).not.toHaveBeenCalled();
    expect(session.state().shadows.generators).toEqual([]);
    const key = scene.getLightByName(DEFAULT_KEY_NAME) as unknown as { intensity: number; direction: { y: number } };
    expect(key.intensity).toBe(0.8);
    expect(key.direction.y).toBeLessThan(0);
    expect((scene.getLightByName(DEFAULT_HEMISPHERIC_NAME) as unknown as { intensity: number }).intensity).toBe(0.7);
  });
});

describe('a light that arrives late stands the default look down', () => {
  it("an included model's sun, after entry: the plain rig replaces the look's, the late sun casts and no warning names the default sun; no curve, no occlusion", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      'fetch',
      route({
        'annex/index.veml': { held, body: included('<asset tag="lamp" src="sun.glb"/>', ['lighting']) },
        'sun.glb': SUN_GLB(),
        'look/index.veml': world({ extra: includeHere('../annex/index.veml') }),
      }),
    );
    const made: string[] = [];
    const occlusion = vi.fn(async (): Promise<AmbientOcclusionModule> => ({ createAmbientOcclusion: () => (made.push('pass'), { dispose: () => void made.push('gone') }) }));
    const session = makeSession({ ambientOcclusion: () => true, ambientOcclusionLoader: occlusion });
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    expect(hasDefaultLook(scene)).toBe(true);
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
    // Entered with the default look: its sun casts, and the occlusion is on.
    await vi.waitFor(() => expect(session.state().shadows.generators.map((g) => g.tag)).toEqual([DEFAULT_SUN_SHADOW_TAG]));
    await vi.waitFor(() => expect(made).toEqual(['pass']));

    release();
    await includesSettled(session);
    await vi.waitFor(() => expect(session.state().shadows.generators.map((g) => g.tag)).toEqual(['Sun']));
    expectPlainRig(scene);
    expect(session.state().shadows.declined).toEqual([]);
    expect(warn.mock.calls.flat().join(' ')).not.toContain(DEFAULT_SUN_SHADOW_TAG);
    expect(hasDefaultLook(scene)).toBe(false);
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(made).toEqual(['pass', 'gone']);
  });

  it('a late sun arriving while the default sun’s shadow is still on its way takes the slot all the same', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      route({
        'annex/index.veml': included('<asset tag="lamp" src="sun.glb"/>', ['lighting']),
        'sun.glb': SUN_GLB(),
        'look/index.veml': world({ extra: includeHere('../annex/index.veml') }),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    await includesSettled(session);
    await vi.waitFor(() => expect(session.state().shadows.generators.map((g) => g.tag)).toEqual(['Sun']));
    expect(session.state().shadows.declined).toEqual([]);
    expect(warn.mock.calls.flat().join(' ')).not.toContain(DEFAULT_SUN_SHADOW_TAG);
  });

  it('a lamp added after entry (as a script adds one): the look stands down, and the plain rig still lights the rest of the world', async () => {
    vi.stubGlobal('fetch', serve(world()));
    const made: string[] = [];
    const occlusion = vi.fn(async (): Promise<AmbientOcclusionModule> => ({ createAmbientOcclusion: () => (made.push('pass'), { dispose: () => void made.push('gone') }) }));
    const session = makeSession({ ambientOcclusion: () => true, ambientOcclusionLoader: occlusion });
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    await vi.waitFor(() => expect(made).toEqual(['pass']));
    // Not offered for shadows: the look hears of it only when the engine announces the light.
    new PointLight('lamp', new Vector3(5, 2, 5), scene);
    await vi.waitFor(() => expect(hasDefaultLook(scene)).toBe(false));
    expectPlainRig(scene);
    expect(scene.lights.map((l) => l.name).sort()).toEqual([DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME, 'lamp'].sort());
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(made).toEqual(['pass', 'gone']);
    await vi.waitFor(() => expect(session.state().shadows.generators).toEqual([]));
  });

  it("an include's lamp that casts nothing: the look stands down, and the plain rig still lights the rest of the world", async () => {
    vi.stubGlobal(
      'fetch',
      route({
        'annex/index.veml': included('<asset tag="lamp" src="lamp.glb"/>', ['lighting']),
        'lamp.glb': glbWithLight({ type: 'point', name: 'Lamp', color: [1, 0.9, 0.7], intensity: 50 }),
        'look/index.veml': world({ extra: includeHere('../annex/index.veml') }),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    await includesSettled(session);
    await vi.waitFor(() => expect(hasDefaultLook(scene)).toBe(false));
    expectPlainRig(scene);
    expect(scene.getLightByName('Lamp')).not.toBeNull();
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
  });
});

/** The plain rig every lightless world has had: a white fill at 0.7 and a white key at 0.8 that casts nothing. */
function expectPlainRig(scene: Scene): void {
  const key = scene.getLightByName(DEFAULT_KEY_NAME) as unknown as { intensity: number; getShadowGenerator(): unknown } | null;
  const fill = scene.getLightByName(DEFAULT_HEMISPHERIC_NAME) as unknown as { intensity: number } | null;
  expect(key?.intensity).toBe(0.8);
  expect(fill?.intensity).toBe(0.7);
  expect(key?.getShadowGenerator()).toBeNull();
}

describe('the arrival point’s cover is judged after entry, and again as content arrives', () => {
  it('a roof that arrives after entry takes the default sun’s shadow away', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const roof = '<primitive tag="roof" shape="cube" color="#707070"><transform><position x="0" y="4" z="4"/><scale x="30" y="0.3" z="30"/></transform></primitive>';
    vi.stubGlobal(
      'fetch',
      route({
        'annex/index.veml': { held, body: included(roof) },
        'look/index.veml': world({ extra: includeHere('../annex/index.veml') }),
      }),
    );
    const session = makeSession();
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    await vi.waitFor(() => expect(session.state().shadows.generators.map((g) => g.tag)).toEqual([DEFAULT_SUN_SHADOW_TAG]));
    release();
    await includesSettled(session);
    scene.render();
    expect(session.state().shadows.generators).toEqual([]);
    expect(scene.getLightByName(DEFAULT_KEY_NAME)).not.toBeNull();
    expect(hasDefaultLook(scene)).toBe(true);
  });
});
