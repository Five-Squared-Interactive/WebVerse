// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The look of the view, for any world (client-hints profile, `hints:view`):
 * the exposure, the bloom, the sun's flare and the colour grade a world asks
 * for. A world that asks for none is drawn as it always was and fetches
 * nothing. On a planet the planet's own attribute decides where it is set,
 * and the world's `hints:view` where it is not.
 */
import { describe, expect, it } from 'vitest';
import { createClientHints, HINT_DEFAULTS, validateHint } from '../../src/hints/clientHints';
import { lookHint, VIEW_LOOK_HINTS } from '../../src/veml/clientHintsVocabulary';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { createViewLook, viewAsk, type ViewLookOptions } from '../../src/scene/view/viewLook';

const WORLD_URL = 'https://worlds.example/w/lobby/index.veml';
const reader = (values: Record<string, string>) => (name: string) => values[name] ?? (HINT_DEFAULTS as Record<string, string>)[name];

describe('hints:view in the vocabulary', () => {
  it('names the eight settings, each left to the shell by default', () => {
    expect([...VIEW_LOOK_HINTS]).toEqual(['exposure', 'adaptation-speed', 'exposure-min', 'exposure-max', 'bloom', 'sun-flare', 'sunbeams', 'grade']);
    for (const k of VIEW_LOOK_HINTS) expect((HINT_DEFAULTS as Record<string, string>)[`view.${k}`], k).toBe('auto');
  });

  it('reads the exposure as a number, `adapt`, or `auto`, clamping a number out of range', () => {
    expect(validateHint('view.exposure', '1.6')).toEqual({ ok: true, value: '1.6' });
    expect(validateHint('view.exposure', 'adapt')).toEqual({ ok: true, value: 'adapt' });
    expect(validateHint('view.exposure', 'auto')).toEqual({ ok: true, value: 'auto' });
    expect(validateHint('view.exposure', '20')).toEqual({ ok: true, value: '8', reason: 'out-of-range' });
    expect(validateHint('view.exposure', 'bright')).toMatchObject({ ok: false, reason: 'unknown-value' });
    // `adapt` is this element's word: a planet's `auto` already adapts.
    expect(validateHint('planet.exposure', 'adapt')).toMatchObject({ ok: false, reason: 'unknown-value' });
  });

  it('reads bloom and the flare as strengths, the speed and the limits as the planet reads them, and the grade as an address', () => {
    for (const n of ['view.bloom', 'view.sun-flare']) {
      expect(validateHint(n, '0.5'), n).toEqual({ ok: true, value: '0.5' });
      expect(validateHint(n, '2'), n).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
      expect(validateHint(n, 'none'), n).toEqual({ ok: true, value: 'none' });
    }
    expect(validateHint('view.adaptation-speed', '20')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('view.exposure-min', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('view.exposure-max', '3')).toEqual({ ok: true, value: '3' });
    expect(validateHint('view.grade', 'looks/warm.cube')).toEqual({ ok: true, value: 'looks/warm.cube' });
  });

  it('a script sets them as it sets any hint', () => {
    const hints = createClientHints();
    expect(hints.set('view.bloom', '0.7')).toBe(true);
    expect(hints.get('view.bloom')).toBe('0.7');
  });
});

describe('hints:view in the 4.0 parser', () => {
  const world = (body: string) => `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>Lobby</title><profile>client-hints</profile></metadata>
  <environment><background panorama="sky.hdr"/>${body}</environment>
</veml>`;

  it('carries what the world set and never calls the element unknown', () => {
    const r = parseWorld40Xml(world('<hints:hints><hints:view exposure="1.4" bloom="0.6" sun-flare="0.5" grade="looks/warm.cube"/></hints:hints>'), WORLD_URL);
    if (!r.ok) throw new Error('did not parse');
    expect(r.document.environment.clientHints).toEqual({ 'view.exposure': '1.4', 'view.bloom': '0.6', 'view.sun-flare': '0.5', 'view.grade': 'looks/warm.cube' });
    expect(r.report.warnings.map((w) => w.name)).toEqual([]);
  });

  it('clamps a number out of range and warns, and warns about an attribute it does not know', () => {
    const r = parseWorld40Xml(world('<hints:hints><hints:view bloom="3" shimmer="1"/></hints:hints>'), WORLD_URL);
    if (!r.ok) throw new Error('did not parse');
    expect(r.document.environment.clientHints).toEqual({ 'view.bloom': '1' });
    expect(r.report.warnings.map((w) => w.name).sort()).toEqual(['veml:client-hints:out-of-range', 'veml:client-hints:unknown-attribute']);
  });
});

describe('a planet reads the world’s hints:view where its own attribute says nothing', () => {
  it('the planet’s own value wins; left at auto, the view’s is read', () => {
    const get = reader({ 'planet.bloom': '0.2', 'view.bloom': '0.9', 'view.sun-flare': 'none', 'view.grade': 'looks/warm.cube' });
    expect(lookHint(get, 'planet.bloom')).toBe('0.2');
    expect(lookHint(get, 'planet.sun-flare')).toBe('none');
    expect(lookHint(get, 'planet.grade')).toBe('looks/warm.cube');
  });

  it('a world that sets no hints:view leaves every planet as it was', () => {
    const get = reader({ 'planet.exposure': '1.2' });
    for (const k of VIEW_LOOK_HINTS) expect(lookHint(get, `planet.${k}`), k).toBe(get(`planet.${k}`));
  });

  it('`adapt` reaches a planet as its own `auto`, which adapts; a number fixes it', () => {
    expect(lookHint(reader({ 'view.exposure': 'adapt' }), 'planet.exposure')).toBe('auto');
    expect(lookHint(reader({ 'view.exposure': '1.5' }), 'planet.exposure')).toBe('1.5');
  });

  it('touches no other hint', () => {
    const get = reader({ 'planet.zoom': 'on', 'view.bloom': '1' });
    expect(lookHint(get, 'planet.zoom')).toBe('on');
    expect(lookHint(get, 'planet.clouds')).toBe('auto');
    expect(lookHint(get, 'people.labels')).toBe(get('people.labels'));
  });
});

describe('what an ordinary world’s view is asked to draw', () => {
  const ALL = { exposure: true, bloom: true };

  it('nothing, for a world that says nothing', () => {
    expect(viewAsk(reader({}), ALL, WORLD_URL)).toEqual({ exposure: null, bloom: 0, flare: 0, beams: 0, grade: null });
  });

  it('a fixed exposure, or an eye that adapts at the world’s speed between its limits', () => {
    expect(viewAsk(reader({ 'view.exposure': '1.6' }), ALL, WORLD_URL).exposure).toEqual({ mode: 'fixed', value: 1.6 });
    expect(viewAsk(reader({ 'view.exposure': 'adapt', 'view.adaptation-speed': '2', 'view.exposure-min': '0.5', 'view.exposure-max': '3' }), ALL, WORLD_URL).exposure).toEqual({ mode: 'auto', speed: 2, min: 0.5, max: 3 });
    // The limits and the speed alone ask for nothing.
    expect(viewAsk(reader({ 'view.exposure-max': '3' }), ALL, WORLD_URL).exposure).toBeNull();
  });

  it('bloom and the flare as strong as asked, and none for `none`', () => {
    expect(viewAsk(reader({ 'view.bloom': '0.6', 'view.sun-flare': '0.4' }), ALL, WORLD_URL)).toMatchObject({ bloom: 0.6, flare: 0.4 });
    expect(viewAsk(reader({ 'view.bloom': 'none', 'view.sun-flare': 'none' }), ALL, WORLD_URL)).toMatchObject({ bloom: 0, flare: 0 });
  });

  it('the grade from beside the world', () => {
    expect(viewAsk(reader({ 'view.grade': 'looks/warm.cube' }), ALL, WORLD_URL).grade).toBe('https://worlds.example/w/lobby/looks/warm.cube');
    expect(viewAsk(reader({ 'view.grade': 'none' }), ALL, WORLD_URL).grade).toBeNull();
  });

  it('no grade where bloom is not drawn: a table applied without the bloom passes draws the frame black (the city at medium)', () => {
    const asked = { 'view.exposure': '1.0', 'view.bloom': '0.5', 'view.sun-flare': '0.6', 'view.grade': 'looks/dusk.cube' };
    expect(viewAsk(reader(asked), { exposure: true, bloom: false }, WORLD_URL).grade).toBeNull();
    expect(viewAsk(reader(asked), { exposure: true, bloom: true }, WORLD_URL).grade).toBe('https://worlds.example/w/lobby/looks/dusk.cube');
  });

  it('less where the visitor’s device does not afford it: no exposure or grade, no bloom, no beams; the flare stays', () => {
    const all = { 'view.exposure': '1.6', 'view.bloom': '0.6', 'view.sun-flare': '0.4', 'view.sunbeams': '0.5', 'view.grade': 'looks/warm.cube' };
    expect(viewAsk(reader(all), { exposure: false, bloom: false }, WORLD_URL)).toEqual({ exposure: null, bloom: 0, flare: 0.4, beams: 0, grade: null });
  });
});

describe('the view’s look, drawn', () => {
  interface Calls {
    loads: string[];
    made: Array<{ what: string; opts: unknown }>;
    effects: Array<{ flare: number; bloom: number; sun: { x: number; y: number; z: number }; tint: unknown }>;
    eye: Array<{ exposure: unknown; sunbeams: number }>;
    grade: Array<{ grade: string | null; focus: unknown }>;
    disposed: string[];
  }
  /** `worldsOwnSun`: the sun is left for the look to find in the scene, as it is in a world. */
  function rig(values: Record<string, string>, extra: Partial<ViewLookOptions> = {}, worldsOwnSun = false) {
    const calls: Calls = { loads: [], made: [], effects: [], eye: [], grade: [], disposed: [] };
    const options: ViewLookOptions = {
      scene: {} as never,
      camera: {} as never,
      hint: reader(values),
      worldUrl: WORLD_URL,
      warn: () => undefined,
      eye: () => ({ x: 0, y: 2, z: 0 }),
      sun: () => ({ toward: { x: 0, y: 0.6, z: 0.8 }, tint: [1, 0.9, 0.8] }),
      clear: () => true,
      fetchImpl: async () => new Response(''),
      loadEffects: async () => {
        calls.loads.push('effects');
        return {
          createSunEffects: (_s, _c, opts) => {
            calls.made.push({ what: 'effects', opts });
            return { update: (_eye, sun, flare, bloom, tint) => void calls.effects.push({ flare, bloom, sun: { x: sun.x, y: sun.y, z: sun.z }, tint }), dispose: () => void calls.disposed.push('effects') };
          },
        };
      },
      loadEye: async () => {
        calls.loads.push('eye');
        return {
          createEye: (_s, _c, opts) => {
            calls.made.push({ what: 'eye', opts });
            return { update: (f) => void calls.eye.push({ exposure: f.exposure, sunbeams: f.sunbeams }), dispose: () => void calls.disposed.push('eye') };
          },
        };
      },
      loadGradeFocus: async () => {
        calls.loads.push('grade');
        return {
          createGradeFocus: (_s, _c, opts) => {
            calls.made.push({ what: 'grade', opts: Object.keys(opts).sort() });
            return { update: (f) => void calls.grade.push(f), dispose: () => void calls.disposed.push('grade') };
          },
        };
      },
      ...extra,
    };
    if (worldsOwnSun) delete options.sun;
    const look = createViewLook(options);
    /** A few frames, with the chunks' promises settled between them. */
    const frames = async (n = 4) => {
      for (let i = 0; i < n; i++) {
        look.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }
    };
    return { look, calls, frames };
  }

  it('fetches nothing and makes nothing for a world that asks for no look', async () => {
    const { calls, frames } = rig({});
    await frames();
    expect(calls.loads).toEqual([]);
    expect(calls.made).toEqual([]);
  });

  it('blooms as strongly as asked, drawing the scene in high dynamic range so what is brighter than white glows more, its edges kept smooth', async () => {
    const { calls, frames } = rig({ 'view.bloom': '0.6' });
    await frames();
    expect(calls.loads).toEqual(['effects']);
    // The bloom draws the scene into a picture of its own, which the canvas's anti-aliasing never reaches: four samples of its own.
    expect(calls.made).toEqual([{ what: 'effects', opts: { bloom: true, hdr: true, samples: 4 } }]);
    expect(calls.effects.at(-1)).toMatchObject({ bloom: 0.6, flare: 0 });
  });

  it('flares toward the world’s sun, in its colour, as strongly as asked, and not with something in the way', async () => {
    const lit = rig({ 'view.sun-flare': '0.5' });
    await lit.frames();
    expect(lit.calls.effects.at(-1)).toEqual({ flare: 0.5, bloom: 0, sun: { x: 0, y: 0.6, z: 0.8 }, tint: [1, 0.9, 0.8] });
    const blocked = rig({ 'view.sun-flare': '0.5' }, { clear: () => false });
    await blocked.frames(12);
    expect(blocked.calls.effects.at(-1)).toMatchObject({ flare: 0 });
    const sunless = rig({ 'view.sun-flare': '0.5' }, { sun: () => null });
    await sunless.frames();
    expect(sunless.calls.effects.at(-1)?.flare ?? 0).toBe(0);
  });

  it('finds the sun where the world’s light points once its model has turned it, not along the light’s own axis', async () => {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { DirectionalLight } = await import('@babylonjs/core/Lights/directionalLight');
    const { TransformNode } = await import('@babylonjs/core/Meshes/transformNode');
    const { Vector3 } = await import('@babylonjs/core/Maths/math.vector');
    const scene = new Scene(new NullEngine());
    // As a model's sun arrives: a light pointing down its own axis, on a node the model turned, under the
    // model's mirrored root.
    const root = new TransformNode('root', scene);
    root.scaling.z = -1;
    const node = new TransformNode('Sun', scene);
    node.parent = root;
    node.rotation.set(0.7, 2.1, 0.3);
    const light = new DirectionalLight('Sun', new Vector3(0, 0, -1), scene);
    light.parent = node;
    light.diffuse.set(2, 1, 0.5);
    const shines = Vector3.TransformNormal(new Vector3(0, 0, -1), node.computeWorldMatrix(true)).normalize();
    // The turn is a real one: the light's own axis is far from where it shines.
    expect(Vector3.Dot(shines, new Vector3(0, 0, -1))).toBeLessThan(0.9);

    const turned = rig({ 'view.sun-flare': '0.5' }, { scene: scene as never }, true);
    await turned.frames();
    const seen = turned.calls.effects.at(-1)!;
    expect(seen.flare).toBe(0.5);
    expect(seen.sun.x).toBeCloseTo(-shines.x, 5);
    expect(seen.sun.y).toBeCloseTo(-shines.y, 5);
    expect(seen.sun.z).toBeCloseTo(-shines.z, 5);
    expect(seen.tint).toEqual([1, 0.5, 0.25]);

    // The model turns its sun while the world runs: the flare follows.
    node.rotation.set(-0.4, 0.2, 0);
    const now = Vector3.TransformNormal(new Vector3(0, 0, -1), node.computeWorldMatrix(true)).normalize();
    await turned.frames();
    expect(turned.calls.effects.at(-1)!.sun.y).toBeCloseTo(-now.y, 5);

    // A light on no node points where it says.
    const plain = new Scene(new NullEngine());
    new DirectionalLight('Sun', new Vector3(0, -0.6, -0.8), plain);
    const own = rig({ 'view.sun-flare': '0.5' }, { scene: plain as never }, true);
    await own.frames();
    expect(own.calls.effects.at(-1)!.sun.y).toBeCloseTo(0.6, 5);
    expect(own.calls.effects.at(-1)!.sun.z).toBeCloseTo(0.8, 5);
  });

  it('holds a fixed exposure, and adapts when asked to, with no sunbeams', async () => {
    const fixed = rig({ 'view.exposure': '1.6' });
    await fixed.frames();
    expect(fixed.calls.made).toEqual([{ what: 'eye', opts: { sunbeams: false } }]);
    expect(fixed.calls.eye.at(-1)).toEqual({ exposure: { mode: 'fixed', value: 1.6 }, sunbeams: 0 });
    const adapting = rig({ 'view.exposure': 'adapt' });
    await adapting.frames();
    expect(adapting.calls.eye.at(-1)?.exposure).toMatchObject({ mode: 'auto' });
  });

  it('grades through the world’s table', async () => {
    const { calls, frames } = rig({ 'view.grade': 'looks/warm.cube' });
    await frames();
    expect(calls.loads).toEqual(['grade']);
    expect(calls.grade.at(-1)).toEqual({ grade: 'https://worlds.example/w/lobby/looks/warm.cube', focus: null });
  });

  it('with everything asked, the bloom is made before the eye, so the exposure is drawn over the bloomed view', async () => {
    const { calls, frames } = rig({ 'view.bloom': '1', 'view.exposure': '1.4', 'view.grade': 'looks/warm.cube' });
    await frames(8);
    const order = calls.made.map((m) => m.what);
    expect(order.indexOf('effects')).toBeGreaterThan(-1);
    expect(order.indexOf('eye')).toBeGreaterThan(order.indexOf('effects'));
    expect(order).toContain('grade');
  });

  it('follows a script that changes the look while the world runs', async () => {
    const values: Record<string, string> = {};
    const { calls, frames } = rig(values);
    await frames();
    expect(calls.loads).toEqual([]);
    values['view.bloom'] = '0.8';
    await frames();
    expect(calls.effects.at(-1)).toMatchObject({ bloom: 0.8 });
    values['view.bloom'] = 'none';
    await frames();
    expect(calls.effects.at(-1)).toMatchObject({ bloom: 0 });
  });

  it('stands down while a planet draws the view, and gives back everything it made', async () => {
    let planet = false;
    const { calls, frames } = rig({ 'view.bloom': '1', 'view.exposure': '1.4', 'view.grade': 'looks/warm.cube' }, { standDown: () => planet });
    await frames(8);
    expect(calls.made.length).toBe(3);
    planet = true;
    await frames();
    expect(calls.disposed.sort()).toEqual(['effects', 'eye', 'grade']);
    const before = calls.effects.length;
    await frames();
    expect(calls.effects.length).toBe(before);
  });

  it('is disposed whole, and a chunk that arrives afterwards makes nothing', async () => {
    const { look, calls, frames } = rig({ 'view.bloom': '1', 'view.exposure': '1.4' });
    await frames(8);
    look.dispose();
    expect(calls.disposed.sort()).toEqual(['effects', 'eye']);
    const late = rig({ 'view.bloom': '1' });
    late.look.tick(16);
    late.look.dispose();
    await late.frames();
    expect(late.calls.made).toEqual([]);
  });

  it('draws no bloom on a device that does not afford it, and says nothing of it', async () => {
    const { calls, frames } = rig({ 'view.bloom': '1' }, { quality: () => ({ eyeAdaptation: false, sky: { bloom: false } }) });
    await frames();
    expect(calls.loads).toEqual([]);
  });
});

describe('a high-dynamic-range panorama is told by its address', () => {
  it('a Radiance or OpenEXR file is one, whatever follows the path; a picture is not', async () => {
    const { isHdrPanorama } = await import('../../src/scene/environment/panoramaKind');
    expect(isHdrPanorama('https://worlds.example/w/lobby/sky.hdr')).toBe(true);
    expect(isHdrPanorama('https://worlds.example/w/lobby/SKY.EXR?v=2#x')).toBe(true);
    expect(isHdrPanorama('https://worlds.example/w/lobby/sky.jpg')).toBe(false);
    expect(isHdrPanorama('https://worlds.example/w/lobby/sky.png?name=a.hdr')).toBe(false);
    expect(isHdrPanorama('not an address.hdr')).toBe(true);
  });
});
