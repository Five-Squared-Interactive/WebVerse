// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Drawing a planet world (`specs/veml/profiles/planet.md`): the floating
 * origin that keeps the visitor near the scene's origin with the ground's up
 * along +y, the arrival the profile names, the zoom from standing to orbit,
 * and the view's terrain in a headless scene.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { BaseTexture, MultiMaterial } from '../../src/engine/shaderImports';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { anchorTransform, arrivalOf, motionScreenError, terrainBacklogS, farPlane, zoomPose, createPlanetView, shadowReachOf, SKY_LIGHT_DEFAULT, type AirVeilFrame, type SkyFrame, type AtmosphereModule, type CloudsModule, type SunEffectsModule, type EyeFrame, type EyeModule } from '../../src/scene/planet/planetView';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { atmosphereOf, type Atmosphere } from '../../src/scene/planet/atmosphere';
import { HAZE_HALF_SHARE, fogLayerOf } from '../../src/scene/planet/fog';
import { STAR_DEFAULTS } from '../../src/scene/planet/stars';
import { EYE } from '../../src/scene/planet/eye';
import { CLOUD_DEFAULTS, cloudLayersOf, type CloudLayer } from '../../src/scene/planet/clouds';
import type { CloudHints } from '../../src/hints/planetHints';
import type { Matrix } from '@babylonjs/core/Maths/math.vector';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { geoOf, geoPoint, localFrame, type Vec3 } from '../../src/scene/planet/planetFrame';
import { areaToPlanet, readCubeSphere, slotOfGrid } from '../../src/scene/planet/cubeSphere';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { VemlPlanet } from '../../src/veml/documentModel';
import type { WaterReflectModule, WaterReflectState } from '../../src/scene/planet/waterSky';
import { DAY_DEFAULTS, sunDirection } from '../../src/scene/planet/sun';

