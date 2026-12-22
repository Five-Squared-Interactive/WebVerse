// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Long shadows on a planet's terrain at a low sun, from horizon data its
 * tiles carry (planet profile, "Horizon data"): how the description names
 * it, the arithmetic the terrain's shader does with it, and the plugin and
 * the loader that hand it the data. The arithmetic is run here in single
 * precision, as a GPU runs it, against a ray marched through the same ground.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import {
  HORIZON_AXIS_SINE,
  HORIZON_KINDS,
  HORIZON_SUN_SINE,
  horizonClearanceSingle,
  horizonLightOf,
  selectHorizonCode,
} from '../../src/scene/planet/horizonShadows';
import { SUN_RADIUS_RAD } from '../../src/scene/planet/atmosphere';

type Vec3 = [number, number, number];
const DEG = Math.PI / 180;

describe('a planet description naming horizon data', () => {
  const url = 'https://x.example/p.json';
  const base = { format: 'planet/1', terrain: 'terrain/tileset.json' };

  it('reads 8, 16 or 32 directions', () => {
    for (const directions of [8, 16, 32]) {
      const r = readPlanetDescription({ ...base, horizon: { directions } }, url);
      expect(r.ok && r.description.horizon).toEqual({ directions });
      expect(r.ok && r.warnings).toEqual([]);
    }
  });

  it('is a planet as before without one: nothing read, nothing warned', () => {
    const r = readPlanetDescription(base, url);
    expect(r.ok && 'horizon' in r.description).toBe(false);
    expect(r.ok && r.warnings).toEqual([]);
  });

  it('ignores one it cannot use, with a warning, and still reads the planet', () => {
    for (const horizon of [{ directions: 12 }, { directions: 64 }, { directions: '16' }, { directions: 16.5 }, {}, 'yes', 16, null, [16], { directions: -8 }]) {
      const r = readPlanetDescription({ ...base, horizon }, url);
      expect(r.ok, JSON.stringify(horizon)).toBe(true);
      expect(r.ok && 'horizon' in r.description, JSON.stringify(horizon)).toBe(false);
      expect(r.ok && r.warnings, JSON.stringify(horizon)).toEqual(['veml:planet:horizon-invalid']);
    }
  });
});

// ---- a ground, a march through it, and a horizon baked from it, all in doubles ----

const R = 1_737_400;
const bump = (d: number, s: number) => Math.exp(-(d * d) / (2 * s * s));
const place = (east: number, north: number): Vec3 => {
  const lat = north / R, lon = east / R;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
};
/** A rolling floor and a ridge 600 m high running north and south through longitude 0. */
const altitude = (d: Vec3): number => {
  const x = R * Math.atan2(d[2], d[0]), y = R * Math.asin(d[1]);
  return 8 * Math.sin(x / 2100 + 0.3) * Math.cos(y / 2900) + 600 * bump(x, 700) * (Math.abs(y) < 20_000 ? 1 : bump(Math.abs(y) - 20_000, 3000));
};
const HIGHEST = 620;

