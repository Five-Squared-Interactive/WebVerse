// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * One planet among several (`specs/veml/profiles/planet.md`, Bodies; Held
 * by a planet; Sites): a planet that does not hold the visitor is drawn from
 * its terrain alone, placed wherever the world puts it; the one that holds
 * them draws its air and keeps them on its ground. A planet's sites, from its
 * document and its description, stand on it and come and go with distance.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { BaseTexture, StandardMaterial } from '../../src/engine/shaderImports';
import { anchorTransform, arrivalOf, AWAY_LAYER, BODY_GROUP, createPlanetView, PICTURE_GIVE_UP_FRAMES, type AtmosphereModule, type CloudsModule } from '../../src/scene/planet/planetView';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import { sitePlacement } from '../../src/scene/planet/planetSites';
import type { VemlPlanet, VemlPlanetSite } from '../../src/veml/documentModel';
import { isCompileAhead } from '../../src/engine/compileAhead';
import { addMeshReadyCheck } from '../../src/scene/planet/meshReadiness';

const R = 25000;
const close = (a: readonly number[], b: readonly number[], tol = 1e-3) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i}`).toBeLessThan(tol);
};
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
const tileset = {
  asset: { version: '1.1' },
  geometricError: 100,
  root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
};

const setup = async (o: { dayLength?: number; body?: boolean; description?: Record<string, unknown>; sites?: VemlPlanetSite[]; y?: number; air?: string; haze?: string; skyReady?: () => boolean; clouds?: boolean; cloudsReady?: (volume: boolean) => boolean; materialReady?: () => boolean; pictureReady?: () => boolean; meshReady?: () => boolean; quality?: Parameters<typeof createPlanetView>[0]['quality']; noGround?: boolean } = {}) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.clearColor.set(0.55, 0.72, 0.91, 1);
  const camera = new FreeCamera('c', new Vector3(0, o.y ?? 2, 0), scene);
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json', ...o.description };
  const fetchImpl = async (url: string) => {
    // A planet whose server answers nothing of its ground: its terrain never comes.
    if (o.noGround && !url.endsWith('p.json')) return new Response('down', { status: 503 });
    const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
  };
  // A slab of ground under latitude 0, longitude 0 (the planet's +x), its top 131 m up.
  const loadGlb = async () => {
    if (o.noGround) throw new Error('the planet server is down');
    const c = new AssetContainer(scene);
    const m = CreateBox('tile', { width: 10, depth: 400, height: 400 }, scene);
    scene.removeMesh(m);
    m.position.set(R + 126, 0, 0);
    const mat = new StandardMaterial('ground', scene);
    scene.removeMaterial(mat);
    if (o.materialReady) mat.isReady = () => o.materialReady!();
    if (o.pictureReady) {
      const picture = new BaseTexture(scene);
      picture.isReady = () => o.pictureReady!();
      mat.diffuseTexture = picture;
    }
    // A mesh's own check covers the shader of each of its parts, which its material's does not for a merged one; the
    // null engine builds shaders on a timer these frames do not wait for, so it is ready unless a test says not.
    m.isReady = () => (o.meshReady ? o.meshReady() : true);
    m.material = mat;
    c.meshes.push(m);
    c.materials.push(mat);
    return c;
  };
  const air = { created: 0, disposed: 0 };
  const shell = { created: 0, disposed: 0, enabled: true, updates: [] as { drawn: Vector3; scale: number; sun: Vector3; haze: number | undefined }[], group: undefined as number | undefined };
  // The stars and the sun where no air is drawn: recorded.
  const stars = { created: 0, disposed: 0, enabled: false, updates: [] as { sun: Vector3; density: number; toStars: number[] }[] };
  const module: AtmosphereModule = {
    createStarField() {
      stars.created++;
      stars.enabled = true;
      return {
        update: (_eye, sun, sky) => void stars.updates.push({ sun: sun.clone(), density: sky.starDensity, toStars: Array.from(sky.toStars.toArray()) }),
        setEnabled: (on) => void (stars.enabled = on),
        isReady: () => true,
        dispose: () => void stars.disposed++,
      };
    },
    createAtmosphere() {
      air.created++;
      return {
        update: () => {},
        isReady: () => (o.skyReady ? o.skyReady() : true),
        dispose: () => void air.disposed++,
      };
    },
    createAirShell(_scene, _a, opts) {
      shell.created++;
      shell.group = opts.renderingGroupId;
      return {
        update: (_eye, drawn, scale, sun, _strength, haze) => void shell.updates.push({ drawn: drawn.clone(), scale, sun: sun.clone(), haze }),
        setEnabled: (on) => void (shell.enabled = on),
        isReady: () => true,
        dispose: () => void shell.disposed++,
      };
    },
  };
  // The clouds' chunk, recording what the view asks of it.
  const clouds = {
    created: [] as { volume: unknown; group: number | undefined; outside: boolean; disposed: boolean }[],
    updates: [] as { at: number; centre: Vector3; strength: number | undefined; drawn: { centre: Vector3; scale: number } | undefined }[],
    shadowStrengths: [] as (number | undefined)[],
  };
  const cloudsModule: CloudsModule = {
    createClouds(_scene, _layer, opts) {
      const at = clouds.created.length;
      clouds.created.push({ volume: opts.volume, group: undefined, outside: false, disposed: false });
      return {
        setLayer: () => {},
        setGroup: (id: number) => void (clouds.created[at]!.group = id),
        setOutside: (on: boolean) => void (clouds.created[at]!.outside = on),
        update: (_eye, centre, _toPlanet, _sun, _t, _haze, strength, drawn) =>
          void clouds.updates.push({ at, centre: centre.clone(), strength, drawn: drawn ? { centre: drawn.centre.clone(), scale: drawn.scale } : undefined }),
        isReady: () => (o.cloudsReady ? o.cloudsReady(!!opts.volume) : true),
        dispose: () => void (clouds.created[at]!.disposed = true),
      };
    },
    createCloudShadows: () => ({ setLayers: () => {}, update: (_c, _t, _s, _time, strength) => void clouds.shadowStrengths.push(strength), dispose: () => {} }),
  };
  const loads: { site: VemlPlanetSite; parent: TransformNode; gone: boolean }[] = [];
  let feet = new Vector3(0, 0, 0);
  const teleports: Vector3[] = [];
  const looks: [number, number][] = [];
  const controller = {
    feetPosition: () => feet.clone(),
    yaw: 0,
    teleportFeet: (p: Vector3) => {
      teleports.push(p.clone());
      feet = p.clone();
    },
    setOrientation: (y: number, p: number) => void looks.push([y, p]),
    setExternalPositionControl: () => {},
    applyExternalCamera: () => {},
  };
  const view = await createPlanetView({
    scene,
    camera,
    planet: { ...planet, sites: o.sites ?? [], ...(o.dayLength !== undefined ? { dayLength: o.dayLength } : {}) },
    // A declared day reads the clock: held still, so its sun is where it was a frame ago.
    ...(o.dayLength !== undefined ? { now: () => 1_700_000_000_000 } : {}),
    fragment: '',
    fetchImpl,
    loadGlb,
    warn: () => {},
    atmosphere: { load: async () => module, ...(o.air !== undefined ? { air: o.air } : {}), ...(o.clouds ? { loadClouds: async () => cloudsModule } : {}) },
    ...(o.clouds ? { clouds: () => ({ cover: 'auto' as const, altitude: [], size: [], wind: [], color: [], opacity: [], shadow: [] }) } : {}),
    ...(o.haze !== undefined ? { hint: (name: string) => (name === 'planet.haze' ? o.haze! : null) } : {}),
    ...(o.body ? { body: true } : {}),
    ...(o.quality ? { quality: o.quality } : {}),
    loadSite: async (site, parent) => {
      const rec = { site, parent, gone: false };
      loads.push(rec);
      return { dispose: () => void (rec.gone = true) };
    },
  });
  view.attachController(controller);
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) {
      view.tick(16);
      await view.idle();
    }
  };
  return { engine, scene, camera, view, air, shell, clouds, stars, loads, teleports, looks, frames, setFeet: (p: Vector3) => (feet = p.clone()), feet: () => feet };
};

describe('a planet that does not hold the visitor', () => {
  it('leaves a visitor it comes to hold in the air where they are, flying in, and puts one arriving by a link on its ground', async () => {
    // Flown in from space, the visitor was put on the ground as an arrival is, once ground was under them within reach:
    // from 20 km up, through the planet, and the frames on the way were black.
    const s = await setup({ body: true });
    await s.frames(3);
    s.setFeet(new Vector3(0, 5000, 0));
    s.view.setHeld(true);
    await s.frames(10);
    expect(s.teleports).toEqual([]);
    expect(s.feet().y).toBe(5000);
    // A link's arrival, though, is stood on the ground.
    s.view.arriveAt([0, 0], [0, 0]);
    await s.frames(10);
    expect(s.feet().y).toBeCloseTo(131, 0);
    s.view.dispose();
    s.engine.dispose();
  });

  it('fits its depths to where the visitor is on the first frame it holds them, though they are put there after it takes hold', async () => {
    // The system takes hold, then puts the visitor in the planet's frame: the height read as it took hold was the old
    // place's, and the frames until the next look at the ground had a near plane of five centimetres with the planet
    // a hundred kilometres off, which cannot tell its sea from its bed.
    const s = await setup({ body: true });
    await s.frames(3);
    s.view.setHeld(true);
    s.setFeet(new Vector3(0, 90000, 0));
    s.camera.position.y = 90000;
    s.view.tick(0);
    expect(s.camera.minZ).toBeGreaterThan(100);
    expect(s.view.height()).toBeGreaterThan(80000);
    s.view.dispose();
    s.engine.dispose();
  });

  it('shows a tile only once what it is drawn with can draw: a tile shown before its shader was built left a hole', async () => {
    let built = false;
    const s = await setup({ body: true, materialReady: () => built });
    await s.frames(10);
    expect(s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled())).toBe(false);
    built = true;
    await s.frames(3);
    expect(s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled())).toBe(true);
    s.view.dispose();
    s.engine.dispose();
  });

  it('shows a tile only once each of its parts can draw: a merged tile whose material said so drew black while its shader was built', async () => {
    let built = false;
    const s = await setup({ body: true, materialReady: () => true, meshReady: () => built });
    const drawn = () => s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled());
    await s.frames(10);
    expect(drawn()).toBe(false);
    built = true;
    await s.frames(3);
    expect(drawn()).toBe(true);
    s.view.dispose();
    s.engine.dispose();
  });

  it('shows a tile only once every other pass that draws it can: one that skipped it left a hole in what it drew', async () => {
    let passReady = false;
    const s = await setup({ body: true });
    const asked: string[] = [];
    const remove = addMeshReadyCheck(s.scene, (mesh) => {
      asked.push(mesh.name);
      return passReady;
    });
    const drawn = () => s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled());
    await s.frames(10);
    expect(asked).toContain('tile');
    expect(drawn()).toBe(false);
    passReady = true;
    await s.frames(3);
    expect(drawn()).toBe(true);
    remove();
    s.view.dispose();
    s.engine.dispose();
  });

  it('shows a tile only once its pictures are ready, though its material says it can draw without them', async () => {
    let loaded = false;
    const s = await setup({ body: true, materialReady: () => true, pictureReady: () => loaded });
    const drawn = () => s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled());
    await s.frames(30);
    expect(drawn()).toBe(false);
    loaded = true;
    await s.frames(2);
    expect(drawn()).toBe(true);
    s.view.dispose();
    s.engine.dispose();
  });

  it('shows a tile whose picture never comes, after a while: a picture that failed to load would hold it back for good', async () => {
    const s = await setup({ body: true, materialReady: () => true, pictureReady: () => false });
    const drawn = () => s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled());
    await s.frames(30);
    expect(drawn()).toBe(false);
    await s.frames(PICTURE_GIVE_UP_FRAMES);
    expect(drawn()).toBe(true);
    s.view.dispose();
    s.engine.dispose();
  });

  it('draws its terrain, but no air, and neither puts the visitor on its ground nor stands them on it', async () => {
    const s = await setup({ body: true });
    await s.frames(10);
    expect(s.scene.meshes.some((m) => m.name === 'tile' && m.isEnabled())).toBe(true);
    expect(s.air.created).toBe(0);
    expect(s.teleports).toEqual([]);
    expect(s.scene.clearColor.r).toBeCloseTo(0.55, 6);
    s.view.dispose();
    s.engine.dispose();
  });

  it('is drawn after the sky of the planet that holds the visitor, against its depth, and with it again once it holds them', async () => {
    const s = await setup({ body: true });
    await s.frames(10);
    const tiles = () => s.scene.meshes.filter((m) => m.name === 'tile');
    expect(tiles().length).toBeGreaterThan(0);
    // A later rendering group whose depth is kept: in front of the other planet's sky, behind its ground.
    for (const m of tiles()) expect(m.renderingGroupId).toBe(BODY_GROUP);
    const group = (s.scene as unknown as { _renderingManager: { _autoClearDepthStencil: Record<number, { autoClear: boolean }> } })._renderingManager._autoClearDepthStencil[BODY_GROUP];
    expect(group?.autoClear).toBe(false);
    s.view.setHeld(true);
    for (const m of tiles()) expect(m.renderingGroupId).toBe(0);
    s.view.setHeld(false);
    for (const m of tiles()) expect(m.renderingGroupId).toBe(BODY_GROUP);
    s.view.dispose();
    s.engine.dispose();
  });

  it('draws its air once it holds the visitor, and gives the world’s sky back when it lets them go', async () => {
    const s = await setup({ body: true });
    await s.frames(3);
    s.view.setHeld(true);
    await s.frames(3);
    expect(s.air.created).toBe(1);
    expect(s.scene.clearColor.r).toBe(0);
    s.view.setHeld(false);
    expect(s.air.disposed).toBe(1);
    expect(s.scene.clearColor.r).toBeCloseTo(0.55, 6);
    // Held again: its air again.
    s.view.setHeld(true);
    await s.frames(2);
    expect(s.air.created).toBe(2);
    s.view.dispose();
    s.engine.dispose();
  });

  it('is drawn where the world puts it, and hidden when the world breaks its nesting', async () => {
    const s = await setup({ body: true });
    const a = anchorTransform(R, 30, 40, 5000);
    s.view.setAnchor(a);
    expect(s.view.anchorNow()).toBe(a);
    await s.frames(6);
    const tile = s.scene.meshes.find((m) => m.name === 'tile')!;
    tile.computeWorldMatrix(true);
    close(tile.getAbsolutePosition().asArray(), a.apply([R + 126, 0, 0]), 1e-2);
    s.view.setShown(false);
    expect(tile.isEnabled()).toBe(false);
    s.view.dispose();
    s.engine.dispose();
  });
});

describe('a planet seen from a distance', () => {
  it('draws its air from outside, as a shell where the planet is drawn and as much smaller, behind the ground of the planet that holds the visitor', async () => {
    const s = await setup({ body: true });
    await s.frames(6);
    expect(s.shell.created).toBe(1);
    expect(s.shell.group).toBe(BODY_GROUP);
    const a = anchorTransform(R, 0, 0, 0);
    close(s.shell.updates.at(-1)!.drawn.asArray(), a.apply([0, 0, 0]));
    expect(s.shell.updates.at(-1)!.scale).toBe(1);
    // Drawn half as big about a point: the shell with it.
    s.view.setAnchor(a, { scale: 0.5, about: [0, 10, 0] });
    await s.frames(1);
    const c = a.apply([0, 0, 0]);
    close(s.shell.updates.at(-1)!.drawn.asArray(), [0.5 * c[0]!, 0.5 * c[1]! + 5, 0.5 * c[2]!]);
    expect(s.shell.updates.at(-1)!.scale).toBe(0.5);
    // Hidden with the planet.
    s.view.setShown(false);
    expect(s.shell.enabled).toBe(false);
    s.view.dispose();
    expect(s.shell.disposed).toBe(1);
    s.engine.dispose();
  });

  it('lays the haze over its ground from outside as thick as the planet asks: the shell\u2019s at auto, none at none, twice at 2', async () => {
    for (const [haze, want] of [[undefined, 1], ['auto', 1], ['none', 0], ['2', 2]] as const) {
      const s = await setup({ body: true, ...(haze !== undefined ? { haze } : {}) });
      await s.frames(6);
      expect(s.shell.updates.at(-1)!.haze, String(haze)).toBe(want);
      s.view.dispose();
      s.engine.dispose();
    }
  });

  it('draws its clouds from outside: flat, whole, where the planet is drawn and as much smaller, behind its air, and casting no shadows', async () => {
    // On a tier that marches the clouds as volumes inside the hold.
    const quality = { chunkRadius: 2, maxScreenError: 16, keepTiles: 8, sky: { steps: 4, lightSteps: 2, cloudOctaves: 3, bloom: false, cloudVolume: true, cloudSteps: 8, cloudLightSteps: 2 } };
    const s = await setup({ body: true, clouds: true, quality });
    await s.frames(8);
    expect(s.clouds.created.length).toBeGreaterThan(0);
    // Sheets, not marched volumes: from outside the hold, a volume's march is the ground's cost for a few pixels.
    for (const c of s.clouds.created) {
      expect(c.volume).toBeUndefined();
      expect(c.group).toBe(BODY_GROUP);
      // Its near side only, in front of the planet’s own ground: from far off the sheet is closer to it than the depth can tell.
      expect(c.outside).toBe(true);
    }
    const a = anchorTransform(R, 0, 0, 0);
    const last = () => s.clouds.updates.at(-1)!;
    expect(last().strength ?? 1).toBe(1);
    close(last().drawn!.centre.asArray(), a.apply([0, 0, 0]));
    expect(last().drawn!.scale).toBe(1);
    expect(s.clouds.shadowStrengths.at(-1)).toBe(0);
    // Drawn half as big about a point: the clouds with it, summed at the planet's own size.
    s.view.setAnchor(a, { scale: 0.5, about: [0, 10, 0] });
    await s.frames(1);
    const c = a.apply([0, 0, 0]);
    close(last().drawn!.centre.asArray(), [0.5 * c[0]!, 0.5 * c[1]! + 5, 0.5 * c[2]!]);
    expect(last().drawn!.scale).toBe(0.5);
    s.view.dispose();
    s.engine.dispose();
  });

  it('draws the clouds of a planet in the sky against the depth of what is in front, even when that planet’s ground never comes', async () => {
    // Its ground set its group to keep depth; with its server down there is no ground, and its clouds were drawn over
    // the trees and hills of the planet underfoot.
    const quality = { chunkRadius: 2, maxScreenError: 16, keepTiles: 8, sky: { steps: 4, lightSteps: 2, cloudOctaves: 3, bloom: false, cloudVolume: true, cloudSteps: 8, cloudLightSteps: 2 } };
    const s = await setup({ body: true, clouds: true, noGround: true, quality });
    await s.frames(8);
    expect(s.scene.meshes.some((m) => m.name === 'tile')).toBe(false);
    const live = s.clouds.created.filter((c) => !c.disposed);
    expect(live.length).toBeGreaterThan(0);
    for (const c of live) expect(c.group).toBe(BODY_GROUP);
    const manager = (s.scene as unknown as { _renderingManager: { _autoClearDepthStencil: Record<number, { autoClear: boolean; depth: boolean }> } })._renderingManager;
    expect(manager._autoClearDepthStencil[BODY_GROUP]?.depth).toBe(false);
    s.view.dispose();
    s.engine.dispose();
  });

  it('draws the clouds of the planet that holds the visitor over the planets in its sky, against its own ground', async () => {
    // A moon in the sky is drawn after the planet that holds the visitor, and the clouds write no depth: it showed
    // through them.
    const quality = { chunkRadius: 2, maxScreenError: 16, keepTiles: 8, sky: { steps: 4, lightSteps: 2, cloudOctaves: 3, bloom: false, cloudVolume: true, cloudSteps: 8, cloudLightSteps: 2 } };
    const s = await setup({ clouds: true, quality });
    await s.frames(8);
    const live = s.clouds.created.filter((c) => !c.disposed);
    expect(live.length).toBeGreaterThan(0);
    for (const c of live) expect(c.group).toBeGreaterThan(BODY_GROUP);
    // Their group keeps the depth the ground wrote, so the ground still hides them.
    const group = live[0]!.group!;
    const manager = (s.scene as unknown as { _renderingManager: { _autoClearDepthStencil: Record<number, { autoClear: boolean; depth: boolean }> } })._renderingManager;
    expect(manager._autoClearDepthStencil[group]?.depth).toBe(false);
    s.view.dispose();
    s.engine.dispose();
  });

  it('keeps its clouds from outside drawn as it comes to hold the visitor, until those it draws from inside are ready, and back', async () => {
    let inside = false;
    // A tier that marches the clouds as volumes inside the hold: those take a while to be ready.
    const quality = { chunkRadius: 2, maxScreenError: 16, keepTiles: 8, sky: { steps: 4, lightSteps: 2, cloudOctaves: 3, bloom: false, cloudVolume: true, cloudSteps: 8, cloudLightSteps: 2 } };
    const s = await setup({ body: true, clouds: true, cloudsReady: (volume) => !volume || inside, quality });
    await s.frames(6);
    const outside = s.clouds.created.filter((c) => !c.disposed);
    expect(outside.length).toBeGreaterThan(0);
    s.view.setHeld(true);
    await s.frames(3);
    // The ones drawn from inside are on their way; those from outside are still drawn.
    expect(s.clouds.created.length).toBeGreaterThan(outside.length);
    for (const c of outside) expect(c.disposed).toBe(false);
    const updated = s.clouds.updates.filter((u) => u.at < outside.length).length;
    await s.frames(1);
    expect(s.clouds.updates.filter((u) => u.at < outside.length).length).toBeGreaterThan(updated);
    inside = true;
    // Ready is not yet drawn: a marched volume draws through a picture of the frame before, so the sheets stay a few frames more.
    await s.frames(1);
    for (const c of outside) expect(c.disposed).toBe(false);
    await s.frames(3);
    for (const c of outside) expect(c.disposed).toBe(true);
    // Let go again: those from inside stay until the ones from outside are ready, which they are at once.
    const held = s.clouds.created.filter((c) => !c.disposed);
    s.view.setHeld(false);
    await s.frames(5);
    for (const c of held) expect(c.disposed).toBe(true);
    expect(s.clouds.created.filter((c) => !c.disposed).length).toBeGreaterThan(0);
    // Let go of with the view, held or not.
    s.view.dispose();
    expect(s.clouds.created.every((c) => c.disposed)).toBe(true);
    s.engine.dispose();
  });

  it('draws the stars and the sun in space while it is asked to (the system’s planet, while no planet holds the visitor), and not otherwise', async () => {
    const s = await setup({ body: true });
    await s.frames(4);
    // Not the nearest: no stars of its own.
    expect(s.stars.enabled).toBe(false);
    s.view.setSunFromAfar!(true);
    await s.frames(3);
    expect(s.stars.created).toBe(1);
    expect(s.stars.enabled).toBe(true);
    const last = s.stars.updates.at(-1)!;
    // Its sun is the scene's, which the nearest planet's day sets; its stars are the planet's own sky's.
    expect(last.sun.length()).toBeCloseTo(1, 6);
    expect(last.density).toBeGreaterThan(0);
    s.view.setSunFromAfar!(false);
    await s.frames(1);
    expect(s.stars.enabled).toBe(false);
    s.view.dispose();
    expect(s.stars.disposed).toBe(1);
    s.engine.dispose();
  });

  it('draws the stars and the sun in the sky of a planet with no air that holds the visitor, and not under a planet’s air', async () => {
    const airless = await setup({ air: 'none' });
    await airless.frames(4);
    expect(airless.stars.created).toBe(1);
    expect(airless.stars.enabled).toBe(true);
    airless.view.dispose();
    airless.engine.dispose();
    const aired = await setup({});
    await aired.frames(4);
    expect(aired.stars.enabled).toBe(false);
    aired.view.dispose();
    aired.engine.dispose();
  });

  it('draws by the system\u2019s sky when given one, while it holds the visitor: its sun lights the ground and its stars are the ones drawn, and gives its own', async () => {
    const s = await setup({ air: 'none' });
    const sun = new DirectionalLight('sun', new Vector3(0, -1, 0), s.scene);
    await s.frames(3);
    // Its own sky, as it gives it to the system.
    const own = s.view.skyNow!();
    close(own.sun.asArray(), sun.direction.scale(-1).normalize().asArray(), 1e-6);
    // Given another's: the ground is lit by that sun, and the stars drawn are those.
    const given = { sun: new Vector3(0.6, 0.8, 0), stars: { toStars: Matrix.RotationY(1), timeS: 3, starDensity: 0.5, starSeed: 42 } };
    s.view.setSystemSky!(given);
    await s.frames(2);
    close(sun.direction.scale(-1).normalize().asArray(), [0.6, 0.8, 0], 1e-6);
    expect(s.stars.updates.at(-1)!.toStars).toEqual(Array.from(given.stars.toStars.toArray()));
    expect(s.stars.updates.at(-1)!.density).toBe(0.5);
    // Its own again.
    s.view.setSystemSky!(null);
    await s.frames(2);
    close(sun.direction.scale(-1).normalize().asArray(), s.view.skyNow!().sun.asArray(), 1e-6);
    s.view.dispose();
    s.engine.dispose();
  });

  it('keeps its own day while it holds the visitor if it declares one, whatever sky the system gives it', async () => {
    const s = await setup({ air: 'none', dayLength: 600 });
    const sun = new DirectionalLight('sun', new Vector3(0, -1, 0), s.scene);
    await s.frames(3);
    const given = { sun: new Vector3(0.6, 0.8, 0), stars: { toStars: Matrix.RotationY(1), timeS: 3, starDensity: 0.5, starSeed: 42 } };
    s.view.setSystemSky!(given);
    await s.frames(2);
    // The planet's own hour, as the planet profile has it for every visitor: its sun, and its own stars.
    close(sun.direction.scale(-1).normalize().asArray(), s.view.skyNow!().sun.asArray(), 1e-6);
    expect(s.stars.updates.at(-1)!.density).not.toBe(0.5);
    s.view.dispose();
    s.engine.dispose();
  });

  it('keeps the stars of space drawn as it comes to hold the visitor until its own sky is ready to draw them', async () => {
    let ready = false;
    const s = await setup({ body: true, skyReady: () => ready });
    s.view.setSunFromAfar!(true);
    await s.frames(4);
    expect(s.stars.enabled).toBe(true);
    s.view.setSunFromAfar!(false);
    s.view.setHeld(true);
    await s.frames(3);
    // Its sky is on its way: space's stars are still drawn, so no frame goes black.
    expect(s.stars.enabled).toBe(true);
    ready = true;
    await s.frames(2);
    expect(s.stars.enabled).toBe(false);
    s.view.dispose();
    s.engine.dispose();
  });

  it('draws no air from outside for a planet with none', async () => {
    const s = await setup({ body: true, air: 'none' });
    await s.frames(6);
    expect(s.shell.created).toBe(0);
    s.view.dispose();
    s.engine.dispose();
  });

  it('keeps its air from outside once it holds the visitor, until its own sky is ready to draw it', async () => {
    let ready = false;
    const s = await setup({ body: true, skyReady: () => ready });
    await s.frames(6);
    s.view.setHeld(true);
    await s.frames(3);
    expect(s.shell.disposed).toBe(0);
    const updates = s.shell.updates.length;
    await s.frames(1);
    expect(s.shell.updates.length).toBeGreaterThan(updates);
    ready = true;
    await s.frames(1);
    expect(s.shell.disposed).toBe(1);
    // Let go again: from outside once more.
    s.view.setHeld(false);
    await s.frames(4);
    expect(s.shell.created).toBe(2);
    s.view.dispose();
    s.engine.dispose();
  });

  it('has a night side: the sky’s fill light leaves its ground out, and takes it back once it holds the visitor', async () => {
    const s = await setup({ body: true });
    const fill = new HemisphericLight('fill', new Vector3(0, 1, 0), s.scene);
    await s.frames(6);
    const tiles = () => s.scene.meshes.filter((m) => m.name === 'tile');
    expect(tiles().length).toBeGreaterThan(0);
    for (const m of tiles()) expect(m.layerMask & AWAY_LAYER).toBe(AWAY_LAYER);
    expect(fill.excludeWithLayerMask & AWAY_LAYER).toBe(AWAY_LAYER);
    // The camera still draws it.
    expect(s.camera.layerMask & AWAY_LAYER).toBe(AWAY_LAYER);
    s.view.setHeld(true);
    for (const m of tiles()) expect(m.layerMask & AWAY_LAYER).toBe(0);
    s.view.dispose();
    s.engine.dispose();
  });

  it('sets the scene’s sun from its own day while it is asked to, and not otherwise', async () => {
    const s = await setup({ body: true });
    const sun = new DirectionalLight('sun', new Vector3(0, -1, 0), s.scene);
    await s.frames(2);
    expect(sun.direction.asArray()).toEqual([0, -1, 0]);
    s.view.setSunFromAfar!(true);
    await s.frames(2);
    expect(sun.direction.asArray()).not.toEqual([0, -1, 0]);
    close(sun.direction.normalizeToNew().asArray(), sun.direction.asArray(), 1e-9);
    const set = sun.direction.clone();
    s.view.setSunFromAfar!(false);
    sun.direction = new Vector3(1, 0, 0);
    await s.frames(2);
    expect(sun.direction.asArray()).toEqual([1, 0, 0]);
    expect(set.length()).toBeCloseTo(1, 9);
    s.view.dispose();
    s.engine.dispose();
  });
});

describe('the planet that holds the visitor', () => {
  it('draws each far tile once what it is drawn with is built, so a tile of a new kind does not stall the frame', async () => {
    const s = await setup({});
    await s.frames(4);
    const tiles = s.scene.meshes.filter((m) => m.name === 'tile');
    expect(tiles.length).toBeGreaterThan(0);
    for (const t of tiles) expect(isCompileAhead(t)).toBe(true);
    s.view.dispose();
    s.engine.dispose();
  });

  it('is drawn smaller about a point of the scene when asked, looking from there as it would at its own size', async () => {
    const s = await setup({ body: true });
    const a = anchorTransform(R, 30, 40, 5000);
    const about: [number, number, number] = [3, 4, 5];
    s.view.setAnchor(a, { scale: 0.25, about });
    await s.frames(6);
    const tile = s.scene.meshes.find((m) => m.name === 'tile')!;
    tile.computeWorldMatrix(true);
    const p = a.apply([R + 126, 0, 0]);
    close(tile.getAbsolutePosition().asArray(), [0, 1, 2].map((k) => about[k]! + 0.25 * (p[k]! - about[k]!)), 1e-2);
    // At its own size again.
    s.view.setAnchor(a);
    tile.computeWorldMatrix(true);
    close(tile.getAbsolutePosition().asArray(), p, 1e-2);
    s.view.dispose();
    s.engine.dispose();
  });

  it('lands an arriving visitor at a link’s spot, facing its way, and puts them on the ground there', async () => {
    const s = await setup({ body: true });
    s.view.setHeld(true);
    s.view.arriveAt([0, 0], [90, -10]);
    // The heading and pitch turned into the controller's yaw and pitch.
    expect(s.looks.at(-1)![0]).toBeCloseTo(Math.PI / 2 + Math.PI, 9);
    expect(s.looks.at(-1)![1]).toBeCloseTo((10 * Math.PI) / 180, 9);
    await s.frames(10);
    expect(s.feet().y).toBeCloseTo(131, 1);
    s.view.dispose();
    s.engine.dispose();
  });

  it('says how high the eye is over its ground, for the flight speed', async () => {
    const s = await setup({ y: 1131 });
    await s.frames(12);
    expect(s.view.height()).toBeCloseTo(1000, 0);
    s.view.dispose();
    s.engine.dispose();
  });

  it('never says the eye is higher than it is over the planet, between looks at the ground', async () => {
    // Flown in from space, the eye drops faster than the ground is looked for under it: a height left from 50 km up
    // flew it through the ground before the next look, and the frames inside the planet flickered black.
    const s = await setup({ y: 50131 });
    await s.frames(12);
    expect(s.view.height()).toBeGreaterThan(40000);
    s.camera.position.y = 2131;
    await s.frames(1);
    expect(s.view.height()).toBeLessThan(2200);
    s.view.dispose();
    s.engine.dispose();
  });
});

describe('a planet’s sites', () => {
  const site = (lat: number, lon: number, name: string): VemlPlanetSite => ({
    href: { raw: `${name}.veml`, resolved: `https://sites.example/${name}.veml` },
    at: [lat, lon, 0],
    heading: 0,
    radius: 100,
  });

  it('loads the sites near the eye, from its document and its description, standing where they say, and not those far off', async () => {
    const s = await setup({
      sites: [site(0.001, 0, 'doc-near'), site(40, 40, 'doc-far')],
      description: { sites: [{ href: 'https://sites.example/desc-near.veml', at: '0,0.001', radius: 50 }] },
    });
    await s.frames(40);
    expect(s.loads.map((l) => l.site.href.raw).sort()).toEqual(['doc-near.veml', 'https://sites.example/desc-near.veml']);
    const near = s.loads.find((l) => l.site.href.raw === 'doc-near.veml')!;
    near.parent.computeWorldMatrix(true);
    const place = sitePlacement(R, near.site);
    close(near.parent.getAbsolutePosition().asArray(), s.view.anchorNow().apply(place.position), 1e-2);
    s.view.dispose();
    expect(s.loads.every((l) => l.gone)).toBe(true);
    s.engine.dispose();
  });

  it('caps a description’s sites at a hundred thousand, with a warning', () => {
    const sites = Array.from({ length: 100_001 }, (_, i) => ({ href: `s${i}.veml`, at: '0,0', radius: 10 }));
    const read = readPlanetDescription({ format: 'planet/1', terrain: 't.json', sites }, 'https://x.example/p.json');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.description.sites).toHaveLength(100_000);
    expect(read.warnings).toContain('veml:planet:too-many-sites');
  });
});

describe('the arrival a planet makes of a link', () => {
  it('leaves `on` to the world around the planet: the rest of the link still places the visitor', () => {
    expect(arrivalOf(planet, 'on=https%3A%2F%2Fx.example%2Fw.veml&at=10,20')).toEqual({ at: [10, 20], look: [0, 0], warnings: [] });
  });
});