const R = 25000;
const close = (a: number[], b: number[], tol = 1e-6) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i}`).toBeLessThan(tol);
};

describe('the floating origin', () => {
  it('puts the anchor at the scene’s origin, the local up along +y, north along −z and east along −x', () => {
    const t = anchorTransform(R, 40, -70, 130);
    close(t.apply(geoPoint(R, 40, -70, 130)), [0, 0, 0]);
    const f = localFrame(40, -70);
    const p = geoPoint(R, 40, -70, 130);
    const at = (v: Vec3, s: number): Vec3 => [p[0] + v[0] * s, p[1] + v[1] * s, p[2] + v[2] * s];
    close(t.apply(at(f.up, 10)), [0, 10, 0]);
    close(t.apply(at(f.north, 10)), [0, 0, -10]);
    close(t.apply(at(f.east, 10)), [-10, 0, 0]);
  });

  it('goes back from the scene to the planet', () => {
    const t = anchorTransform(R, -12, 160, 0);
    const p: Vec3 = [1200, -5000, 24000];
    close(t.unapply(t.apply(p)), p, 1e-6);
  });
});

describe('the arrival', () => {
  const planet: VemlPlanet = {
    src: { raw: 'p.json', resolved: 'https://x.example/p.json' },
    radius: R,
    reach: R,
    spawn: [5, 6],
    entries: [
      { id: 'harbour', at: [12.48, -30.1], look: [270, -10] },
      { id: 'default', at: [1, 2], look: [0, 0] },
    ],
    sites: [],
  };

  it('takes the fragment’s at and look first', () => {
    expect(arrivalOf(planet, 'at=10,20&look=90,5')).toEqual({ at: [10, 20], look: [90, 5], warnings: [] });
  });

  it('takes a named entry, then the default entry, then the spawn', () => {
    expect(arrivalOf(planet, 'harbour').at).toEqual([12.48, -30.1]);
    expect(arrivalOf(planet, '').at).toEqual([1, 2]);
    expect(arrivalOf({ ...planet, entries: [] }, '').at).toEqual([5, 6]);
  });

  it('warns about an unknown entry or an invalid at and goes on to the next arrival', () => {
    expect(arrivalOf(planet, 'nowhere')).toEqual({ at: [1, 2], look: [0, 0], warnings: ['veml:planet:unknown-fragment'] });
    expect(arrivalOf(planet, 'at=95,0').warnings).toEqual(['veml:planet:unknown-fragment']);
    expect(arrivalOf(planet, 'at=10,20&look=0,99')).toEqual({ at: [10, 20], look: [0, 0], warnings: ['veml:planet:unknown-fragment'] });
  });
});

describe('the zoom', () => {
  it('lifts the camera over the feet, looking down more steeply the higher it goes', () => {
    const low = zoomPose([0, 2, 0], 0, 20);
    const high = zoomPose([0, 2, 0], 0, 20000);
    expect(low.position[1]).toBeCloseTo(22, 6);
    expect(high.position[1]).toBeCloseTo(20002, 6);
    expect(high.pitch).toBeGreaterThan(low.pitch);
    expect(high.pitch).toBeLessThanOrEqual((89 * Math.PI) / 180 + 1e-9);
    // It looks at the feet: back along the heading by height / tan(pitch).
    expect(Math.hypot(low.position[0], low.position[2])).toBeCloseTo(20 / Math.tan(low.pitch), 6);
  });
});

describe('the view’s depth', () => {
  /** How far the eye, `d` from the planet's centre, sees ground `rise` metres high on the horizon: to its horizon, then on to the ground's. */
  const sees = (d: number, rise: number) => Math.sqrt(d * d - R * R) + Math.sqrt((R + rise) ** 2 - R * R);

  it('reaches past the horizon from wherever the eye is, flying or zoomed, and never closer than ten kilometres', () => {
    // On the ground: the mountains over the horizon.
    expect(farPlane(R + 2, R)).toBeGreaterThanOrEqual(sees(R + 2, 8000));
    // Flown ten kilometres up, without the zoom: well past ten kilometres.
    expect(farPlane(R + 10_000, R)).toBeGreaterThanOrEqual(sees(R + 10_000, 8000));
    // From orbit, the whole of the near side.
    expect(farPlane(R * 5, R)).toBeGreaterThanOrEqual(sees(R * 5, 8000));
    // Above the air: far enough for the sky that surrounds the eye there, on the far side of the planet.
    for (const d of [R + 30_000, R * 5]) expect(farPlane(d, R, 6000)).toBeGreaterThanOrEqual(2.1 * d);
    // A small planet's horizon is near; the view still goes ten kilometres.
    expect(farPlane(1000 + 2, 1000)).toBeGreaterThanOrEqual(10_000);
  });

  it('is set on the camera each frame, at standing view too', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 10_000, 0), scene);
    const fetchImpl = async (url: string) =>
      url.endsWith('p.json') ? new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 }) : new Response(null, { status: 404 });
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {} });
    view.tick(16);
    // The anchor is on the ground at the arrival: the eye is ten kilometres over it.
    expect(camera.maxZ).toBeGreaterThanOrEqual(sees(R + 10_000, 8000) - 1);
    view.dispose();
    engine.dispose();
  });
});

describe('the zoom, turned on or off', () => {
  const zoomed = async (zoom?: boolean | (() => boolean)) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async () => new Response(null, { status: 404 });
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, ...(zoom === undefined ? {} : { zoom }) });
    const external: boolean[] = [];
    const cameras: Vector3[] = [];
    view.attachController({
      feetPosition: () => new Vector3(0, 0, 0),
      yaw: 0,
      teleportFeet: () => {},
      setExternalPositionControl: (on) => void external.push(on),
      applyExternalCamera: (p) => void cameras.push(p.clone()),
    });
    view.wheel(300);
    view.tick(16);
    view.dispose();
    engine.dispose();
    return { external, cameras };
  };

  it('is off unless the host turns it on: the wheel leaves the visitor’s eyes where they are', async () => {
    expect(await zoomed()).toEqual({ external: [], cameras: [] });
    expect(await zoomed(false)).toEqual({ external: [], cameras: [] });
    const on = await zoomed(true);
    expect(on.external).toEqual([true]);
    expect(on.cameras.length).toBe(1);
    expect(on.cameras[0]!.y).toBeGreaterThan(2);
  });

  it('follows the world as it changes: read at each turn of the wheel, and back to the eyes when turned off', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async () => new Response(null, { status: 404 });
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    let on = false;
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, zoom: () => on });
    const external: boolean[] = [];
    view.attachController({
      feetPosition: () => new Vector3(0, 0, 0),
      yaw: 0,
      teleportFeet: () => {},
      setExternalPositionControl: (x) => void external.push(x),
      applyExternalCamera: () => {},
    });
    view.wheel(300);
    expect(external).toEqual([]);
    on = true;
    view.wheel(300);
    view.tick(16);
    expect(external).toEqual([true]);
    // A world script turns it off while the visitor is zoomed out: they are given their eyes back.
    on = false;
    view.tick(16);
    expect(external).toEqual([true, false]);
    view.dispose();
    engine.dispose();
  });
});

describe('a planet view in a scene', () => {
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };

  it('draws the ground in the style the world asks for, and changes it while it runs without a moment of no ground', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const styled = { format: 'planet/1', terrain: 'terrain/tileset.json?style={style}', styles: ['smooth', 'blocks'] };
    // A coarse tile, and two finer ones under it that the visitor wants, in the style asked for.
    const tilesetIn = (style: string) => ({
      asset: { version: '1.1' },
      geometricError: 1000,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1000,
        refine: 'REPLACE',
        content: { uri: `coarse.glb?style=${style}` },
        children: ['a', 'b'].map((n) => ({ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: `${n}.glb?style=${style}` } })),
      },
    });
    const fetched: string[] = [];
    // The blocks style's tileset, and each of its tiles, arrive only when let through.
    const gates = new Map<string, () => void>();
    const waits = new Map<string, Promise<void>>();
    for (const g of ['tileset', 'a', 'b']) waits.set(g, new Promise<void>((r) => gates.set(g, r)));
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('p.json')) return new Response(JSON.stringify(styled), { status: 200 });
      const style = /style=(\w+)/.exec(url)?.[1] ?? 'none';
      const name = url.includes('tileset.json') ? 'tileset' : /\/(\w+)\.glb/.exec(url)![1]!;
      if (style === 'blocks') await waits.get(name);
      if (name === 'tileset') return new Response(JSON.stringify(tilesetIn(style)), { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const m = CreateBox(`${/\/(\w+)\.glb/.exec(name)![1]}-${/style=(\w+)/.exec(name)![1]}`, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    let asked = 'auto';
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, hint: (n) => (n === 'planet.terrain-style' ? asked : null) });
    const names = () => view.walkableMeshes().map((m) => m.name).sort();
    /** Frames, each with what is waiting on it let run, and never a frame with no ground. */
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) {
        view.tick(16);
        await new Promise((r) => setTimeout(r, 0));
        expect(names().length).toBe(2);
      }
    };
    for (let i = 0; i < 20 && names().length < 2; i++) {
      view.tick(16);
      await view.idle();
    }
    // `auto`: the host's first style.
    expect(fetched).toContain('https://x.example/terrain/tileset.json?style=smooth');
    expect(names()).toEqual(['a-smooth', 'b-smooth']);

    // A script asks for blocks: the smooth ground stays while the blocks' tileset is on its way.
    asked = 'blocks';
    await frames(10);
    expect(fetched).toContain('https://x.example/terrain/tileset.json?style=blocks');
    expect(names()).toEqual(['a-smooth', 'b-smooth']);
    // It arrives: the blocks' tiles are asked for, and the smooth ones stand in for them.
    gates.get('tileset')!();
    await frames(10);
    expect(fetched).toContain('https://x.example/terrain/a.glb?style=blocks');
    expect(fetched).toContain('https://x.example/terrain/b.glb?style=blocks');
    expect(names()).toEqual(['a-smooth', 'b-smooth']);
    // Each takes its place as it arrives, the other still standing in.
    gates.get('a')!();
    await frames(10);
    expect(names()).toEqual(['a-blocks', 'b-smooth']);
    gates.get('b')!();
    await frames(10);
    expect(names()).toEqual(['a-blocks', 'b-blocks']);
    view.dispose();
    engine.dispose();
  });

  it('draws the style the visitor picks over the world’s, the world’s on their auto, and switches as they change it', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const styled = { format: 'planet/1', terrain: 'terrain/tileset.json?style={style}', styles: ['smooth', 'blocks'] };
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('p.json')) return new Response(JSON.stringify(styled), { status: 200 });
      const style = /style=(\w+)/.exec(url)?.[1] ?? 'none';
      if (url.includes('tileset.json')) return new Response(JSON.stringify({ ...tileset, root: { ...tileset.root, content: { uri: `tile.glb?style=${style}` } } }), { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const m = CreateBox(`tile-${/style=(\w+)/.exec(name)![1]}`, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    // The world asks for blocks; the visitor has picked smooth.
    let picked = 'smooth';
    const quality = { chunkRadius: 2, maxScreenError: 12, keepTiles: 8, textures: true, terrainStyle: () => picked };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, quality, hint: (n) => (n === 'planet.terrain-style' ? 'blocks' : null) });
    const names = () => view.walkableMeshes().map((m) => m.name);
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        view.tick(16);
        await view.idle();
      }
    };
    await settle();
    expect(fetched).toContain('https://x.example/terrain/tileset.json?style=smooth');
    expect(fetched).not.toContain('https://x.example/terrain/tileset.json?style=blocks');
    expect(names()).toEqual(['tile-smooth']);
    // Back to the world's choice: its blocks, at once.
    picked = 'auto';
    await settle();
    expect(names()).toEqual(['tile-blocks']);
    // Smooth again from the menu.
    picked = 'smooth';
    await settle();
    expect(names()).toEqual(['tile-smooth']);
    view.dispose();
    engine.dispose();
  });

  it('draws the terrain under its root, lets the visitor stand on the ground, and disposes of it all', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('tile', { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(fetched).toContain('https://x.example/terrain/tileset.json');
    expect(fetched).toContain('https://x.example/terrain/tile.glb');
    const walk = view.walkableMeshes();
    expect(walk).toHaveLength(1);
    expect(walk[0]!.checkCollisions).toBe(true);
    // The tile hangs under the planet's root node.
    let n: { parent: unknown; name?: string } | null = walk[0]!;
    while (n && n.parent) n = n.parent as typeof n;
    expect(n?.name).toBe('planet');
    view.dispose();
    expect(scene.meshes.filter((m) => m.name === 'tile')).toEqual([]);
    engine.dispose();
  });

  it('puts the arriving visitor on the ground once the terrain under them has arrived, and lifts them if the ground is found higher', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    let top = 131;
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    // A slab of ground under the arrival (latitude 0, longitude 0: the planet's +x), its top `top` metres up.
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('tile', { width: 10, depth: 400, height: 400 }, scene);
      scene.removeMesh(m);
      m.position.set(R + top - 5, 0, 0);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const teleports: number[] = [];
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: 0,
      teleportFeet: (p: Vector3) => {
        teleports.push(p.y);
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    view.attachController(controller);
    for (let i = 0; i < 20 && teleports.length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(teleports[0]).toBeCloseTo(131, 1);
    // A visitor standing a few metres under the ground (finer terrain found it higher) is lifted onto it.
    feet = new Vector3(0, 126, 0);
    view.tick(16);
    expect(feet.y).toBeCloseTo(131, 1);
    // One standing on it, or above it off the spot they arrived on, is left alone.
    feet = new Vector3(3, 140, 0);
    view.tick(16);
    expect(feet.y).toBe(140);
    view.dispose();
    engine.dispose();
  });

  it('keeps the arriving visitor on the terrain while finer tiles replace it, however far it moves, until they walk off or rise', async () => {
    for (const leave of ['walk', 'rise'] as const) {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
      const fetchImpl = async (url: string) => {
        const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
        return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
      };
      const loadGlb = async () => {
        const c = new AssetContainer(scene);
        const m = CreateBox('tile', { width: 10, depth: 400, height: 400 }, scene);
        scene.removeMesh(m);
        m.position.set(R + 131 - 5, 0, 0);
        const mat = new StandardMaterial('ground', scene);
        scene.removeMaterial(mat);
        m.material = mat;
        c.meshes.push(m);
        c.materials.push(mat);
        return c;
      };
      let feet = new Vector3(0, 0, 0);
      const controller = {
        feetPosition: () => feet.clone(),
        yaw: 0,
        teleportFeet: (p: Vector3) => {
          feet = p.clone();
        },
        setExternalPositionControl: () => {},
        applyExternalCamera: () => {},
      };
      const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
      const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
      view.attachController(controller);
      for (let i = 0; i < 20 && feet.y === 0; i++) {
        view.tick(16);
        await view.idle();
      }
      expect(feet.y).toBeCloseTo(131, 1);
      // Finer terrain finds the ground a hundred metres lower, then two hundred higher: the visitor, still where they arrived, goes with it.
      // The one tile moved stands for the finer one: placed where it lies, as a tile that arrives is, and held there.
      const tile = view.walkableMeshes()[0]!;
      const lift = (dx: number) => {
        tile.position.x += dx;
        tile.freezeWorldMatrix();
      };
      lift(-100);
      view.tick(16);
      expect(feet.y).toBeCloseTo(31, 1);
      lift(300);
      view.tick(16);
      expect(feet.y).toBeCloseTo(331, 1);
      // Once they have walked off the arrival, or risen from it by themselves (a jump, flying up), the walker has them: over lower ground, they fall to it.
      feet = leave === 'walk' ? new Vector3(3, 331, 0) : new Vector3(0, 340, 0);
      view.tick(16);
      lift(-100);
      view.tick(16);
      expect(feet.y, leave).toBe(leave === 'walk' ? 331 : 340);
      view.dispose();
      engine.dispose();
    }
  });

  it('shares one material and one texture among the tiles that wear the same picture, and lets go of them with the view', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    // A tile whose primitives wear two pictures twice over, as neighbouring tiles each carry their own copy.
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async (_b: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      for (const [n, picture] of [['a', 'grass'], ['b', 'stone'], ['c', 'grass'], ['d', 'stone']] as const) {
        const m = CreateBox(`${name}-${n}`, { size: 1 }, scene);
        scene.removeMesh(m);
        const mat = new StandardMaterial('ground', scene);
        scene.removeMaterial(mat);
        const tex = new BaseTexture(scene);
        tex.isReady = () => true;
        tex.name = picture;
        scene.removeTexture(tex);
        mat.diffuseTexture = tex;
        // As the glTF loader keeps a material's extras: the picture it wears, by name.
        mat.metadata = { gltf: { extras: { picture } } };
        m.material = mat;
        c.meshes.push(m);
        c.materials.push(mat);
        c.textures.push(tex);
      }
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    for (let i = 0; i < 20; i++) {
      view.tick(16);
      await view.idle();
    }
    // The tile's ground is one mesh, its parts wearing its pictures: one mesh a tile, not one a picture.
    const ground = view.walkableMeshes();
    expect(ground.length).toBe(1);
    expect(ground[0]!.material?.name).toBe('ground');
    const parts = (ground[0]!.material as MultiMaterial).subMaterials;
    // A part a picture: the two that wear the same one are one part.
    expect(ground[0]!.subMeshes.length).toBe(2);
    // Two pictures: two materials and two textures.
    expect(new Set(parts).size).toBe(2);
    const own = scene.materials.filter((m) => m.name === 'ground' && !(m instanceof MultiMaterial));
    expect(own.length).toBe(2);
    expect(scene.textures.filter((t) => t.name === 'grass' || t.name === 'stone').length).toBe(2);
    view.dispose();
    expect(scene.materials.filter((m) => m.name === 'ground').length).toBe(0);
    expect(scene.textures.filter((t) => t.name === 'grass' || t.name === 'stone').length).toBe(0);
    engine.dispose();
  });

  it('draws a tile whose parts differ in what their vertices carry, merging only those alike, and its water under the chunks’', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const warnings: string[] = [];
    const loadGlb = async (_b: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      // Ground in colours, with no texture coordinates, and two textured parts, which have them; and the sea.
      for (const [n, picture] of [['colour', undefined], ['a', 'grass'], ['b', 'stone']] as const) {
        const m = CreateBox(`${name}-${n}`, { size: 1 }, scene);
        scene.removeMesh(m);
        const mat = new StandardMaterial('ground', scene);
        scene.removeMaterial(mat);
        if (picture) {
          const tex = new BaseTexture(scene);
          tex.isReady = () => true;
          tex.name = picture;
          scene.removeTexture(tex);
          mat.diffuseTexture = tex;
          mat.metadata = { gltf: { extras: { picture } } };
          c.textures.push(tex);
        } else m.removeVerticesData('uv');
        m.material = mat;
        c.meshes.push(m);
        c.materials.push(mat);
      }
      const sea = CreateBox(`${name}-sea`, { size: 1 }, scene);
      scene.removeMesh(sea);
      const water = new StandardMaterial('water', scene);
      scene.removeMaterial(water);
      sea.material = water;
      c.meshes.push(sea);
      c.materials.push(water);
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: (w, d) => warnings.push(`${w} ${d}`) });
    for (let i = 0; i < 40; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(warnings).toEqual([]);
    // The two textured parts as one mesh, the coloured one as it was.
    expect(view.walkableMeshes().length).toBe(2);
    // The terrain's water is drawn after the chunks' and behind it, so where both are only the chunks' shows.
    const sea = scene.meshes.find((m) => m.material?.name === 'water')!;
    expect(sea.alphaIndex).toBeGreaterThan(0);
    expect(sea.material!.zOffset).toBeGreaterThan(0);
    view.dispose();
    engine.dispose();
  });

  it('asks the far terrain for as much detail as the quality tier allows', async () => {
    // A coarse tile and a finer one under it.
    const twoLevels = {
      asset: { version: '1.1' },
      geometricError: 1000,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1000,
        refine: 'REPLACE',
        content: { uri: 'coarse.glb' },
        children: [{ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: 'fine.glb' } }],
      },
    };
    const fetchedWith = async (quality?: { chunkRadius: number; maxScreenError: number; keepTiles: number; textures: boolean }) => {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
      const fetched: string[] = [];
      const fetchImpl = async (url: string) => {
        fetched.push(url);
        const body = url.endsWith('p.json') ? description : url.includes('tileset.json') ? twoLevels : null;
        return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(null, { status: 404 });
      };
      const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
      const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, ...(quality ? { quality } : {}) });
      for (let i = 0; i < 10; i++) {
        view.tick(16);
        await view.idle();
      }
      view.dispose();
      engine.dispose();
      return fetched;
    };
    // At the default the visitor, 1,000 m of error over the ground, wants the finer tile.
    expect(await fetchedWith()).toContain('https://x.example/terrain/fine.glb');
    // A tier that allows a great deal of error makes do with the coarse one.
    const coarse = await fetchedWith({ chunkRadius: 2, maxScreenError: 1e9, keepTiles: 4, textures: true });
    expect(coarse).toContain('https://x.example/terrain/coarse.glb');
    expect(coarse).not.toContain('https://x.example/terrain/fine.glb');
    // A tier without textures asks for the terrain without them.
    const plain = await fetchedWith({ chunkRadius: 2, maxScreenError: 12, keepTiles: 4, textures: false });
    expect(plain).toContain('https://x.example/terrain/tileset.json?textures=0');
    expect(plain).not.toContain('https://x.example/terrain/tileset.json');
  });

  it('keeps a coarse tile drawn while a finer one under it fails to arrive, and asks for the finer one again until it does', async () => {
    const twoLevels = {
      asset: { version: '1.1' },
      geometricError: 1000,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1000,
        refine: 'REPLACE',
        content: { uri: 'coarse.glb' },
        children: [{ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: 'fine.glb' } }],
      },
    };
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    // The finer tile's first two downloads fail, as they do when its server is swamped.
    let fineAsked = 0;
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.includes('tileset.json') ? twoLevels : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      if (url.endsWith('fine.glb') && ++fineAsked <= 2) throw new TypeError('Failed to fetch');
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async (_b: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const m = CreateBox(name.includes('fine') ? 'fine' : 'coarse', { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    const drawn = (name: string) => scene.meshes.some((m) => m.name === name && m.isEnabled());
    for (let i = 0; i < 10; i++) {
      view.tick(16);
      await view.idle();
    }
    // The finer tile has failed: the coarse one is still drawn, not a hole where it was.
    expect(fineAsked).toBe(1);
    expect(drawn('coarse')).toBe(true);
    for (let i = 0; i < 2000 && !drawn('fine'); i++) {
      view.tick(16);
      await view.idle();
    }
    // Asked again, failed again, asked again: it arrives, and is drawn in the coarse one's place.
    expect(fineAsked).toBe(3);
    expect(drawn('fine')).toBe(true);
    view.dispose();
    engine.dispose();
  });

  it('says the altitude too while the visitor flies, and an arrival with one over the ground puts them there, flying', async () => {
    // A place in the air could not be passed on: the fragment said only where on the ground, and arriving stood the
    // visitor on it.
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [10, 20], entries: [], sites: [] };
    expect(arrivalOf(planet, 'at=10,20,1500&look=90,5')).toEqual({ at: [10, 20], alt: 1500, look: [90, 5], warnings: [] });
    expect(arrivalOf(planet, 'at=10,20&look=90,5')).toEqual({ at: [10, 20], look: [90, 5], warnings: [] });
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) =>
      url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
    let feet = new Vector3(0, 0, 0);
    let flying = false;
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: Math.PI,
      pitch: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
      setFlyMode: (on: boolean) => {
        flying = on;
      },
      isFlyMode: () => flying,
    };
    const places: string[] = [];
    const view = await createPlanetView({ scene, camera, planet, fragment: 'at=10,20,1500', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, onPlace: (f) => places.push(f) });
    expect(view.arrival.feet.y).toBeCloseTo(1500, 6);
    view.attachController(controller);
    view.tick(100);
    expect(flying).toBe(true);
    expect(feet.y).toBeCloseTo(1500, 6);
    // Flown on and up: said with its altitude, which arrives back there.
    feet = new Vector3(40, 2400, -25);
    for (let i = 0; i < 12; i++) view.tick(100);
    expect(places.length).toBe(1);
    const back = arrivalOf(planet, places[0]!);
    const where = geoOf(anchorTransform(R, 10, 20, 0).unapply([40, 2400, -25]), R);
    expect(back.alt).toBeCloseTo(where.alt, 0);
    // Standing (not flying), the fragment says only where on the ground, as before.
    flying = false;
    feet = new Vector3(80, 3, -25);
    for (let i = 0; i < 12; i++) view.tick(100);
    expect(arrivalOf(planet, places.at(-1)!).alt).toBeUndefined();
    view.dispose();
    engine.dispose();
  });

  it('says where the visitor is as an arrival fragment, about once a second while they move, which arrives back there', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) =>
      url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      // Facing the arrival's heading 0: the yaw it turns into.
      yaw: Math.PI,
      pitch: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [10, 20], entries: [], sites: [] };
    const places: string[] = [];
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, onPlace: (f) => places.push(f) });
    view.attachController(controller);
    // Standing still at the arrival: nothing to say.
    for (let i = 0; i < 20; i++) view.tick(100);
    expect(places).toEqual([]);
    // Walked 40 m, turned east and looked up a little: said once within a second, not every frame.
    feet = new Vector3(40, 3, -25);
    controller.yaw = Math.PI + Math.PI / 2;
    controller.pitch = -0.2;
    for (let i = 0; i < 12; i++) view.tick(100);
    expect(places.length).toBe(1);
    const back = arrivalOf(planet, places[0]!);
    expect(back.warnings).toEqual([]);
    const where = geoOf(anchorTransform(R, 10, 20, 0).unapply([40, 3, -25]), R);
    expect(back.at[0]).toBeCloseTo(where.lat, 5);
    expect(back.at[1]).toBeCloseTo(where.lon, 5);
    // The look: the heading the arrival turns into the yaw it was, and the pitch.
    expect(back.look[0]).toBeCloseTo(90, 1);
    expect(back.look[1]).toBeCloseTo((0.2 * 180) / Math.PI, 1);
    view.dispose();
    engine.dispose();
  });

  it('lifts a visitor with nothing under them onto the ground over them, however far up, and not onto the leaves over that', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    // Ground with its top 131 metres up, 10 m thick, and a canopy of leaves over it from 135 to 138.
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      for (const [name, bottom, top] of [['ground', 121, 131], ['leaves', 135, 138]] as const) {
        const m = CreateBox(name, { width: top - bottom, depth: 400, height: 400 }, scene);
        scene.removeMesh(m);
        m.position.set(R + (top + bottom) / 2, 0, 0);
        m.material = mat;
        c.meshes.push(m);
      }
      return c;
    };
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    view.attachController(controller);
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    // Off the arrival, 120 m under the ground's top with nothing beneath: coarse terrain they stood on has gone.
    feet = new Vector3(5, 11, 0);
    view.tick(16);
    expect(feet.y).toBeCloseTo(131, 1);
    view.dispose();
    engine.dispose();
  });

  it('leaves a visitor standing on ground under a tree where they are, not on top of its leaves', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    // Ground with its top 131 metres up, and a canopy of leaves over it from 135 to 138.
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      for (const [name, bottom, top] of [['ground', 121, 131], ['leaves', 135, 138]] as const) {
        const m = CreateBox(name, { width: top - bottom, depth: 400, height: 400 }, scene);
        scene.removeMesh(m);
        m.position.set(R + (top + bottom) / 2, 0, 0);
        m.material = mat;
        c.meshes.push(m);
      }
      return c;
    };
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    view.attachController(controller);
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    feet = new Vector3(0, 131, 0);
    for (let i = 0; i < 3; i++) view.tick(16);
    expect(feet.y).toBe(131);
    // At the top of a jump under it, a metre and more off the ground, they are left in the air too.
    feet = new Vector3(0, 132.3, 0);
    for (let i = 0; i < 3; i++) view.tick(16);
    expect(feet.y).toBe(132.3);
    view.dispose();
    engine.dispose();
  });

  /** A planet whose one tile is the given slabs over the arrival, each [name, bottom, top] in metres of altitude, and a visitor on it. */
  const slabsUnderVisitor = async (slabs: [string, number, number][]) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      for (const [name, bottom, top] of slabs) {
        const m = CreateBox(name, { width: top - bottom, depth: 400, height: 400 }, scene);
        scene.removeMesh(m);
        m.position.set(R + (top + bottom) / 2, 0, 0);
        m.material = mat;
        c.meshes.push(m);
      }
      return c;
    };
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    view.attachController(controller);
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    return {
      /** Puts the feet at a height, off the spot they arrived on, lets the view run `frames` frames, and says where the feet are then. */
      feetAfter: (y: number, frames = 3) => {
        feet = new Vector3(5, y, 0);
        for (let i = 0; i < frames; i++) view.tick(16);
        return feet.y;
      },
      dispose: () => {
        view.dispose();
        engine.dispose();
      },
    };
  };

  it('lifts a visitor inside the ground onto its top, past the faces where its pieces meet inside it, however deep', async () => {
    // Ground with its top 131 metres up, in three pieces: faces that face up meet at 121 and 126, inside it, as faces between some blocks do.
    const p = await slabsUnderVisitor([['ground', 61, 121], ['ground', 121, 126], ['ground', 126, 131]]);
    // On a face inside the ground, as a visitor who flew down into it stands when they stop flying.
    expect(p.feetAfter(126)).toBeCloseTo(131, 1);
    // A little way into it, with such a face under them.
    expect(p.feetAfter(127.2)).toBeCloseTo(131, 1);
    // Sixty metres down, past both faces inside it, in one frame.
    expect(p.feetAfter(71, 1)).toBeCloseTo(131, 1);
    // Standing on its top, they stay.
    expect(p.feetAfter(131)).toBeCloseTo(131, 3);
    p.dispose();
  });

  it('leaves a visitor in a cave where they are: on its floor, or flying far over it, under its roof', async () => {
    // A cave floor with its top 10 metres up, and the cave's roof from 100 to 140.
    const p = await slabsUnderVisitor([['ground', 0, 10], ['ground', 100, 140]]);
    expect(p.feetAfter(10)).toBe(10);
    expect(p.feetAfter(70)).toBe(70);
    p.dispose();
  });

  it('draws a cube-sphere area’s chunks around the visitor, and lets them stand on its blocks', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const cs = readCubeSphere(
      {
        scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
        tilesPerFaceEdge: 32,
        tileBlocks: 1227,
        areasPerFaceEdge: 2,
        altitudeZeroY: -0.5,
        areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb' }],
      },
      'https://x.example/p.json',
    ).surface!;
    const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
    const withSurface = { ...description, surface: { scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1', tilesPerFaceEdge: 32, tileBlocks: 1227, areasPerFaceEdge: 2, altitudeZeroY: -0.5, areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb' }] } };
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      const body = url.endsWith('p.json') ? withSurface : url.endsWith('tileset.json') ? tileset : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('/chunk/') && !/_128_/.test(url)) return new Response(null, { status: 204 });
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      const chunk = /\/(-?\d+)_(-?\d+)_(-?\d+)\.glb$/.exec(name);
      if (chunk) {
        const m = CreateBox('blocks', { width: 16, depth: 16, height: 1 }, scene);
        scene.removeMesh(m);
        m.position.set(Number(chunk[1]) + 7.5, Number(chunk[2]) + 1, Number(chunk[3]) + 7.5);
        m.material = mat;
        c.meshes.push(m);
        return c;
      }
      // Terrain over the middle of the area, in the planet's frame, its surface at block y 129.5.
      const positions: number[] = [];
      const indices: number[] = [];
      const n = 25;
      for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) positions.push(...areaToPlanet(cs, R, slot, [-48 + 4 * i, 129.5, -48 + 4 * k]));
      for (let k = 0; k < n - 1; k++)
        for (let i = 0; i < n - 1; i++) {
          const a = k * n + i;
          indices.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
        }
      const m = new Mesh('tile', scene);
      scene.removeMesh(m);
      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.applyToMesh(m);
      m.material = mat;
      c.meshes.push(m);
      return c;
    };
    let feet = new Vector3(0, 0, 0);
    const controller = {
      feetPosition: () => feet.clone(),
      yaw: 0,
      teleportFeet: (p: Vector3) => {
        feet = p.clone();
      },
      setExternalPositionControl: () => {},
      applyExternalCamera: () => {},
    };
    const at = geoOf(areaToPlanet(cs, R, slot, [0, 129.5, 0]), R);
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [at.lat, at.lon], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, zoom: true });
    view.attachController(controller);
    for (let i = 0; i < 60; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(fetched).toContain('https://x.example/area/a/chunk/0_128_0.glb');
    expect(view.walkableMeshes().some((m) => m.name === 'blocks')).toBe(true);
    // The visitor stands on the blocks: the top of block 129, 130 metres up, where the terrain was.
    expect(feet.y).toBeCloseTo(130, 0);
    const blocks = view.walkableMeshes().filter((m) => m.name === 'blocks');
    // Standing still, the blocks' places are not worked out again frame after frame.
    let recomputed = 0;
    const observers = blocks.map((m) => m.onAfterWorldMatrixUpdateObservable.add(() => void recomputed++));
    for (let i = 0; i < 5; i++) {
      view.tick(16);
      scene.render();
    }
    blocks.forEach((m, i) => m.onAfterWorldMatrixUpdateObservable.remove(observers[i]!));
    expect(recomputed).toBe(0);
    expect(feet.y).toBeCloseTo(130, 0);
    // Zooming out keeps the blocks drawn: there is no height at which they swap for the terrain.
    view.wheel(100);
    view.wheel(3000);
    view.tick(16);
    expect(blocks.every((m) => m.isEnabled())).toBe(true);
    view.dispose();
    expect(scene.meshes.filter((m) => m.name === 'blocks')).toEqual([]);
    engine.dispose();
  });
});

describe('water on a planet', () => {
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  /** A planet whose one tile holds the given slabs, each [material, bottom, top] in metres of altitude, over the arrival (latitude 0, longitude 0: the planet's +x). */
  /** Still water, unless a test asks for the water to move. */
  const still: Record<string, string> = { 'planet.waves': 'none', 'planet.tide': 'none' };
  const planetOf = async (slabs: [string, number, number, number?][], hints: Record<string, string> = still, extra: Partial<Parameters<typeof createPlanetView>[0]> = {}) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      for (const [name, bottom, top, size = 400] of slabs) {
        const mat = new StandardMaterial(name, scene);
        scene.removeMaterial(mat);
        c.materials.push(mat);
        const m = CreateBox(name, { width: top - bottom, depth: size, height: size }, scene);
        scene.removeMesh(m);
        m.position.set(R + (top + bottom) / 2, 0, 0);
        m.material = mat;
        c.meshes.push(m);
      }
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, hint: (n) => hints[n] ?? 'auto', ...extra });
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    return { engine, scene, camera, view };
  };

  it('says the feet are in water under a water surface, with the surface’s height and the ground under them', async () => {
    const { engine, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]]);
    const s = view.waterAt(new Vector3(0, 127, 0))!;
    expect(s.surfaceY).toBeCloseTo(130, 2);
    expect(s.bedY).toBeCloseTo(125, 3);
    expect(view.waterAt(new Vector3(0, 131, 0))).toBeNull();
    view.dispose();
    engine.dispose();
  });

  it('lets a swimmer float on the tide as it falls: the surface lower at low water, and dry over it', async () => {
    // The planet's tide every 100 s: high water at a whole number of periods since the epoch.
    const clock = { ms: 100 * 17_700_000 * 1000 };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], tidePeriod: 100 };
    const { engine, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]], { 'planet.waves': 'none', 'planet.tide': '1' }, { planet, now: () => clock.ms });
    expect(view.waterAt(new Vector3(0, 129.5, 0))).not.toBeNull();
    // Half a period on: low water, a metre under the level the water is drawn at.
    clock.ms += 50_000;
    view.tick(16);
    view.tick(16);
    const s = view.waterAt(new Vector3(0, 127, 0))!;
    expect(s.surfaceY).toBeCloseTo(129, 1);
    // Above low water, under the drawn level: dry.
    expect(view.waterAt(new Vector3(0, 129.5, 0))).toBeNull();
    view.dispose();
    engine.dispose();
  });

  it('lets a swimmer ride the swell: the surface over them rises and falls with the waves', async () => {
    const { engine, camera, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]], { 'planet.waves': '2', 'planet.tide': 'none' });
    // The swimmer is the visitor: their eye just over the water they float in.
    camera.position.set(0, 128.6, 0);
    const heights: number[] = [];
    for (let i = 0; i < 12; i++) {
      view.tick(400);
      heights.push(view.waterAt(new Vector3(0, 127, 0))!.surfaceY);
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.1);
    // The swell rides under its drawn level, its crests reaching it: about its crest's height under it on average, never over it.
    const { SWELL_CREST, WATER_MOTION_DEFAULTS } = await import('../../src/scene/planet/waterMotion');
    const crest = 2 * SWELL_CREST * WATER_MOTION_DEFAULTS.waveLength;
    expect(Math.max(...heights)).toBeLessThanOrEqual(130 + 1e-6);
    expect(Math.abs(heights.reduce((s, h) => s + h, 0) / heights.length - (130 - crest))).toBeLessThan(crest * 0.6);
    view.dispose();
    engine.dispose();
  });

  it('says they are dry under ground that lies between them and the water (a cave under a lake)', async () => {
    const { engine, view } = await planetOf([['ground', 115, 125], ['ground', 128, 129, 20], ['water', 129.998, 130]]);
    expect(view.waterAt(new Vector3(0, 126, 0))).toBeNull();
    view.dispose();
    engine.dispose();
  });

  /** A planet of slabs whose water's states are kept, as the planet view hands them to the water's shaders. */
  const watched = async (slabs: [string, number, number, number?][], hints: Record<string, string> = still) => {
    const states: WaterReflectState[] = [];
    const loadWaterReflections = async (): Promise<WaterReflectModule> => ({
      createWaterReflectionsOn: () => ({ update: (st) => void states.push(structuredClone(st)), dispose: () => {} }),
    });
    const w = await planetOf(slabs, hints, { loadWaterReflections });
    w.view.tick(16);
    await w.view.idle();
    return { ...w, states, last: () => states.at(-1)! };
  };

  it('tints the view while the eye is under the water through the water’s own shaders, never the scene’s fog, and lets it go after', async () => {
    const { engine, scene, camera, view, last } = await watched([['ground', 115, 125], ['water', 129.998, 130]]);
    const before = { mode: scene.fogMode, density: scene.fogDensity };
    camera.position.set(0, 128, 0);
    for (let i = 0; i < 30; i++) view.tick(16);
    expect(last().fogDensity).toBeGreaterThan(0);
    // The scene's fog is left alone: turned on, it gives every material one more input, and on WebGPU some then pass the
    // sixteen a draw may take and are not drawn at all.
    expect(scene.fogMode).toBe(before.mode);
    expect(scene.fogDensity).toBe(before.density);
    camera.position.set(0, 132, 0);
    for (let i = 0; i < 30; i++) view.tick(16);
    expect(last().fogDensity).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('colours the water about the eye by how deep it is: darker further down, the red going first, toward blue-green', async () => {
    const { engine, camera, view, last } = await watched([['ground', 115, 125], ['water', 129.998, 130]]);
    const at = (y: number) => {
      camera.position.set(0, y, 0);
      for (let i = 0; i < 30; i++) view.tick(16);
      return last().under;
    };
    const shallow = at(129.5);
    const deep = at(125.5);
    for (let k = 0; k < 3; k++) expect(deep[k]).toBeLessThan(shallow[k]!);
    expect(deep[0]! / deep[2]!).toBeLessThan(shallow[0]! / shallow[2]!);
    view.dispose();
    engine.dispose();
  });

  it('takes the world’s look under its water: how thick, what colour, and none for none', async () => {
    const asked = { ...still, 'planet.underwater-fog': '0.2', 'planet.underwater-color': '#ff0000' };
    const { engine, camera, view, last } = await watched([['ground', 115, 125], ['water', 129.998, 130]], asked);
    camera.position.set(0, 129.9, 0);
    for (let i = 0; i < 30; i++) view.tick(16);
    expect(last().fogDensity).toBeCloseTo(0.2, 9);
    const c = last().under;
    expect(c[0]).toBeGreaterThan(5 * Math.max(c[1], c[2], 0.001));
    view.dispose();
    engine.dispose();
    const none = await watched([['ground', 115, 125], ['water', 129.998, 130]], { ...still, 'planet.underwater-fog': 'none' });
    none.camera.position.set(0, 128, 0);
    for (let i = 0; i < 30; i++) none.view.tick(16);
    expect(none.last().fogDensity).toBe(0);
    none.view.dispose();
    none.engine.dispose();
  });

  it('tells the water how it looks from under it, and how high the surface stands over an eye under it, for the caustics on its bed', async () => {
    const { engine, camera, view, last } = await watched([['ground', 115, 125], ['water', 129.998, 130]]);
    camera.position.set(0, 132, 0);
    view.tick(16);
    expect(last().overEye).toBe(0);
    camera.position.set(0, 127, 0);
    for (let i = 0; i < 30; i++) view.tick(16);
    expect(last().overEye).toBeCloseTo(130 - 127, 1);
    expect(last().eyeUnder).toBe(1);
    expect(last().fogDensity).toBeGreaterThan(0);
    view.dispose();
    engine.dispose();
  });

  it('blends the look under the water in over a few centimetres as the eye crosses the surface, and never in one frame', async () => {
    const states: WaterReflectState[] = [];
    const loadWaterReflections = async (): Promise<WaterReflectModule> => ({
      createWaterReflectionsOn: () => ({ update: (s) => void states.push(structuredClone(s)), dispose: () => {} }),
    });
    const { engine, scene, camera, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]], still, { loadWaterReflections });
    const settleAt = (y: number, n = 40) => {
      camera.position.set(0, y, 0);
      for (let i = 0; i < n; i++) view.tick(16);
      return states.at(-1)!.eyeUnder;
    };
    camera.position.set(0, 131, 0);
    view.tick(16);
    await view.idle();
    const before = scene.fogMode;
    expect(settleAt(131)).toBe(0);
    expect(scene.fogMode).toBe(before);
    // A centimetre over the surface, a little of it; a centimetre under, most of it; well under, all of it.
    const over = settleAt(130.01);
    expect(over).toBeGreaterThan(0.05);
    expect(over).toBeLessThan(0.5);
    const under = settleAt(129.99);
    expect(under).toBeGreaterThan(0.5);
    expect(under).toBeLessThan(0.95);
    expect(settleAt(129)).toBeCloseTo(1, 3);
    const full = states.at(-1)!.fogDensity;
    // Out and straight back under: never all at once.
    settleAt(131);
    expect(settleAt(129, 1)).toBeLessThan(0.5);
    expect(states.at(-1)!.fogDensity).toBeLessThan(full);
    // The swell carrying the surface a few centimetres past the eye every frame: the look holds between, it does not flash.
    settleAt(130);
    const seen: number[] = [];
    for (let i = 0; i < 30; i++) {
      camera.position.set(0, i % 2 ? 130.03 : 129.97, 0);
      view.tick(16);
      seen.push(states.at(-1)!.eyeUnder);
    }
    expect(Math.max(...seen.slice(10)) - Math.min(...seen.slice(10))).toBeLessThan(0.2);
    view.dispose();
    engine.dispose();
  });

  it('brings each mesh’s place up to date once a frame, however many lines it casts at the ground and the water', async () => {
    const { engine, scene, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]]);
    view.attachController({ feetPosition: () => new Vector3(0, 126, 0), yaw: 0, teleportFeet: () => {}, setExternalPositionControl: () => {}, applyExternalCamera: () => {} });
    view.tick(16);
    const ground = scene.meshes.find((m) => m.name === 'ground' && m.getTotalVertices() > 0)!;
    const forced = { n: 0 };
    const original = ground.computeWorldMatrix.bind(ground);
    ground.computeWorldMatrix = ((force?: boolean, camera?: unknown) => {
      if (force) forced.n++;
      return original(force, camera as never);
    }) as typeof ground.computeWorldMatrix;
    // A frame's lines: the ground under the visitor, the water over them, the fog's floor.
    view.tick(16);
    view.waterAt(new Vector3(0, 127, 0));
    expect(forced.n).toBeLessThanOrEqual(1);
    // A new frame brings it up to date again, once.
    view.tick(16);
    expect(forced.n).toBeLessThanOrEqual(2);
    view.dispose();
    engine.dispose();
  });

  it('draws the sea of a planet that does not hold the visitor over its bed: drawn smaller in another sky, its water wins every tie with its bed', async () => {
    const { engine, scene, camera, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]], still, { body: true });
    const water = scene.meshes.find((m) => m.material?.name === 'water')!.material!;
    const settle = () => {
      for (let i = 0; i < 12; i++) view.tick(16);
    };
    // Wherever the eye is, even where it would stand by the water: pulled toward the eye, never pushed behind the bed.
    camera.position.set(0, 127, 0);
    settle();
    expect(water.zOffset).toBeLessThan(0);
    expect(water.zOffsetUnits).toBeLessThan(0);
    // Held, and standing by the water, the water yields to the chunks' close by, as before.
    view.setHeld(true);
    settle();
    expect(water.zOffset).toBeGreaterThan(0);
    expect(water.zOffsetUnits).toBeGreaterThan(0);
    // Let go again: seen from elsewhere.
    view.setHeld(false);
    settle();
    expect(water.zOffset).toBeLessThan(0);
    expect(water.zOffsetUnits).toBeLessThan(0);
    view.dispose();
    engine.dispose();
  });

  it('pushes the far tiles’ ground, leaves, plants and glass back in depth where the planet holds the visitor, so blocks lying flush on them win', async () => {
    const { engine, scene, camera, view } = await planetOf([['ground', 115, 125], ['leaves', 120, 126], ['plants', 124, 125], ['glass', 124, 126]], still, { body: true });
    const of = (name: string) => scene.meshes.find((m) => m.material?.name === name)!.material!;
    const parts = ['ground', 'leaves', 'plants', 'glass'].map(of);
    const settle = () => {
      for (let i = 0; i < 12; i++) view.tick(16);
    };
    // Not held: no blocks are drawn over it, so nothing is pushed.
    camera.position.set(0, 127, 0);
    settle();
    for (const m of parts) expect([m.zOffset, m.zOffsetUnits]).toEqual([0, 0]);
    // Held, close by: a slope-scaled push and the least the depth can tell apart, as the far water has.
    view.setHeld(true);
    settle();
    for (const m of parts) {
      expect(m.zOffset).toBeGreaterThan(0);
      expect(m.zOffsetUnits).toBeGreaterThan(0);
    }
    // High up: no slope-scaled push, which at a grazing angle would put the far ground behind what stands on it.
    camera.position.set(0, 3000, 0);
    settle();
    for (const m of parts) {
      expect(m.zOffset).toBe(0);
      expect(m.zOffsetUnits).toBeGreaterThan(0);
    }
    view.setHeld(false);
    settle();
    for (const m of parts) expect([m.zOffset, m.zOffsetUnits]).toEqual([0, 0]);
    view.dispose();
    engine.dispose();
  });

  it('keeps far water over its bed from high up: the near plane rises with the eye’s height over the ground, and the water gives way to the chunks’ only close by', async () => {
    const { engine, scene, camera, view } = await planetOf([['ground', 115, 125], ['water', 129.998, 130]]);
    const water = scene.meshes.find((m) => m.material?.name === 'water')!.material!;
    // The host's own near plane, which the view gives back whenever the eye is near the ground.
    const standing = camera.minZ;
    const settle = () => {
      for (let i = 0; i < 12; i++) view.tick(16);
    };
    // Standing by the water: the near plane is the host's, so nothing beside the visitor is cut away,
    // and the terrain's water yields to the chunks' (a slope-scaled offset).
    camera.position.set(0, 127, 0);
    settle();
    expect(camera.minZ).toBeCloseTo(standing, 6);
    expect(water.zOffset).toBeGreaterThan(0);
    // Three kilometres over it: depth is spent on what is seen, not on the metre in front of the eye,
    // and the far water is not pushed behind its own bed.
    camera.position.set(0, 3000, 0);
    settle();
    expect(camera.minZ).toBeGreaterThan(10);
    expect(camera.minZ).toBeLessThan(3000 - 125);
    expect(water.zOffset).toBe(0);
    // Ties still go to the chunks' water, by the least the depth can tell apart.
    expect(water.zOffsetUnits).toBeGreaterThan(0);
    // Back down, all as it was.
    camera.position.set(0, 127, 0);
    settle();
    expect(camera.minZ).toBeCloseTo(standing, 6);
    expect(water.zOffset).toBeGreaterThan(0);
    view.dispose();
    engine.dispose();
  });
});

describe('a planet’s atmosphere in the view', () => {
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const fetchImpl = async (url: string) =>
    url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
  /** A stand-in for the code-split chunk that records what the view asks of it. */
  const fakeChunk = () => {
    const log = { created: [] as { a: Atmosphere; steps: number; lightSteps: number }[], updates: [] as { eye: Vector3; centre: Vector3; sun: Vector3; sky?: SkyFrame }[], disposed: 0, veils: 0, veiled: [] as AirVeilFrame[], veilsDisposed: 0 };
    const module: AtmosphereModule = {
      createAirVeil() {
        log.veils++;
        return { update: (v) => void log.veiled.push(v), dispose: () => void log.veilsDisposed++ };
      },
      createAtmosphere(_scene, a, opts) {
        log.created.push({ a, steps: opts.steps, lightSteps: opts.lightSteps });
        return {
          update: (eye, centre, sun, sky) => log.updates.push({ eye: eye.clone(), centre: centre.clone(), sun: sun.clone(), ...(sky ? { sky } : {}) }),
          isReady: () => true,
          dispose: () => void log.disposed++,
        };
      },
    };
    return { log, load: async () => module };
  };
  const viewWith = async (opts: { y?: number; quality?: Parameters<typeof createPlanetView>[0]['quality']; air?: string; hint?: (name: string) => string | null; worldFog?: boolean; day?: Partial<VemlPlanet>; now?: () => number } = {}) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.clearColor.set(0.55, 0.72, 0.91, 1);
    if (opts.worldFog) {
      scene.fogMode = Scene.FOGMODE_EXP;
      scene.fogDensity = 0.01;
    }
    const sunLight = new DirectionalLight('key', new Vector3(-0.5, -1, -0.6), scene);
    const camera = new FreeCamera('c', new Vector3(0, opts.y ?? 2, 0), scene);
    const chunk = fakeChunk();
    const view = await createPlanetView({
      scene, camera, planet: { ...planet, ...opts.day }, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
      atmosphere: { load: chunk.load, ...(opts.air === undefined ? {} : { air: opts.air }) },
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.quality ? { quality: opts.quality } : {}),
      ...(opts.hint ? { hint: opts.hint } : {}),
    });
    view.tick(16);
    await view.idle();
    view.tick(16);
    return { engine, scene, camera, view, chunk, sunLight };
  };

  it('draws all of its stars at any height in its hold, as space draws them outside it, so none fade in at the edge', async () => {
    const at = async (y: number) => {
      const { engine, chunk } = await viewWith({ y });
      const s = chunk.log.updates.at(-1)!.sky!.strength ?? 1;
      engine.dispose();
      return s;
    };
    expect(await at(R)).toBe(1);
    expect(await at(0.75 * R)).toBe(1);
    expect(await at(2)).toBe(1);
  });

  it('draws the planet’s air around its centre, lit by the scene’s sun, over a black sky, and lets go of it with the view', async () => {
    const { engine, scene, view, chunk, sunLight } = await viewWith();
    expect(chunk.log.created).toHaveLength(1);
    expect(chunk.log.created[0]!.a).toEqual(atmosphereOf(R));
    const last = chunk.log.updates.at(-1)!;
    // The anchor is on the ground at the arrival, so the centre is the radius straight down.
    close([last.centre.x, last.centre.y, last.centre.z], [0, -R, 0], 1e-3);
    const toSun = sunLight.direction.scale(-1).normalize();
    close([last.sun.x, last.sun.y, last.sun.z], [toSun.x, toSun.y, toSun.z], 1e-6);
    expect([scene.clearColor.r, scene.clearColor.g, scene.clearColor.b]).toEqual([0, 0, 0]);
    view.dispose();
    expect(chunk.log.disposed).toBe(1);
    // The world's own sky colour is given back.
    expect(scene.clearColor.r).toBeCloseTo(0.55, 6);
    engine.dispose();
  });

  it('veils what the eye sees with the haze and fog along its line, not the scene’s fog, and gives the world’s fog back after', async () => {
    const { engine, scene, view, chunk } = await viewWith({ worldFog: true });
    expect(chunk.log.veils).toBe(1);
    // The scene's fog, a thickness around the eye, is off while the air is drawn: the veil belongs to the place.
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);
    const v = chunk.log.veiled.at(-1)!;
    close([v.centre.x, v.centre.y, v.centre.z], [0, -R, 0], 1e-3);
    // The haze is the sky's colour, as seen in each direction: overhead, bluer than red by day; the fog is the shell's own, for a world that says nothing.
    expect(v.hazeZenith[2]).toBeGreaterThan(v.hazeZenith[0]);
    expect(v.hazeBeta).toBeCloseTo(Math.LN2 / (HAZE_HALF_SHARE * atmosphereOf(R).top), 12);
    expect(v.fog).toEqual(fogLayerOf(atmosphereOf(R), {}));
    view.dispose();
    expect(chunk.log.veilsDisposed).toBe(1);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(scene.fogDensity).toBeCloseTo(0.01, 9);
    engine.dispose();
  });

  it('hazes toward the sun brighter than away from it at dawn, as thick as the world asks, and none where it asks for none', async () => {
    const set: Record<string, string> = { 'planet.haze': '2' };
    const { engine, view, chunk } = await viewWith({ hint: (n) => set[n] ?? 'auto', day: { dayLength: 0, time: 6.3, sunLatitude: 0 } });
    const v = chunk.log.veiled.at(-1)!;
    // Toward the low sun the sky is brightest, and the haze with it.
    expect(v.hazeToward[0] + v.hazeToward[1] + v.hazeToward[2]).toBeGreaterThan(v.hazeAway[0] + v.hazeAway[1] + v.hazeAway[2]);
    expect(v.hazeBeta).toBeCloseTo((2 * Math.LN2) / (HAZE_HALF_SHARE * atmosphereOf(R).top), 12);
    set['planet.haze'] = 'none';
    view.tick(16);
    expect(chunk.log.veiled.at(-1)!.hazeBeta).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('lays the fog on the floor the world gives, or, without one, on the lowest ground about the visitor', async () => {
    const set: Record<string, string> = { 'planet.fog-floor': '300' };
    const { engine, view, chunk } = await viewWith({ hint: (n) => set[n] ?? 'auto' });
    expect(chunk.log.veiled.at(-1)!.fog.floor).toBe(300);
    view.dispose();
    engine.dispose();
    // No ground about the visitor yet: the sea's level.
    const bare = await viewWith({ hint: () => 'auto' });
    expect(bare.chunk.log.veiled.at(-1)!.fog.floor).toBe(0);
    bare.view.dispose();
    bare.engine.dispose();
  });

  it('hangs the stars the world asks for in a sky that turns with the day, and none where it asks for none', async () => {
    // A day of 24 hours, noon at longitude 0 at the epoch.
    const clock = { ms: 0 };
    const set: Record<string, string> = { 'planet.stars': '0.3', 'planet.star-seed': '42' };
    const { engine, view, chunk } = await viewWith({ hint: (n) => set[n] ?? 'auto', day: { dayLength: 86_400, time: 12, sunLatitude: 0 }, now: () => clock.ms });
    const sky = chunk.log.updates.at(-1)!.sky!;
    expect(sky).toMatchObject({ starDensity: 0.3, starSeed: 42 });
    // At noon at longitude 0, the stars' sky is the planet's own frame: the scene's up, at the arrival, is its +x.
    const up = Vector3.TransformNormal(new Vector3(0, 1, 0), sky.toStars);
    close([up.x, up.y, up.z], [1, 0, 0], 1e-9);
    // Six hours on, it has turned a quarter about the axis.
    clock.ms = 6 * 3_600_000;
    view.tick(16);
    const later = Vector3.TransformNormal(new Vector3(0, 1, 0), chunk.log.updates.at(-1)!.sky!.toStars);
    expect(Math.abs(later.x)).toBeLessThan(1e-6);
    set['planet.stars'] = 'none';
    view.tick(16);
    expect(chunk.log.updates.at(-1)!.sky!.starDensity).toBe(0);
    view.dispose();
    engine.dispose();
    // A world that says nothing gets the shell's sky.
    const auto = await viewWith({ hint: () => 'auto' });
    expect(auto.chunk.log.updates.at(-1)!.sky).toMatchObject({ starDensity: STAR_DEFAULTS.density, starSeed: STAR_DEFAULTS.seed });
    auto.view.dispose();
    auto.engine.dispose();
  });

  it('lays the fog the world asks for, live, lit by the day', async () => {
    const set: Record<string, string> = { 'planet.fog': '0.8', 'planet.fog-height': '400', 'planet.fog-color': '#ff0000', 'planet.fog-patchiness': '0' };
    // A day of 24 hours, noon at longitude 0 at the epoch.
    const clock = { ms: 0 };
    const { engine, view, chunk } = await viewWith({ hint: (n) => set[n] ?? 'auto', day: { dayLength: 86_400, time: 12, sunLatitude: 0 }, now: () => clock.ms });
    const a = atmosphereOf(R);
    expect(chunk.log.veiled.at(-1)!.fog).toEqual(fogLayerOf(a, { amount: 0.8, height: 400, color: [1, 0, 0], patchiness: 0 }));
    const noonLight = chunk.log.veiled.at(-1)!.fogLight;
    set['planet.fog'] = 'none';
    view.tick(16);
    expect(chunk.log.veiled.at(-1)!.fog.amount).toBe(0);
    set['planet.fog'] = '0.8';
    clock.ms = 12 * 3_600_000;
    view.tick(16);
    // At night the fog is lit only by what is left of the sky's light.
    expect(Math.max(...chunk.log.veiled.at(-1)!.fogLight)).toBeLessThan(Math.max(...noonLight) * 0.3);
    view.dispose();
    engine.dispose();
  });

  it('draws the air as high as the world says, or none at all, leaving the world’s own sky and fog', async () => {
    const high = await viewWith({ air: '9000' });
    expect(high.chunk.log.created[0]!.a).toEqual(atmosphereOf(R, { top: 9000 }));
    high.view.dispose();
    high.engine.dispose();
    const auto = await viewWith({ air: 'auto' });
    expect(auto.chunk.log.created[0]!.a).toEqual(atmosphereOf(R));
    auto.view.dispose();
    auto.engine.dispose();
    const none = await viewWith({ air: 'none' });
    expect(none.chunk.log.created).toHaveLength(0);
    expect(none.scene.clearColor.r).toBeCloseTo(0.55, 6);
    expect(none.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    none.view.dispose();
    none.engine.dispose();
    // Air reaching nowhere is no air: nothing drawn, and no haze of infinite thickness.
    const zero = await viewWith({ air: '0' });
    expect(zero.chunk.log.created).toHaveLength(0);
    expect(zero.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    zero.view.dispose();
    zero.engine.dispose();
  });

  it('takes as many samples of the air as the quality tier allows', async () => {
    const { engine, view, chunk } = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, sky: { steps: 6, lightSteps: 2 } } });
    expect(chunk.log.created[0]).toMatchObject({ steps: 6, lightSteps: 2 });
    view.dispose();
    engine.dispose();
  });

  it('reaches the far side of the air on a planet whose air is higher than its mountains', () => {
    // Aurelia: radius 65 km, air to 15.6 km. Looking level from the ground, the air's far edge is this far away.
    const r = 65_000, top = 0.24 * r;
    const edge = Math.sqrt((r + top) ** 2 - r * r);
    expect(farPlane(r + 2, r, top)).toBeGreaterThanOrEqual(edge);
    // Without air, the view is as it was.
    expect(farPlane(r + 2, r)).toBe(farPlane(r + 2, r, 0));
  });
});

describe('a planet’s clouds in the view', () => {
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const fetchImpl = async (url: string) =>
    url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
  const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };
  const auto: CloudHints = { cover: 'auto', altitude: [], size: [], wind: [], color: [], opacity: [], shadow: [] };
  /** A stand-in for the code-split clouds chunk that records what the view asks of it. */
  const fakeClouds = () => {
    const log = {
      loads: 0,
      created: [] as { layer: CloudLayer; octaves: number; volume?: { steps: number; lightSteps: number; scale?: number } | undefined }[],
      layers: [] as { at: number; layer: CloudLayer }[],
      updates: [] as { at: number; centre: Vector3; timeS: number; toPlanet: Matrix; haze: { beta: number; height: number; planetRadius: number }; strength?: number | undefined }[],
      disposed: [] as number[],
      shadows: { created: 0, layers: [] as CloudLayer[][], updates: 0, disposed: 0 },
    };
    const module: CloudsModule = {
      createClouds(_scene, layer, opts) {
        const at = log.created.length;
        log.created.push({ layer, octaves: opts.octaves, volume: opts.volume });
        return {
          setLayer: (l) => void log.layers.push({ at, layer: l }),
          update: (_eye, centre, toPlanet, _sun, timeS, haze, strength) => void log.updates.push({ at, centre: centre.clone(), timeS, toPlanet: toPlanet.clone(), haze, strength }),
          isReady: () => true,
          dispose: () => void log.disposed.push(at),
        };
      },
      createCloudShadows() {
        log.shadows.created++;
        return {
          setLayers: (ls) => void log.shadows.layers.push(ls),
          update: () => void log.shadows.updates++,
          dispose: () => void log.shadows.disposed++,
        };
      },
    };
    return { log, load: async () => (log.loads++, module) };
  };
  const viewWith = async (opts: { clouds?: () => CloudHints; hint?: (name: string) => string | null; air?: string; quality?: Parameters<typeof createPlanetView>[0]['quality']; y?: number } = {}) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, opts.y ?? 2, 0), scene);
    const clouds = fakeClouds();
    const view = await createPlanetView({
      scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
      atmosphere: { load: async () => sky, loadClouds: clouds.load, ...(opts.air === undefined ? {} : { air: opts.air }) },
      ...(opts.clouds ? { clouds: opts.clouds } : {}),
      ...(opts.hint ? { hint: opts.hint } : {}),
      ...(opts.quality ? { quality: opts.quality } : {}),
    });
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        view.tick(500);
        await view.idle();
      }
    };
    await settle();
    return { engine, view, clouds, settle };
  };
  const air = atmosphereOf(R);

  it('draws its clouds whole however high the eye rises in its hold, as the air seen from outside draws them too', async () => {
    const strengthAt = async (y: number) => {
      const { engine, clouds } = await viewWith({ clouds: () => auto, y });
      const s = clouds.log.updates.at(-1)!.strength ?? 1;
      engine.dispose();
      return s;
    };
    expect(await strengthAt(2)).toBe(1);
    expect(await strengthAt(0.75 * R)).toBe(1);
    expect(await strengthAt(0.98 * R)).toBe(1);
  });

  it('draws the shell’s two layers for a world that leaves them to it, around the planet’s centre, in the planet’s frame', async () => {
    const { engine, view, clouds } = await viewWith({ clouds: () => auto });
    expect(clouds.log.loads).toBe(1);
    expect(clouds.log.created.map((c) => c.layer)).toEqual(cloudLayersOf(air, [{}, {}]));
    const last = clouds.log.updates.filter((u) => u.at === 0).at(-1)!;
    close([last.centre.x, last.centre.y, last.centre.z], [0, -R, 0], 1e-3);
    // The turn to the planet's frame takes the scene's up, at the arrival (latitude 0, longitude 0), to the planet's +x.
    const up = Vector3.TransformNormal(new Vector3(0, 1, 0), last.toPlanet);
    close([up.x, up.y, up.z], [1, 0, 0], 1e-9);
    // Far cloud is lost in the haze as far ground is: the same haze, summed along the eye's line.
    expect(last.haze).toEqual({ beta: Math.LN2 / (HAZE_HALF_SHARE * air.top), height: air.rayleighHeight, planetRadius: R });
    // Time goes on, so the wind moves them.
    expect(last.timeS).toBeGreaterThan(clouds.log.updates[0]!.timeS);
    expect(clouds.log.updates.some((u) => u.at === 1)).toBe(true);
    view.dispose();
    expect(clouds.log.disposed.sort()).toEqual([0, 1]);
    engine.dispose();
  });

  it('takes the world’s every value for each layer, and a change to them at once, layers added and taken away', async () => {
    let hints: CloudHints = { ...auto, cover: [0.7], altitude: [900], size: [4000], wind: [-12], color: [[0.4, 0.9, 0.5]], opacity: [0.8], shadow: [0.3] };
    const { engine, view, clouds, settle } = await viewWith({ clouds: () => hints });
    expect(clouds.log.created.map((c) => c.layer)).toEqual(cloudLayersOf(air, [{ cover: 0.7, altitude: 900, size: 4000, wind: -12, color: [0.4, 0.9, 0.5], opacity: 0.8, shadow: 0.3 }]));
    hints = { ...hints, cover: [0.2], wind: [30] };
    await settle();
    expect(clouds.log.layers.filter((l) => l.at === 0).at(-1)!.layer).toMatchObject({ cover: 0.2, wind: 30, altitude: 900 });
    // A second layer: drawn as well.
    hints = { ...hints, cover: [0.2, 0.5], altitude: [900, 5000] };
    await settle();
    expect(clouds.log.created).toHaveLength(2);
    expect(clouds.log.created[1]!.layer).toMatchObject({ cover: 0.5, altitude: 5000 });
    // Back to one: the second is let go.
    hints = { ...hints, cover: [0.2] };
    await settle();
    expect(clouds.log.disposed).toEqual([1]);
    // Cleared by a script: none drawn.
    hints = { ...hints, cover: 'none' };
    await settle();
    expect(clouds.log.layers.filter((l) => l.at === 0).at(-1)!.layer.cover).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('shades the ground under the layers there are, as they are now, and lets go of the shading with the view', async () => {
    let hints: CloudHints = { ...auto, cover: [0.6, 0.3], shadow: [0.7, 0.2] };
    const { engine, view, clouds, settle } = await viewWith({ clouds: () => hints });
    expect(clouds.log.shadows.created).toBe(1);
    expect(clouds.log.shadows.layers.at(-1)).toEqual(cloudLayersOf(air, [{ cover: 0.6, shadow: 0.7 }, { cover: 0.3, shadow: 0.2 }]));
    expect(clouds.log.shadows.updates).toBeGreaterThan(0);
    hints = { ...hints, cover: 'none' };
    await settle();
    expect(clouds.log.shadows.layers.at(-1)!.every((l) => l.cover === 0)).toBe(true);
    view.dispose();
    expect(clouds.log.shadows.disposed).toBe(1);
    engine.dispose();
  });

  it('reads the clouds from the world’s client hints in force, as a host hands them over', async () => {
    const set: Record<string, string> = { 'planet.clouds': '0.6', 'planet.wind': '-5' };
    const { engine, view, clouds } = await viewWith({ hint: (name) => set[name] ?? 'auto' });
    expect(clouds.log.created).toHaveLength(1);
    expect(clouds.log.created[0]!.layer).toMatchObject({ cover: 0.6, wind: -5, size: CLOUD_DEFAULTS.size });
    view.dispose();
    engine.dispose();
  });

  it('never fetches the clouds for a world without them, or a planet without air', async () => {
    const without = await viewWith();
    expect(without.clouds.log.loads).toBe(0);
    without.view.dispose();
    without.engine.dispose();
    const clear = await viewWith({ clouds: () => ({ ...auto, cover: 'none' }) });
    expect(clear.clouds.log.loads).toBe(0);
    clear.view.dispose();
    clear.engine.dispose();
    const airless = await viewWith({ clouds: () => ({ ...auto, cover: [0.8] }), air: 'none' });
    expect(airless.clouds.log.loads).toBe(0);
    airless.view.dispose();
    airless.engine.dispose();
  });

  it('draws the clouds as volumes where the quality tier marches them and the world does not turn that off, as thick as the world says', async () => {
    const tier = (cloudVolume: boolean) => ({ chunkRadius: 6, maxScreenError: 12, keepTiles: 96, textures: true, sky: { steps: 16, lightSteps: 4, cloudOctaves: 5, cloudVolume, cloudSteps: 40, cloudLightSteps: 5 } });
    const high = await viewWith({ clouds: () => auto, quality: tier(true) });
    expect(high.clouds.log.created.map((c) => c.volume)).toEqual([{ steps: 40, lightSteps: 5, scale: 1 }, { steps: 40, lightSteps: 5, scale: 1 }]);
    high.view.dispose();
    high.engine.dispose();
    // A tier that does not march them draws the flat layers.
    const medium = await viewWith({ clouds: () => auto, quality: tier(false) });
    expect(medium.clouds.log.created.every((c) => c.volume === undefined)).toBe(true);
    medium.view.dispose();
    medium.engine.dispose();
    // A world that turns the volume off gets the flat layers on any tier, and its thickness where it gives one.
    const set: Record<string, string> = { 'planet.cloud-volume': 'off' };
    const off = await viewWith({ hint: (n) => set[n] ?? 'auto', quality: tier(true) });
    expect(off.clouds.log.created.every((c) => c.volume === undefined)).toBe(true);
    off.view.dispose();
    off.engine.dispose();
    const thick = await viewWith({ hint: (n) => ({ 'planet.cloud-thickness': '400 auto' })[n] ?? 'auto', quality: tier(true) });
    expect(thick.clouds.log.created[0]!.layer.thickness).toBe(400);
    expect(thick.clouds.log.created[1]!.layer.thickness).toBe(cloudLayersOf(air, [{}, {}])[1]!.thickness);
    thick.view.dispose();
    thick.engine.dispose();
    // Marched at the tier's share of the screen, or at the world's (planet.cloud-detail).
    const scaled = { ...tier(true), sky: { ...tier(true).sky, cloudScale: 0.5 } };
    const half = await viewWith({ clouds: () => auto, quality: scaled });
    expect(half.clouds.log.created.map((c) => c.volume?.scale)).toEqual([0.5, 0.5]);
    half.view.dispose();
    half.engine.dispose();
    const full = await viewWith({ hint: (n) => ({ 'planet.cloud-detail': 'full' })[n] ?? 'auto', quality: scaled });
    expect(full.clouds.log.created.map((c) => c.volume?.scale)).toEqual([1, 1]);
    full.view.dispose();
    full.engine.dispose();
  });

  it('varies the clouds’ bases as much as the world says for each layer, the shell’s amount where it says nothing', async () => {
    const varied = await viewWith({ hint: (n) => ({ 'planet.cloud-base-variety': '0 0.9' })[n] ?? 'auto' });
    expect(varied.clouds.log.created.map((c) => c.layer.baseVariety)).toEqual([0, 0.9]);
    varied.view.dispose();
    varied.engine.dispose();
    const auto = await viewWith({ hint: (n) => ({ 'planet.clouds': '0.5 0.2' })[n] ?? 'auto' });
    expect(auto.clouds.log.created[0]!.layer.baseVariety).toBe(CLOUD_DEFAULTS.baseVariety);
    expect(CLOUD_DEFAULTS.baseVariety).toBeGreaterThan(0);
    auto.view.dispose();
    auto.engine.dispose();
  });

  it('draws as much of the clouds’ detail as the quality tier allows', async () => {
    const { engine, view, clouds } = await viewWith({ clouds: () => auto, quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, sky: { steps: 6, lightSteps: 2, cloudOctaves: 2 } } });
    expect(clouds.log.created.every((c) => c.octaves === 2)).toBe(true);
    view.dispose();
    engine.dispose();
  });
});

describe('a planet’s day in the view', () => {
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const fetchImpl = async (url: string) =>
    url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
  const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };
  /** A view of a planet declaring `day` on its `planet:planet`, its visitor's clock reading `clock.ms`. */
  const viewWith = async (
    day: Partial<Pick<VemlPlanet, 'dayLength' | 'time' | 'sunLatitude' | 'tidePeriod'>>,
    opts: { light?: boolean; hints?: Record<string, string>; clock?: { ms: number }; spawn?: [number, number] } = {},
  ) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const sun = opts.light === false ? null : new DirectionalLight('key', new Vector3(-0.5, -1, -0.6), scene);
    if (sun) sun.intensity = 0.8;
    const fill = new HemisphericLight('fill', new Vector3(0, 1, 0), scene);
    fill.intensity = 0.7;
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const set = { ...opts.hints };
    const clock = opts.clock ?? { ms: Date.parse('2026-10-14T00:00:00Z') };
    const view = await createPlanetView({
      scene, camera, planet: { ...planet, ...day, ...(opts.spawn ? { spawn: opts.spawn } : {}) }, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
      atmosphere: { load: async () => sky },
      hint: (name) => set[name] ?? 'auto',
      now: () => clock.ms,
    });
    view.tick(16);
    await view.idle();
    view.tick(16);
    const light = () => scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight;
    return { engine, scene, view, set, light, fill, clock };
  };
  const still = { dayLength: 0, sunLatitude: 0 };
  /** The direction the sun's light travels in the scene at the arrival (latitude 0, longitude 0): up +y, east −x, north −z. */
  const lightAtArrival = (s: Vec3): number[] => [s[2], -s[0], s[1]];

  it('lights the ground from overhead at noon, as bright as the world’s sun in full day', async () => {
    const { engine, view, light } = await viewWith({ ...still, time: 12 });
    const d = light().direction.normalizeToNew();
    close([d.x, d.y, d.z], [0, -1, 0], 1e-6);
    expect(light().intensity).toBeGreaterThan(0.8 * 0.9);
    expect(light().intensity).toBeLessThanOrEqual(0.8 + 1e-9);
    view.dispose();
    engine.dispose();
  });

  it('rises in the east, reddened by the air it comes through, and leaves the night dark', async () => {
    const dawn = await viewWith({ ...still, time: 6.2 });
    // The scene's east is −x, so light from the east travels toward +x.
    expect(dawn.light().direction.normalizeToNew().x).toBeGreaterThan(0.9);
    const c = dawn.light().diffuse;
    expect(c.r).toBeGreaterThan(c.b * 1.5);
    dawn.view.dispose();
    dawn.engine.dispose();
    const night = await viewWith({ ...still, time: 0 });
    expect(night.light().intensity).toBe(0);
    expect(night.fill.intensity).toBeLessThan(0.7 * 0.25);
    expect(night.fill.intensity).toBeGreaterThan(0);
    night.view.dispose();
    // The world's own lights are given back as they were.
    expect(night.fill.intensity).toBeCloseTo(0.7, 9);
    night.engine.dispose();
  });

  it('turns with the day the planet declares, by the visitor’s clock, not by how long the view has been open', async () => {
    // Noon at the epoch, a twenty-minute day: a whole number of days since then, it is noon at longitude 0.
    const days = 1200 * 1_475_000 * 1000;
    const { engine, view, light, clock } = await viewWith({ time: 12, dayLength: 1200, sunLatitude: 0 }, { clock: { ms: days } });
    close(light().direction.normalizeToNew().asArray(), [0, -1, 0], 1e-6);
    // The view's frames do not move the sun; the clock does. A quarter of a day later: six in the evening, the sun in
    // the west, so its light travels east (−x).
    for (let i = 0; i < 30; i++) view.tick(10_000);
    close(light().direction.normalizeToNew().asArray(), [0, -1, 0], 1e-6);
    clock.ms = days + 300_000;
    view.tick(16);
    expect(light().direction.normalizeToNew().x).toBeLessThan(-0.9);
    // Half a day on: midnight, the sun under the visitor, its light coming up through the planet.
    clock.ms = days + 600_000;
    view.tick(16);
    close(light().direction.normalizeToNew().asArray(), [0, 1, 0], 1e-6);
    expect(light().intensity).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('shows two visitors the same sun at the same instant, however long each has had the world open', async () => {
    const start = Date.parse('2026-10-14T09:13:00Z');
    const day = { time: 3, dayLength: 5400, sunLatitude: 12 };
    const early = await viewWith(day, { clock: { ms: start } });
    for (let i = 0; i < 40; i++) early.view.tick(10_000);
    // The second arrives later, somewhere else on the planet; both read the planet's hour at one instant.
    const late = await viewWith(day, { clock: { ms: start + 400_000 }, spawn: [0, 0] });
    early.clock.ms = late.clock.ms = start + 1_234_000;
    early.view.tick(16);
    late.view.tick(16);
    close(early.light().direction.normalizeToNew().asArray(), late.light().direction.normalizeToNew().asArray(), 1e-9);
    // And it is the hour the formula gives, the sun over noon's longitude at the season's latitude.
    const hour = (3 + (24 * (start / 1000 + 1234)) / 5400) % 24;
    const want = sunDirection({ hour, dayLength: 0, sunLatitude: 12 }, 0);
    close(early.light().direction.normalizeToNew().asArray(), lightAtArrival(want), 1e-6);
    for (const v of [early, late]) {
      v.view.dispose();
      v.engine.dispose();
    }
  });

  it('keeps the shell’s own day for a planet that declares no day-length: mid-morning where the visitor arrives', async () => {
    const { engine, view, light } = await viewWith({ time: 0 });
    // The time alone declares no day: the visitor arrives in the morning sun, not at midnight.
    expect(light().intensity).toBeGreaterThan(0);
    const want = sunDirection({ hour: DAY_DEFAULTS.arrivalHour, dayLength: 0, sunLatitude: 0 }, 0);
    close(light().direction.normalizeToNew().asArray(), lightAtArrival(want), 1e-3);
    view.dispose();
    engine.dispose();
  });

  it('takes no day from the world’s client hints: the hour, the day and the season are the planet’s', async () => {
    const { engine, view, light } = await viewWith({ ...still, time: 12 }, { hints: { 'planet.time': '0', 'planet.day-length': '1200', 'planet.sun-latitude': '45' } });
    close(light().direction.normalizeToNew().asArray(), [0, -1, 0], 1e-6);
    expect(light().intensity).toBeGreaterThan(0.7);
    view.dispose();
    engine.dispose();
  });

  it('lets the sky light the day as much as the world asks: by default less than the sun, so shadows show', async () => {
    const noon = await viewWith({ ...still, time: 12 });
    expect(noon.fill.intensity).toBeCloseTo(0.7 * SKY_LIGHT_DEFAULT, 9);
    expect(SKY_LIGHT_DEFAULT).toBeLessThan(1);
    noon.view.dispose();
    noon.engine.dispose();
    const full = await viewWith({ ...still, time: 12 }, { hints: { 'planet.sky-light': '1' } });
    expect(full.fill.intensity).toBeCloseTo(0.7, 9);
    full.view.dispose();
    full.engine.dispose();
  });

  it('gives a planet whose world has no directional light a sun of its own, and takes it away with the view', async () => {
    const { engine, scene, view, light } = await viewWith({ ...still, time: 12 }, { light: false });
    expect(light()).toBeDefined();
    view.dispose();
    expect(scene.lights.some((l) => l.getClassName() === 'DirectionalLight')).toBe(false);
    engine.dispose();
  });
});

describe('the sun’s light in the eye', () => {
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  /** A stand-in for the code-split effects chunk that records what the view asks of it. */
  const fakeEffects = () => {
    const log = { loads: 0, created: [] as { bloom: boolean }[], updates: [] as { flare: number; bloom: number }[], disposed: 0 };
    const module: SunEffectsModule = {
      createSunEffects(_scene, _camera, opts) {
        log.created.push({ bloom: opts.bloom });
        return {
          update: (_eye, _sun, flare, bloom) => void log.updates.push({ flare, bloom }),
          dispose: () => void log.disposed++,
        };
      },
    };
    return { log, load: async () => (log.loads++, module) };
  };
  /** A planet whose one tile holds ground slabs, [bottom, top] in metres of altitude over the arrival (latitude 0, longitude 0). */
  /** A view at `hour` at longitude 0, the planet's sun held still over the equator. */
  const viewWith = async (hour: number, hints: Record<string, string>, slabs: [number, number][] = [[115, 125]], quality?: Parameters<typeof createPlanetView>[0]['quality']) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 130, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      for (const [bottom, top] of slabs) {
        const mat = new StandardMaterial('ground', scene);
        scene.removeMaterial(mat);
        c.materials.push(mat);
        const m = CreateBox('ground', { width: top - bottom, depth: 400, height: 400 }, scene);
        scene.removeMesh(m);
        m.position.set(R + (top + bottom) / 2, 0, 0);
        m.material = mat;
        c.meshes.push(m);
      }
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], dayLength: 0, time: hour, sunLatitude: 0 };
    const fx = fakeEffects();
    const veiled: AirVeilFrame[] = [];
    const sky: AtmosphereModule = {
      createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }),
      createAirVeil: () => ({ update: (v) => void veiled.push(v), dispose: () => {} }),
    };
    const set: Record<string, string> = { ...hints };
    const view = await createPlanetView({
      scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {},
      atmosphere: { load: async () => sky, loadEffects: fx.load },
      hint: (name) => set[name] ?? 'auto',
      ...(quality ? { quality } : {}),
    });
    for (let i = 0; i < 30; i++) {
      view.tick(16);
      await view.idle();
    }
    return { engine, view, fx, veiled };
  };
  const last = (fx: ReturnType<typeof fakeEffects>) => fx.log.updates.at(-1)!;

  it('flares when the sun is up and in clear view, as strongly as the world asks, and not at night', async () => {
    const noon = await viewWith(12, {});
    expect(noon.fx.log.loads).toBe(1);
    expect(last(noon.fx).flare).toBeGreaterThan(0.9);
    noon.view.dispose();
    expect(noon.fx.log.disposed).toBe(1);
    noon.engine.dispose();
    const half = await viewWith(12, { 'planet.sun-flare': '0.5' });
    expect(last(half.fx).flare).toBeGreaterThan(0.45);
    expect(last(half.fx).flare).toBeLessThanOrEqual(0.5);
    half.view.dispose();
    half.engine.dispose();
    // At night, with no ground to stand between: the planet itself is in the way, as from orbit.
    const night = await viewWith(0, {}, []);
    expect(last(night.fx).flare).toBe(0);
    night.view.dispose();
    night.engine.dispose();
  });

  it('lays the fog on the lowest ground found about the visitor', async () => {
    // The ground slab's top is 125 m over altitude 0 under the visitor and about them.
    const { engine, view, veiled } = await viewWith(12, {});
    // The floor eases toward what each round of looks finds: given a few rounds, it settles.
    for (let i = 0; i < 90; i++) view.tick(16);
    expect(veiled.at(-1)!.fog.floor).toBeCloseTo(125, 0);
    view.dispose();
    engine.dispose();
  });

  it('does not flare with the ground in the way of the sun', async () => {
    // Noon, the sun overhead, and a roof of ground over the visitor.
    const { engine, view, fx } = await viewWith(12, {}, [[115, 125], [200, 210]]);
    expect(last(fx).flare).toBeLessThan(0.05);
    view.dispose();
    engine.dispose();
  });

  it('blooms as much as the world asks, where the quality tier allows, and fetches nothing for a world that wants neither', async () => {
    const some = await viewWith(12, { 'planet.bloom': '0.4' });
    expect(some.fx.log.created[0]!.bloom).toBe(true);
    expect(last(some.fx).bloom).toBeCloseTo(0.4, 9);
    some.view.dispose();
    some.engine.dispose();
    const low = await viewWith(12, {}, [[115, 125]], { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, sky: { steps: 6, lightSteps: 2, cloudOctaves: 2, bloom: false } });
    expect(low.fx.log.created[0]!.bloom).toBe(false);
    expect(last(low.fx).bloom).toBe(0);
    low.view.dispose();
    low.engine.dispose();
    const neither = await viewWith(12, { 'planet.sun-flare': 'none', 'planet.bloom': 'none' });
    expect(neither.fx.log.loads).toBe(0);
    neither.view.dispose();
    neither.engine.dispose();
  });
});

describe('the eye on a planet', () => {
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  /** A stand-in for the code-split eye chunk that records what the view asks of it. */
  const fakeEye = () => {
    const log = { loads: 0, created: [] as { sunbeams: boolean }[], frames: [] as EyeFrame[], disposed: 0 };
    const module: EyeModule = {
      createEye(_scene, _camera, opts) {
        log.created.push({ sunbeams: opts.sunbeams });
        return { update: (f) => void log.frames.push(f), dispose: () => void log.disposed++ };
      },
    };
    return { log, load: async () => (log.loads++, module) };
  };
  /** A view at `hour` at longitude 0, the planet's sun held still over the equator. */
  const viewWith = async (hour: number, hints: Record<string, string>, quality?: Parameters<typeof createPlanetView>[0]['quality']) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 130, 0), scene);
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async () => new AssetContainer(scene);
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], dayLength: 0, time: hour, sunLatitude: 0 };
    const eye = fakeEye();
    const sky: AtmosphereModule = {
      createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }),
      createAirVeil: () => ({ update: () => {}, dispose: () => {} }),
    };
    const set: Record<string, string> = { ...hints };
    const view = await createPlanetView({
      scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {},
      atmosphere: { load: async () => sky, loadEye: eye.load },
      hint: (name) => set[name] ?? 'auto',
      ...(quality ? { quality } : {}),
    });
    for (let i = 0; i < 30; i++) {
      view.tick(16);
      await view.idle();
    }
    return { engine, view, eye };
  };
  const tier = (eyeAdaptation: boolean, sunbeams: boolean) => ({ chunkRadius: 2, maxScreenError: 32, keepTiles: 16, eyeAdaptation, sunbeams });
  const last = (eye: ReturnType<typeof fakeEye>) => eye.log.frames.at(-1)!;

  it('adapts by default, with the frame’s time, and is given back with the view', async () => {
    const { engine, view, eye } = await viewWith(12, {});
    expect(eye.log.loads).toBe(1);
    expect(last(eye).exposure).toEqual({ mode: 'auto', speed: 1, min: EYE.min, max: EYE.max });
    expect(last(eye).dtS).toBeCloseTo(0.016, 9);
    view.dispose();
    expect(eye.log.disposed).toBe(1);
    engine.dispose();
  });

  it('holds the exposure the world fixes', async () => {
    const { engine, view, eye } = await viewWith(12, { 'planet.exposure': '1.5', 'planet.adaptation-speed': '3' });
    expect(last(eye).exposure).toEqual({ mode: 'fixed', value: 1.5 });
    view.dispose();
    engine.dispose();
  });

  it('sees the sun’s beams only on a tier that draws them, with the sun’s height, and fetches nothing on a tier that wants neither', async () => {
    // Without a tier, the high tier's: no beams.
    const high = await viewWith(7, {});
    expect(high.eye.log.created[0]!.sunbeams).toBe(false);
    expect(last(high.eye).sunbeams).toBe(0);
    high.view.dispose();
    high.engine.dispose();
    const ultra = await viewWith(7, { 'planet.sunbeams': '0.6' }, tier(true, true));
    expect(ultra.eye.log.created[0]!.sunbeams).toBe(true);
    expect(last(ultra.eye).sunbeams).toBeCloseTo(0.6, 9);
    // Morning: the sun a little over the horizon, and toward it in the scene.
    expect(last(ultra.eye).sunHeight).toBeGreaterThan(0.05);
    expect(last(ultra.eye).sunHeight).toBeLessThan(0.5);
    expect(last(ultra.eye).sun.length()).toBeCloseTo(1, 6);
    ultra.view.dispose();
    ultra.engine.dispose();
    const night = await viewWith(0, {}, tier(true, true));
    expect(last(night.eye).sunHeight).toBeLessThan(0);
    night.view.dispose();
    night.engine.dispose();
    const low = await viewWith(7, {}, tier(false, false));
    expect(low.eye.log.loads).toBe(0);
    low.view.dispose();
    low.engine.dispose();
    const off = await viewWith(7, { 'planet.exposure': '1', 'planet.sunbeams': 'none' }, tier(true, true));
    expect(off.eye.log.loads).toBe(0);
    off.view.dispose();
    off.engine.dispose();
  });
});

describe('the sun’s shadows on a planet', () => {
  const surface = { scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1', tilesPerFaceEdge: 32, tileBlocks: 1227, areasPerFaceEdge: 2, altitudeZeroY: -0.5, areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb' }] };
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json', surface };
  const shadowChunk = () => import('../../src/scene/shadowChunk');
  /** A planet with one area whose chunk 0_128_0 holds a slab of blocks, a terrain tile over it, and a sun. */
  const areaWorld = async (opts: { sunShadows?: () => boolean; mapSize?: number; worldGenerator?: boolean; loads?: { n: number }; light?: boolean; hint?: (name: string) => string | null; water?: boolean; reach?: () => number; day?: Partial<VemlPlanet>; now?: () => number } = {}) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    const theSun = opts.light === false ? undefined : new DirectionalLight('sun', new Vector3(-0.4, -1, -0.3), scene);
    const cs = readCubeSphere(surface, 'https://x.example/p.json').surface!;
    const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('/chunk/') && !/_128_/.test(url)) return new Response(null, { status: 204 });
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      const chunk = /\/(-?\d+)_(-?\d+)_(-?\d+)\.glb$/.exec(name);
      if (chunk) {
        const m = CreateBox('blocks', { width: 16, depth: 16, height: 1 }, scene);
        scene.removeMesh(m);
        m.position.set(Number(chunk[1]) + 7.5, Number(chunk[2]) + 1, Number(chunk[3]) + 7.5);
        m.material = mat;
        c.meshes.push(m);
        if (opts.water) {
          const wet = new StandardMaterial('water', scene);
          scene.removeMaterial(wet);
          c.materials.push(wet);
          const w = CreateBox('pond', { width: 16, depth: 16, height: 0.1 }, scene);
          scene.removeMesh(w);
          w.position.set(Number(chunk[1]) + 7.5, Number(chunk[2]) + 1.6, Number(chunk[3]) + 7.5);
          w.material = wet;
          c.meshes.push(w);
        }
        return c;
      }
      const positions: number[] = [];
      const indices: number[] = [];
      const n = 25;
      for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) positions.push(...areaToPlanet(cs, R, slot, [-48 + 4 * i, 129.5, -48 + 4 * k]));
      for (let k = 0; k < n - 1; k++)
        for (let i = 0; i < n - 1; i++) {
          const a = k * n + i;
          indices.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
        }
      const m = new Mesh('tile', scene);
      scene.removeMesh(m);
      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.applyToMesh(m);
      m.material = mat;
      c.meshes.push(m);
      return c;
    };
    // A world that declared its own light casting shadows: its generator is already on the sun.
    const theWorlds = opts.worldGenerator && theSun ? new (await shadowChunk()).ShadowGenerator(512, theSun) : undefined;
    const at = geoOf(areaToPlanet(cs, R, slot, [0, 129.5, 0]), R);
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [at.lat, at.lon], entries: [], sites: [], ...opts.day };
    const loads = opts.loads ?? { n: 0 };
    const view = await createPlanetView({
      scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {},
      shadows: { mapSize: opts.mapSize ?? 1024, load: () => (loads.n++, shadowChunk()) },
      ...(opts.sunShadows ? { sunShadows: opts.sunShadows } : {}),
      ...(opts.hint ? { hint: opts.hint } : {}),
      ...(opts.reach ? { shadowReach: opts.reach } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    let feet = new Vector3(0, 0, 0);
    view.attachController({ feetPosition: () => feet.clone(), yaw: 0, teleportFeet: (p) => void (feet = p.clone()), setExternalPositionControl: () => {}, applyExternalCamera: () => {} });
    const settle = async (n = 60) => {
      for (let i = 0; i < n; i++) {
        view.tick(16);
        await view.idle();
      }
    };
    await settle();
    // The sun: the world's, or the one the view lights a world without a light with.
    const sun = () => scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight;
    const generator = () => (sun()?.getShadowGenerator() as ShadowGenerator | null) ?? null;
    const casting = () => generator()?.getShadowMap()?.renderList ?? [];
    return { engine, scene, camera, sun, view, settle, generator, casting, theWorlds, loads, at };
  };

  it('lets the blocks cast the sun’s shadows and receive them, and the far terrain receive them', async () => {
    const w = await areaWorld({ sunShadows: () => true });
    expect(w.generator()).toBeTruthy();
    const blocks = w.scene.meshes.filter((m) => m.name === 'blocks');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((m) => w.casting().includes(m))).toBe(true);
    expect(blocks.every((m) => m.receiveShadows)).toBe(true);
    const tiles = w.scene.meshes.filter((m) => m.name === 'tile' && m.getTotalVertices() > 0);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every((m) => m.receiveShadows)).toBe(true);
    // The far terrain is too coarse to cast: the blocks are the ground near the visitor.
    expect(tiles.some((m) => w.casting().includes(m))).toBe(false);
    w.view.dispose();
    // The view's own generator goes with it.
    expect(w.generator()).toBeFalsy();
    w.engine.dispose();
  });

  it('casts nothing, and fetches no shadow code, where the world turns the sun’s shadows off or the visitor’s device has none', async () => {
    const off = await areaWorld({ sunShadows: () => false });
    expect(off.generator()).toBeFalsy();
    expect(off.loads.n).toBe(0);
    off.view.dispose();
    off.engine.dispose();
    const none = await areaWorld({ sunShadows: () => true, mapSize: 0 });
    expect(none.generator()).toBeFalsy();
    expect(none.loads.n).toBe(0);
    none.view.dispose();
    none.engine.dispose();
    // Without a word from the host, off.
    const unsaid = await areaWorld();
    expect(unsaid.generator()).toBeFalsy();
    unsaid.view.dispose();
    unsaid.engine.dispose();
  });

  it('takes from the world’s hints whether the sun casts and how far, on by the shell’s default', async () => {
    const asked = (set: Record<string, string>) => (name: string) => set[name] ?? 'auto';
    const auto = await areaWorld({ hint: asked({}) });
    expect(auto.generator()).toBeTruthy();
    auto.view.dispose();
    auto.engine.dispose();
    const off = await areaWorld({ hint: asked({ 'planet.sun-shadows': 'off' }) });
    expect(off.generator()).toBeFalsy();
    off.view.dispose();
    off.engine.dispose();
    // How far they reach applies to cascades, which the headless engine has none of: shadowReachOf holds the rule.
  });

  it('follows a change at once: turned off, the shadows go; on again, they come back', async () => {
    let on = true;
    const w = await areaWorld({ sunShadows: () => on });
    expect(w.generator()).toBeTruthy();
    on = false;
    await w.settle(3);
    expect(w.generator()).toBeFalsy();
    on = true;
    await w.settle(5);
    expect(w.generator()).toBeTruthy();
    expect(w.scene.meshes.filter((m) => m.name === 'blocks').every((m) => w.casting().includes(m))).toBe(true);
    w.view.dispose();
    w.engine.dispose();
  });

  it('adds the blocks to the world’s own shadows where the world’s light casts them, and leaves that generator to the world', async () => {
    const w = await areaWorld({ sunShadows: () => true, worldGenerator: true });
    expect(w.generator()).toBe(w.theWorlds);
    expect(w.scene.meshes.filter((m) => m.name === 'blocks').every((m) => w.casting().includes(m))).toBe(true);
    w.view.dispose();
    // Still the world's, without the planet's blocks.
    expect(w.generator()).toBe(w.theWorlds);
    expect(w.casting().some((m) => m.name === 'blocks')).toBe(false);
    w.engine.dispose();
  });

  it('casts from the sun the view lights a world without a light with, as it turns', async () => {
    const w = await areaWorld({ sunShadows: () => true, light: false });
    expect(w.sun().name).toBe('planetSun');
    expect(w.generator()).toBeTruthy();
    expect(w.scene.meshes.filter((m) => m.name === 'blocks').every((m) => w.casting().includes(m))).toBe(true);
    w.view.dispose();
    expect(w.scene.lights.some((l) => l.getClassName() === 'DirectionalLight')).toBe(false);
    w.engine.dispose();
  });

  it('draws the shadow map again only when something it shows has changed, and not while the sun is down', async () => {
    // A day of 24 hours from midnight at the epoch: the visitor's clock, in milliseconds, when it is the given hour where they stand.
    const hourHere = (h: number, lon: number) => ((((h - lon / 15) % 24) + 24) % 24) * 3_600_000;
    const asked: Record<string, string> = { 'planet.sway': 'none' };
    const clock = { ms: 0 };
    const w = await areaWorld({ sunShadows: () => true, hint: (n) => asked[n] ?? 'auto', day: { dayLength: 86_400, time: 0, sunLatitude: 0 }, now: () => clock.ms });
    clock.ms = hourHere(12, w.at.lon);
    await w.settle(3);
    expect(w.sun().intensity).toBeGreaterThan(0);
    const map = w.generator()!.getShadowMap()!;
    // Drawn when asked to, never on a timer.
    expect(map.refreshRate).toBe(0);
    let asks = 0;
    const reset = map.resetRefreshCounter.bind(map);
    map.resetRefreshCounter = () => {
      asks++;
      reset();
    };
    w.scene.render();
    const first = asks;
    // Nothing moved: held.
    for (let i = 0; i < 3; i++) w.scene.render();
    expect(asks).toBe(first);
    // The eye moved: drawn again.
    w.camera.position.x += 0.5;
    w.scene.render();
    expect(asks).toBe(first + 1);
    // The sun down: held, however the eye moves.
    clock.ms = hourHere(0, w.at.lon);
    await w.settle(3);
    expect(w.sun().intensity).toBe(0);
    const night = asks;
    w.camera.position.x += 0.5;
    w.scene.render();
    expect(asks).toBe(night);
    // Up again: drawn.
    clock.ms = hourHere(12, w.at.lon);
    await w.settle(3);
    w.scene.render();
    expect(asks).toBeGreaterThan(night);
    w.view.dispose();
    w.engine.dispose();
  });

  it('leaves the blocks’ water out of the casters: it lets the light through', async () => {
    const w = await areaWorld({ sunShadows: () => true, water: true });
    const ponds = w.scene.meshes.filter((m) => m.name === 'pond');
    expect(ponds.length).toBeGreaterThan(0);
    expect(ponds.some((m) => w.casting().includes(m))).toBe(false);
    expect(w.scene.meshes.filter((m) => m.name === 'blocks').every((m) => w.casting().includes(m))).toBe(true);
    // It still receives them.
    expect(ponds.every((m) => m.receiveShadows)).toBe(true);
    w.view.dispose();
    w.engine.dispose();
  });

  it('lets only what lies within the shadows’ reach receive them: beyond it they hold nothing', async () => {
    const w = await areaWorld({ sunShadows: () => true });
    const tiles = () => w.scene.meshes.filter((m) => m.name === 'tile' && m.getTotalVertices() > 0);
    const blocks = () => w.scene.meshes.filter((m) => m.name === 'blocks');
    expect(tiles().every((m) => m.receiveShadows)).toBe(true);
    // The eye far above: everything is beyond the reach.
    const was = w.camera.position.clone();
    w.camera.position.y += 5000;
    await w.settle(2);
    expect(tiles().some((m) => m.receiveShadows)).toBe(false);
    expect(blocks().some((m) => m.receiveShadows)).toBe(false);
    // Back down: they receive again.
    w.camera.position.copyFrom(was);
    await w.settle(2);
    expect(tiles().every((m) => m.receiveShadows)).toBe(true);
    expect(blocks().every((m) => m.receiveShadows)).toBe(true);
    w.view.dispose();
    w.engine.dispose();
  });

  it('reaches as far as the blocks do, or as far as the world asks', () => {
    // High tier: six chunk columns of sixteen metres, and a margin for tall trees.
    expect(shadowReachOf(6)).toBeGreaterThanOrEqual(6 * 16);
    expect(shadowReachOf(6)).toBeLessThan(400);
    expect(shadowReachOf(2)).toBeLessThan(shadowReachOf(8));
    expect(shadowReachOf(6, 250)).toBe(250);
  });
});

describe('digging and placing, where the planet offers it', () => {
  const described = {
    format: 'planet/1',
    terrain: 'terrain/tileset.json',
    surface: {
      scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
      tilesPerFaceEdge: 32,
      tileBlocks: 1227,
      areasPerFaceEdge: 2,
      altitudeZeroY: -0.5,
      areas: [{ slot: 'pz,0,1', chunks: 'area/r/chunk/{x}_{y}_{z}.glb', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: 'https://wos.example/area/r/node/{x}_{y}_{z}' }],
    },
    edit: { policy: 'signed-in', issuer: 'https://id.example/', reach: 5, blocks: 'blocks.json' },
  };
  const view = async (desc: unknown) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const sent: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (init) sent.push({ url, init });
      return url.endsWith('p.json') ? new Response(JSON.stringify(desc)) : new Response(null, { status: 404 });
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const given: Array<{ fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }> = [];
    const loadEdit = async () =>
      ({ createPlanetEditor: (o: { fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }) => (given.push(o), { tick() {}, changed() {}, idle: async () => {}, state: () => ({ pointed: null, selected: null, pending: 0 }), dispose() {} }) }) as unknown as typeof import('../../src/scene/planet/editChunk');
    const v = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, loadEdit });
    await v.idle();
    return { v, engine, given, sent };
  };

  it('loads the editor for a planet that offers editing, and never for one that does not', async () => {
    const offered = await view(described);
    expect(offered.given).toHaveLength(1);
    offered.v.dispose();
    offered.engine.dispose();
    const none = await view({ ...described, edit: undefined });
    expect(none.given).toHaveLength(0);
    none.v.dispose();
    none.engine.dispose();
  });

  it('gives the editor a fetch that sends a write as written, through the view\'s own fetch and never the browser\'s', async () => {
    const { v, engine, given, sent } = await view(described);
    const real = globalThis.fetch;
    const browser: string[] = [];
    globalThis.fetch = (async (url: string) => (browser.push(url), new Response('{}'))) as typeof fetch;
    try {
      await given[0]!.fetchImpl('https://wos.example/area/r/node/1_2_3', { method: 'DELETE', headers: { 'if-match': '"a:b"' }, body: '{}' });
    } finally {
      globalThis.fetch = real;
    }
    // The view's fetch is the world's, which decides what a request carries; the browser's own would attach the page's cookies.
    expect(browser).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://wos.example/area/r/node/1_2_3');
    expect(sent[0]!.init).toEqual({ method: 'DELETE', headers: { 'if-match': '"a:b"' }, body: '{}' });
    v.dispose();
    engine.dispose();
  });
});

describe('the far tiles over a change', () => {
  it('are the finest shown over it, not every coarser one whose bounds hold it: one block barely changes a coarse tile', async () => {
    const { finestTiles } = await import('../../src/scene/planet/planetView');
    expect(finestTiles([
      { url: 'face', radius: 20_000 },
      { url: 'quarter', radius: 5_000 },
      { url: 'near-a', radius: 120 },
      { url: 'near-b', radius: 118 },
      { url: 'nearest', radius: 60 },
    ])).toEqual(['nearest']);
    // Two tiles of the finest level, the point at their shared edge: both.
    expect(finestTiles([{ url: 'a', radius: 61 }, { url: 'b', radius: 60 }, { url: 'c', radius: 500 }])).toEqual(['a', 'b']);
    expect(finestTiles([])).toEqual([]);
  });

  it('are drawn again where the change is, each kept drawn until its new self is in: the ground never goes from under anyone', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const tileset = { asset: { version: '1.1' }, geometricError: 100, root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } } };
    const description = {
      format: 'planet/1',
      terrain: 'terrain/tileset.json',
      surface: {
        scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
        tilesPerFaceEdge: 32,
        tileBlocks: 1227,
        areasPerFaceEdge: 2,
        altitudeZeroY: -0.5,
        areas: [{ slot: 'px,0,0', chunks: 'area/r/chunk/{x}_{y}_{z}.glb', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: 'https://wos.example/area/r/node/{x}_{y}_{z}' }],
      },
      edit: { policy: 'signed-in', reach: 5, blocks: 'blocks.json' },
    };
    const tileFetches: string[] = [];
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      if (url.endsWith('tile.glb')) tileFetches.push(url);
      return url.includes('/chunk/') ? new Response(null, { status: 204 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    let hold: Promise<void> | undefined;
    let made = 0;
    const loadGlb = async () => {
      if (hold) await hold;
      const c = new AssetContainer(scene);
      const m = CreateBox(`tile-${++made}`, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    let refresh: ((at: Vector3) => void) | undefined;
    const loadEdit = async () =>
      ({ createPlanetEditor: (o: { refreshTiles?: (at: Vector3) => void }) => ((refresh = o.refreshTiles), { tick() {}, changed() {}, idle: async () => {}, state: () => ({ pointed: null, selected: null, pending: 0 }), dispose() {} }) }) as unknown as typeof import('../../src/scene/planet/editChunk');
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, loadEdit });
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await view.idle();
    }
    const old = view.walkableMeshes()[0]!;
    expect(refresh).toBeDefined();
    let release!: () => void;
    hold = new Promise<void>((r) => (release = r));
    old.computeWorldMatrix(true);
    refresh!(old.getBoundingInfo().boundingBox.centerWorld.clone());
    for (let i = 0; i < 3; i++) {
      view.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    // Asked for again, and the old tile still drawn and stood on while the new one comes.
    expect(tileFetches.length).toBe(2);
    expect(old.isDisposed()).toBe(false);
    expect(view.walkableMeshes()).toContain(old);
    release();
    hold = undefined;
    for (let i = 0; i < 5; i++) {
      view.tick(16);
      await view.idle();
    }
    // Hidden at once, and let go a few frames later.
    expect(old.isEnabled()).toBe(false);
    expect(old.isDisposed()).toBe(false);
    for (let i = 0; i < 3; i++) scene.onAfterRenderObservable.notifyObservers(scene);
    expect(old.isDisposed()).toBe(true);
    expect(view.walkableMeshes().map((m) => m.name)).toEqual([`tile-${made}`]);
    view.dispose();
    engine.dispose();
  });

  it('are fetched again at once only where shown; a coarser tile over the change, hidden, is fetched again when it next shows', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    // A coarse tile and the fine one that replaces it near the ground, over the same place.
    const tileset = {
      asset: { version: '1.1' },
      geometricError: 1e6,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1e4,
        refine: 'REPLACE',
        content: { uri: 'coarse.glb' },
        children: [{ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: 'fine.glb' } }],
      },
    };
    const description = {
      format: 'planet/1',
      terrain: 'terrain/tileset.json',
      surface: {
        scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
        tilesPerFaceEdge: 32,
        tileBlocks: 1227,
        areasPerFaceEdge: 2,
        altitudeZeroY: -0.5,
        areas: [{ slot: 'px,0,0', chunks: 'area/r/chunk/{x}_{y}_{z}.glb', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: 'https://wos.example/area/r/node/{x}_{y}_{z}' }],
      },
      edit: { policy: 'signed-in', reach: 5, blocks: 'blocks.json' },
    };
    const tileFetches: string[] = [];
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
      if (body) return new Response(JSON.stringify(body), { status: 200 });
      if (url.endsWith('.glb') && !url.includes('/chunk/')) tileFetches.push(url.replace(/^.*\//, ''));
      return url.includes('/chunk/') ? new Response(null, { status: 204 }) : new Response(new Uint8Array([1]), { status: 200 });
    };
    let made = 0;
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox(`tile-${++made}`, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    let refresh: ((at: Vector3) => void) | undefined;
    const loadEdit = async () =>
      ({ createPlanetEditor: (o: { refreshTiles?: (at: Vector3) => void }) => ((refresh = o.refreshTiles), { tick() {}, changed() {}, idle: async () => {}, state: () => ({ pointed: null, selected: null, pending: 0 }), dispose() {} }) }) as unknown as typeof import('../../src/scene/planet/editChunk');
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, loadEdit });
    for (let i = 0; i < 40 && !(tileFetches.includes('fine.glb') && refresh && view.walkableMeshes().length === 1); i++) {
      view.tick(16);
      await view.idle();
    }
    expect(tileFetches).toEqual(['coarse.glb', 'fine.glb']);
    const fine = view.walkableMeshes()[0]!;
    expect(fine.name).toBe('tile-2');
    fine.computeWorldMatrix(true);
    refresh!(fine.getBoundingInfo().boundingBox.centerWorld.clone());
    for (let i = 0; i < 5; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(tileFetches).toEqual(['coarse.glb', 'fine.glb', 'fine.glb']);
    // Far off, the coarse tile shows again, as it now is.
    camera.position.set(0, R * 200, 0);
    for (let i = 0; i < 10; i++) {
      view.tick(16);
      await view.idle();
    }
    expect(tileFetches.filter((u) => u === 'coarse.glb')).toHaveLength(2);
    view.dispose();
    engine.dispose();
  });
});


describe('the terrain still to come', () => {
  it('is the tiles still wanted in view over the rate tiles are arriving, in seconds, never from a rate of nothing', () => {
    expect(terrainBacklogS(80, 40)).toBe(2);
    expect(terrainBacklogS(0, 40)).toBe(0);
    // Before any tile has come, or when none are coming, the rate is taken to be a few a second, not none.
    expect(Number.isFinite(terrainBacklogS(30, 0))).toBe(true);
    expect(terrainBacklogS(30, 0)).toBeGreaterThan(terrainBacklogS(30, 40));
  });
});

describe('the detail asked for while the eye moves', () => {
  it('is the full detail at rest, coarser the faster the eye moves for its height, and never coarser than four times', () => {
    // A dive wanted a thousand tiles, most of them in the 50 km to 5 km band where they flash past unseen.
    expect(motionScreenError(12, 0)).toBe(12);
    const diving = motionScreenError(12, Math.LN2 / 1.5);
    expect(diving).toBeGreaterThan(12 * 1.5);
    expect(motionScreenError(12, 0.1)).toBeLessThan(diving);
    expect(motionScreenError(12, 100)).toBe(48);
  });
});