const frame = (up: Vec3): { north: Vec3; east: Vec3 } => {
  const across = Math.hypot(up[0], up[2]);
  if (across < 1e-6) return { north: [up[1] > 0 ? -1 : 1, 0, 0], east: [0, 0, 1] };
  return { north: [(-up[1] * up[0]) / across, across, (-up[1] * up[2]) / across], east: [-up[2] / across, 0, up[0] / across] };
};
const sunFrom = (up: Vec3, heading: number, elevation: number): Vec3 => {
  const { north, east } = frame(up);
  const c = Math.cos(elevation * DEG), s = Math.sin(elevation * DEG);
  return [0, 1, 2].map((k) => up[k]! * s + (north[k]! * Math.cos(heading * DEG) + east[k]! * Math.sin(heading * DEG)) * c) as Vec3;
};
/** Whether a straight line from just over the ground toward the sun meets ground. */
const shadowed = (up: Vec3, toSun: Vec3): boolean => {
  const r0 = R + altitude(up) + 0.005;
  for (let t = 1; t < 2 * R; ) {
    const q: Vec3 = [up[0] * r0 + toSun[0] * t, up[1] * r0 + toSun[1] * t, up[2] * r0 + toSun[2] * t];
    const r = Math.hypot(...q);
    if (r - R > HIGHEST && q[0] * toSun[0] + q[1] * toSun[1] + q[2] * toSun[2] > 0) return false;
    const clear = r - R - altitude([q[0] / r, q[1] / r, q[2] / r]);
    if (clear < 0) return true;
    t += Math.max(1, clear / 2);
  }
  return true;
};
/** The stored horizon at a point, as the profile defines it: direction k at 360° × k / n from north, sines held in 0 to 1. */
const bake = (up: Vec3, n: number, step: number): number[] => {
  const { north, east } = frame(up);
  const r0 = R + altitude(up);
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const h = (2 * Math.PI * k) / n;
    const toward = [0, 1, 2].map((i) => north[i]! * Math.cos(h) + east[i]! * Math.sin(h));
    let best = -1;
    for (let arc = step / R; arc < 0.2; arc += step / R) {
      const d = [0, 1, 2].map((i) => up[i]! * Math.cos(arc) + toward[i]! * Math.sin(arc)) as Vec3;
      const sine = (r1: number) => (r1 * Math.cos(arc) - r0) / Math.hypot(r1 * Math.sin(arc), r1 * Math.cos(arc) - r0);
      best = Math.max(best, sine(R + altitude(d)));
      if (sine(R + HIGHEST) < best) break;
    }
    out.push(Math.round(((best + 1) / 2) * 65535) / 65535);
  }
  return out;
};
/** The profile's arithmetic in doubles: the sine of the sun's elevation less the horizon's toward it. */
const clearance = (stored: number[], up: Vec3, toSun: Vec3): number => {
  const n = stored.length;
  const { north, east } = frame(up);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const turn = (Math.atan2(dot(east, toSun), dot(north, toSun)) / (2 * Math.PI)) * n;
  let horizon = 0;
  for (let k = 0; k < n; k++) horizon += Math.max(0, 1 - Math.abs(turn - k - n * Math.round((turn - k) / n))) * (stored[k]! * 2 - 1);
  return dot(up, toSun) - horizon;
};

/**
 * A tile's own frame: its points counted from near `centre`, turned and
 * mirrored as a loaded tile's are. Gives the matrix a shader is handed (sixteen
 * numbers, a row vector on the left) and a planet point's place in the tile.
 */
const tileFrame = (centre: Vec3) => {
  const turn = Matrix.RotationYawPitchRoll(0.7, -0.4, 1.1).multiply(Matrix.Scaling(-1, 1, 1));
  const toPlanet = turn.multiply(Matrix.Translation(centre[0] * R, centre[1] * R, centre[2] * R));
  const fromPlanet = toPlanet.clone().invert();
  return {
    toPlanet: Float32Array.from(toPlanet.m),
    local: (up: Vec3, alt: number): Vec3 => {
      const p = Vector3.TransformCoordinates(new Vector3(up[0] * (R + alt), up[1] * (R + alt), up[2] * (R + alt)), fromPlanet);
      return [p.x, p.y, p.z];
    },
  };
};

describe('the shader’s arithmetic, in single precision', () => {
  it('agrees with the profile’s in doubles to two parts in a hundred thousand, on a tile far from the centre, by the pole too', () => {
    for (const [lat, lon] of [[3, 20], [-89.2, 40], [89.9, -120], [-45, 179.9]] as const) {
      const centre: Vec3 = [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG)];
      const tile = tileFrame(centre);
      const { north, east } = frame(centre);
      for (let i = 0; i < 40; i++) {
        // Points up to 15 km from the tile's centre, each with a horizon of its own.
        const [e, n] = [Math.sin(i * 1.7) * 15_000, Math.cos(i * 2.3) * 15_000];
        const raw = [0, 1, 2].map((k) => centre[k]! * R + east[k]! * e + north[k]! * n);
        const len = Math.hypot(...raw);
        const up = raw.map((v) => v / len) as Vec3;
        const stored = Array.from({ length: 16 }, (_, k) => 0.5 + 0.04 * Math.sin(k * 1.3 + i) + 0.01 * Math.cos(k * 4.1));
        const toSun = sunFrom(up, i * 37, 1 + (i % 5));
        const single = horizonClearanceSingle(stored, 16, tile.toPlanet, tile.local(up, 250), toSun);
        expect(Math.abs(single - clearance(stored, up, toSun)), `${lat},${lon} point ${i}`).toBeLessThan(2e-5);
      }
    }
  });

  // The sun stands due west of every point of the stretch, and lower the further east. Its height is given where the
  // ridge's shadow ends at that height: on a sphere, a sun lower than that leaves no lit ground beyond the shadow.
  const SHADOW_END: Record<number, number> = { 1: 24_500, 3: 10_800, 10: 3_400 };
  for (const elevation of [1, 3, 10]) {
    it(`puts every shadow edge within 200 m of a ray march’s with the sun ${elevation}° up where the shadow ends`, () => {
      const xs = Array.from({ length: 380 }, (_, i) => 1500 + i * 100);
      const tile = tileFrame(place(20_000, 0));
      const toSun = sunFrom(place(SHADOW_END[elevation]!, 0), 270, elevation);
      const truth = xs.map((x) => shadowed(place(x, 0), toSun));
      const clear = xs.map((x) => {
        const up = place(x, 0);
        return horizonClearanceSingle(bake(up, 16, 25), 16, tile.toPlanet, tile.local(up, altitude(up)), toSun);
      });
      const edges = xs.filter((_, i) => i > 0 && truth[i] !== truth[i - 1]);
      expect(truth.filter(Boolean).length).toBeGreaterThan(10);
      expect(truth.filter((t) => !t).length).toBeGreaterThan(10);
      let wrong = 0;
      xs.forEach((x, i) => {
        if (clear[i]! < 0 === truth[i]) return;
        wrong++;
        // They differ only at an edge, or where the sun grazes the ground within 0.006° of its horizon.
        if (Math.abs(clear[i]!) < 1e-4) return;
        expect(Math.min(...edges.map((e) => Math.abs(e - x))), `at ${x} m`).toBeLessThanOrEqual(200);
      });
      expect(wrong / xs.length).toBeLessThan(0.02);
    });
  }

  it('reads direction k as 360° × k / n clockwise from north, and the line between two around the ring', () => {
    const up = place(0, 0);
    const tile = tileFrame(up);
    const values = (set: Record<number, number>, n = 8) => Array.from({ length: n }, (_, k) => ((set[k] ?? 0) + 1) / 2);
    const clear = (heading: number, set: Record<number, number>, n = 8) => horizonClearanceSingle(values(set, n), n, tile.toPlanet, tile.local(up, 0), sunFrom(up, heading, 0));
    expect(clear(90, { 2: 0.4 })).toBeCloseTo(-0.4, 5);
    expect(clear(270, { 2: 0.4 })).toBeCloseTo(0, 5);
    expect(clear(0, { 0: 0.3 })).toBeCloseTo(-0.3, 5);
    expect(clear(180, { 0: 0.3 })).toBeCloseTo(0, 5);
    expect(clear(90 + 22.5, { 2: 0.4, 3: 0.1 })).toBeCloseTo(-0.25, 5);
    expect(clear(90 + 11.25, { 2: 0.4, 3: 0.1 })).toBeCloseTo(-0.325, 5);
    expect(clear(337.5, { 7: 0.3, 0: 0.1 })).toBeCloseTo(-0.2, 5);
    // Thirty-two directions: the last of the eighth attribute is 348.75°.
    expect(clear(348.75, { 31: 0.2 }, 32)).toBeCloseTo(-0.2, 5);
    expect(clear(90, { 8: 0.2 }, 32)).toBeCloseTo(-0.2, 5);
    expect(clear(90, { 4: 0.2 }, 16)).toBeCloseTo(-0.2, 5);
  });

  it('never shadows where nothing is stored, and softens the edge over the sun’s disc as the shell draws it', () => {
    const up = place(5000, 3000);
    const tile = tileFrame(up);
    for (const elevation of [-60, -1, 0, 2]) {
      expect(horizonLightOf(horizonClearanceSingle(new Array<number>(16).fill(0), 16, tile.toPlanet, tile.local(up, 0), sunFrom(up, 200, elevation)), HORIZON_SUN_SINE)).toBe(1);
    }
    expect(HORIZON_SUN_SINE).toBeCloseTo(Math.sin(SUN_RADIUS_RAD), 6);
    expect(horizonLightOf(0, HORIZON_SUN_SINE)).toBeCloseTo(0.5, 6);
    expect(horizonLightOf(-HORIZON_SUN_SINE, HORIZON_SUN_SINE)).toBe(0);
    expect(horizonLightOf(HORIZON_SUN_SINE, HORIZON_SUN_SINE)).toBe(1);
    expect(horizonLightOf(HORIZON_SUN_SINE / 2, HORIZON_SUN_SINE)).toBeCloseTo(0.84375, 6);
    // On the axis the frame is that of longitude 0.
    const pole: Vec3 = [0, -1, 0];
    const cap = tileFrame(pole);
    const stored = Array.from({ length: 8 }, (_, k) => (k === 2 ? 0.7 : 0.5));
    // East at longitude 0 is +z; toward it and level, the horizon there (0.4) stands over the sun.
    expect(horizonClearanceSingle(stored, 8, cap.toPlanet, cap.local(pole, 0), [0, 0, 1])).toBeCloseTo(-0.4, 5);
    // North at the south pole, along longitude 0, is +x; at the north pole it is -x.
    const northward = Array.from({ length: 8 }, (_, k) => (k === 0 ? 0.6 : 0.5));
    expect(horizonClearanceSingle(northward, 8, cap.toPlanet, cap.local(pole, 0), [1, 0, 0])).toBeCloseTo(-0.2, 5);
    const top = tileFrame([0, 1, 0]);
    expect(horizonClearanceSingle(northward, 8, top.toPlanet, top.local([0, 1, 0], 0), [-1, 0, 0])).toBeCloseTo(-0.2, 5);
    expect(horizonClearanceSingle(northward, 8, top.toPlanet, top.local([0, 1, 0], 0), [1, 0, 0])).toBeCloseTo(0, 5);
    expect(HORIZON_AXIS_SINE).toBe(1e-6);
  });
});

describe('the horizon’s shader code', () => {
  it('is written for both languages with the same arithmetic: the frame, the turn, the ring, the soft edge', () => {
    for (const kind of ['webgpu', 'webgl2']) {
      const c = selectHorizonCode(kind);
      for (const kindName of HORIZON_KINDS) expect(c.vertexDefinitions, `${kind} ${kindName}`).toContain(kindName);
      expect(c.vertexDefinitions, kind).toContain('vHorizonClear');
      expect(c.vertex, kind).toContain('horizonToPlanet');
      expect(c.vertex, kind).toContain('horizonSun');
      expect(c.vertex, kind).toMatch(/atan2?\(/);
      expect(c.vertex, kind).toContain('0.000001');
      expect(c.vertex, kind).toContain('6.283185307');
      // The ring: each direction's share falls from 1 on it to 0 a whole direction away, wrapped around.
      expect(c.vertexDefinitions, kind).toMatch(/max\(.*1\.0 - abs\(off\)/);
      expect(c.vertexDefinitions, kind).toMatch(/count \* floor\(off \/ count \+ 0\.5\)/);
      expect(c.vertexDefinitions, kind).toContain('stored * 2.0 - 1.0');
      // Direction k is the (k mod 4)th of set k / 4: the sets start at 0, 4, 8, and so on.
      for (const [set, first] of [[0, '0.0'], [1, '4.0'], [3, '12.0'], [7, '28.0']] as const) expect(c.vertex, `${kind} set ${set}`).toMatch(new RegExp(`horizonSet\\((vertexInputs\\.)?horizon${set}, ${first.replace('.', '\\.')}, horizonTurn, horizonCount\\)`));
      expect(c.fragmentDefinitions, kind).toContain('smoothstep');
      expect(c.fragmentDefinitions, kind).toContain('horizonSoft');
      // Thirty-two directions only where the tile carries them.
      expect(c.vertex, kind).toContain('#ifdef HORIZON16');
      expect(c.vertex, kind).toContain('#ifdef HORIZON32');
      // Only a directional light that is the sun is cut, in its own colour, before it lights anything.
      const light = c.light(2);
      expect(light, kind).toContain('defined(DIRLIGHT2)');
      expect(light, kind).toContain('diffuse2');
      expect(light, kind).toContain('light2.vLightData');
      expect(light, kind).toContain('horizonSunScene');
    }
    expect(selectHorizonCode('webgpu').vertex).toContain('vertexOutputs.vHorizonClear');
    expect(selectHorizonCode('webgpu').vertex).toContain('vertexInputs.horizon0');
    expect(selectHorizonCode('webgl2').vertex).not.toContain('vertexOutputs');
    expect(selectHorizonCode('webgpu').light(0)).toContain('fragmentInputs.vHorizonClear');
  });

  it('cuts the light where the engine’s own light code takes each light’s colour', () => {
    // The engine's light code as it is installed, read as text: the places this plugin writes into must still be there.
    for (const language of ['Shaders', 'ShadersWGSL']) {
      const code = readFileSync(join(process.cwd(), 'node_modules', '@babylonjs', 'core', language, 'ShadersInclude', 'lightFragment.js'), 'utf8');
      expect(code).toContain('#define CUSTOM_LIGHT{X}_COLOR');
      expect(code).toMatch(/diffuse\{X\}(: vec4f)?=light\{X\}\.vLightDiffuse;\s*#define CUSTOM_LIGHT\{X\}_COLOR/);
      expect(code).toContain('light{X}.vLightData');
    }
  });
});

interface Plugin {
  isEnabled: boolean;
  prepareDefines(d: Record<string, boolean>, scene: Scene, mesh: Mesh): void;
  getAttributes(a: string[], scene: Scene, mesh: Mesh): void;
  bindForSubMesh(ubo: unknown, scene: Scene, engine: unknown, subMesh: unknown): void;
  getCustomCode(type: string, language?: number): Record<string, string> | null;
}

describe('the horizon’s chunk', () => {
  const setUp = async (directions: number) => {
    const { createHorizonShadowsOn } = await import('../../src/scene/planet/horizonShadowsChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode('planet', scene);
    const tiles = new WeakSet<object>();
    const warned: string[] = [];
    const handle = createHorizonShadowsOn(scene, { isTileMaterial: (m) => tiles.has(m), root, directions, warn: (n) => warned.push(n) });
    const tileMaterial = (name: string) => {
      const m = new StandardMaterial(name, scene);
      tiles.add(m);
      return m;
    };
    const mesh = (sets: number, extra: string[] = []) => {
      const m = new Mesh('m', scene);
      const v = new VertexData();
      v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
      v.indices = [0, 1, 2];
      v.applyToMesh(m);
      for (let k = 0; k < sets; k++) m.setVerticesBuffer(new VertexBuffer(engine, new Float32Array(12).fill(0.5), HORIZON_KINDS[k]!, false, false, 4));
      for (const kind of extra) m.setVerticesBuffer(new VertexBuffer(engine, new Float32Array(6), kind, false, false, 2));
      return m;
    };
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<Plugin>('HorizonShadows') ?? null;
    return { engine, scene, root, handle, tileMaterial, mesh, plugin, warned };
  };

  it('goes on the tiles’ materials as they arrive and on no other, and stops with the view', async () => {
    const { scene, handle, tileMaterial, plugin, engine } = await setUp(16);
    const other = new StandardMaterial('sign', scene);
    const ground = tileMaterial('ground');
    handle.update();
    expect(plugin(ground)?.isEnabled).toBe(true);
    expect(plugin(other)).toBeNull();
    handle.dispose();
    expect(plugin(ground)?.isEnabled).toBe(false);
    engine.dispose();
  });

  it('draws only a mesh that carries all of its directions, and says so once for one that carries some', async () => {
    for (const [directions, sets] of [[8, 2], [16, 4], [32, 8]] as const) {
      const { scene, handle, tileMaterial, mesh, plugin, warned, engine } = await setUp(directions);
      const ground = tileMaterial('ground');
      handle.update();
      const p = plugin(ground)!;
      const defines = (m: Mesh) => {
        const d: Record<string, boolean> = {};
        p.prepareDefines(d, scene, m);
        return d;
      };
      const whole = mesh(sets);
      expect(defines(whole)).toMatchObject({ HORIZON: true, HORIZON16: directions >= 16, HORIZON32: directions === 32 });
      const kinds: string[] = [];
      p.getAttributes(kinds, scene, whole);
      expect(kinds).toEqual(HORIZON_KINDS.slice(0, sets));
      // A tile with none is drawn as it always was, and nothing is said.
      const none = mesh(0);
      expect(defines(none)['HORIZON']).toBe(false);
      const untouched: string[] = [];
      p.getAttributes(untouched, scene, none);
      expect(untouched).toEqual([]);
      expect(warned).toEqual([]);
      // One with too few, or too many, is drawn without, and warned of once.
      expect(defines(mesh(sets - 1))['HORIZON']).toBe(false);
      if (sets < 8) expect(defines(mesh(sets + 1))['HORIZON']).toBe(false);
      expect(defines(mesh(sets - 1))['HORIZON']).toBe(false);
      expect(warned).toEqual(['veml:planet:horizon-invalid']);
      engine.dispose();
    }
  });

  it('leaves a mesh alone that would have more than sixteen attributes with it', async () => {
    const { scene, handle, tileMaterial, mesh, plugin, engine } = await setUp(32);
    const ground = tileMaterial('ground');
    handle.update();
    const p = plugin(ground)!;
    const d: Record<string, boolean> = {};
    // Position, and eight more of its own: seventeen with the horizon's eight.
    p.prepareDefines(d, scene, mesh(8, ['normal', 'uv', 'uv2', 'uv3', 'uv4', 'uv5', 'uv6', 'color']));
    expect(d['HORIZON']).toBe(false);
    engine.dispose();
  });

  it('hands the shader each tile’s place in the planet’s frame and the sun there, from the sun’s own light', async () => {
    const { scene, root, handle, tileMaterial, mesh, plugin, engine } = await setUp(8);
    // The planet turned and away from the scene's origin, drawn at a third of its size. (The distances are ones this
    // test's single-precision matrices hold to a centimetre; a world's scene keeps its matrices in doubles.)
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.3, 1.2, -0.5);
    root.position.set(4000, -2000, 900);
    root.scaling.setAll(1 / 3);
    const ground = tileMaterial('ground');
    handle.update();
    const tile = mesh(2);
    tile.parent = root;
    tile.position.set(1000, 2000, 15_000);
    tile.rotationQuaternion = Quaternion.RotationYawPitchRoll(-1, 0.2, 0.4);
    const light = new DirectionalLight('sun', new Vector3(-0.2, -0.1, 0.9).normalize(), scene);
    root.computeWorldMatrix(true);
    tile.computeWorldMatrix(true);
    const sent: Record<string, number[]> = {};
    const ubo = {
      updateMatrix: (n: string, m: Matrix) => void (sent[n] = Array.from(m.m)),
      updateFloat3: (n: string, x: number, y: number, z: number) => void (sent[n] = [x, y, z]),
      updateFloat: (n: string, x: number) => void (sent[n] = [x]),
    };
    plugin(ground)!.bindForSubMesh(ubo, scene, engine, { getMesh: () => tile });
    // A point of the tile, through the matrix handed over, is where the tile's own placement under the planet puts it.
    const local = new Vector3(3, -4, 5);
    const there = Vector3.TransformCoordinates(local, Matrix.FromArray(sent['horizonToPlanet']!));
    const expected = Vector3.TransformCoordinates(local, tile.computeWorldMatrix(true).multiply(root.getWorldMatrix().clone().invert()));
    expect(there.subtract(expected).length()).toBeLessThan(1e-3);
    const own = Vector3.TransformCoordinates(local, Matrix.Compose(Vector3.One(), tile.rotationQuaternion!, tile.position));
    expect(there.subtract(own).length()).toBeLessThan(0.05);
    // The sun: away from where the light points, in the scene and in the planet's frame.
    const toSun = light.direction.scale(-1).normalize();
    expect(sent['horizonSunScene']![0]).toBeCloseTo(toSun.x, 6);
    expect(sent['horizonSunScene']![2]).toBeCloseTo(toSun.z, 6);
    const inPlanet = Vector3.TransformNormal(toSun, Matrix.FromQuaternionToRef(root.rotationQuaternion!, new Matrix()).invert());
    for (const [k, v] of [inPlanet.x, inPlanet.y, inPlanet.z].entries()) expect(sent['horizonSun']![k]).toBeCloseTo(v, 6);
    expect(Math.hypot(...sent['horizonSun']!)).toBeCloseTo(1, 6);
    expect(sent['horizonSoft']).toEqual([HORIZON_SUN_SINE]);
    engine.dispose();
  });

  it('puts its code at each light’s colour, for both kinds of material', async () => {
    const { handle, tileMaterial, plugin, engine } = await setUp(16);
    const ground = tileMaterial('ground');
    handle.update();
    const fragment = plugin(ground)!.getCustomCode('fragment')!;
    for (let x = 0; x < 8; x++) expect(fragment[`CUSTOM_LIGHT${x}_COLOR`], `light ${x}`).toContain(`diffuse${x}`);
    expect(fragment['CUSTOM_FRAGMENT_DEFINITIONS']).toContain('vHorizonClear');
    const vertex = plugin(ground)!.getCustomCode('vertex')!;
    expect(vertex['CUSTOM_VERTEX_DEFINITIONS']).toContain('horizon0');
    expect(vertex['CUSTOM_VERTEX_MAIN_END']).toContain('vHorizonClear');
    engine.dispose();
  });
});

/** A glb of one triangle whose primitive carries the given extra attributes. */
function glbWith(attributes: { name: string; type: string; componentType: number; normalized?: boolean; count?: number; values: number[] }[]): ArrayBuffer {
  const parts: Buffer[] = [Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), Buffer.from(new Uint16Array([0, 1, 2, 0]).buffer)];
  const accessors: Record<string, unknown>[] = [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
    { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
  ];
  const named: Record<string, number> = { POSITION: 0 };
  for (const a of attributes) {
    const data = a.componentType === 5126 ? new Float32Array(a.values) : a.componentType === 5123 ? new Uint16Array(a.values) : new Uint8Array(a.values);
    const bytes = Buffer.from(data.buffer);
    parts.push(Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]));
    named[a.name] = accessors.length;
    accessors.push({ bufferView: parts.length - 1, componentType: a.componentType, count: a.count ?? 3, type: a.type, ...(a.normalized ? { normalized: true } : {}) });
  }
  let at = 0;
  const bufferViews = parts.map((p) => {
    const v = { buffer: 0, byteOffset: at, byteLength: p.length };
    at += p.length;
    return v;
  });
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: named, indices: 1, material: 0 }] }],
      materials: [{ name: 'ground' }],
      buffers: [{ byteLength: at }],
      bufferViews,
      accessors,
    }),
  );
  const jsonPadded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'ascii');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + jsonPadded.length + 8 + bin.length, 8);
  const chunk = (kind: number, body: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(body.length, 0);
    h.writeUInt32LE(kind, 4);
    return Buffer.concat([h, body]);
  };
  const all = Buffer.concat([head, chunk(0x4e4f534a, jsonPadded), chunk(0x004e4942, bin)]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

describe('a terrain tile’s horizon attributes, read from its glb', () => {
  const shorts = (k: number) => Array.from({ length: 12 }, (_, i) => (k * 1000 + i * 4000) % 65536);
  const horizon = (k: number, over: Partial<Parameters<typeof glbWith>[0][number]> = {}) => ({ name: `_HORIZON_${k}`, type: 'VEC4', componentType: 5123, normalized: true, values: shorts(k), ...over });
  const load = async (glb: ArrayBuffer, options?: { horizon?: boolean }) => {
    const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const container = await loadGlbContainer(glb, scene, 'tile.glb', undefined, options);
    const mesh = container.meshes.find((m) => m.getTotalVertices() > 0) as Mesh;
    return { engine, mesh };
  };

  it('become vertex data of their own, four directions a set, each value from 0 to 1', async () => {
    const { engine, mesh } = await load(glbWith([horizon(0), horizon(1)]), { horizon: true });
    expect(mesh.getVerticesDataKinds().filter((k) => k.startsWith('horizon')).sort()).toEqual(['horizon0', 'horizon1']);
    const second = mesh.getVerticesData('horizon1')!;
    expect(second.length).toBe(12);
    shorts(1).forEach((v, i) => expect(second[i]!).toBeCloseTo(v / 65535, 6));
    expect(mesh.getVerticesData('horizon0')![5]!).toBeCloseTo(shorts(0)[5]! / 65535, 6);
    expect(mesh.getTotalVertices()).toBe(3);
    engine.dispose();
  });

  it('reads floats as they are, and up to eight sets', async () => {
    const floats = Array.from({ length: 12 }, (_, i) => i / 12);
    const sets = Array.from({ length: 8 }, (_, k) => horizon(k, { componentType: 5126, normalized: false, values: floats }));
    const { engine, mesh } = await load(glbWith(sets), { horizon: true });
    expect(mesh.getVerticesDataKinds().filter((k) => k.startsWith('horizon')).sort()).toEqual([...HORIZON_KINDS].sort());
    floats.forEach((v, i) => expect(mesh.getVerticesData('horizon7')![i]!).toBeCloseTo(v, 6));
    engine.dispose();
  });

  it('are left where no planet asks for them', async () => {
    const { engine, mesh } = await load(glbWith([horizon(0), horizon(1)]));
    expect(mesh.getVerticesDataKinds().filter((k) => k.startsWith('horizon'))).toEqual([]);
    engine.dispose();
  });

  it('are ignored, with a warning and the tile still drawn, when they are not what the profile says', async () => {
    const broken: Record<string, ReturnType<typeof horizon>[]> = {
      'three numbers a vertex': [horizon(0, { type: 'VEC3', values: shorts(0).slice(0, 9) }), horizon(1)],
      'shorts that are not normalized': [horizon(0, { normalized: false }), horizon(1)],
      'fewer values than vertices': [horizon(0, { count: 2 }), horizon(1)],
      'a set missing from the middle': [horizon(0), horizon(2)],
      'nine sets': Array.from({ length: 9 }, (_, k) => horizon(k)),
      'an odd number of sets': [horizon(0), horizon(1), horizon(2)],
      'signed bytes': [horizon(0, { componentType: 5120, normalized: true, values: shorts(0).map((v) => v % 100) }), horizon(1)],
    };
    for (const [what, attributes] of Object.entries(broken)) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { engine, mesh } = await load(glbWith(attributes), { horizon: true });
      expect(mesh.getTotalVertices(), what).toBe(3);
      expect(mesh.getVerticesDataKinds().filter((k) => k.startsWith('horizon')), what).toEqual([]);
      expect(warn.mock.calls.some((c) => String(c[0]).includes('veml:planet:horizon-invalid')), what).toBe(true);
      warn.mockRestore();
      engine.dispose();
    }
  });
});
