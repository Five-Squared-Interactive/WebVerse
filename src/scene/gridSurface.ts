// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A grid a script fills (script interface §2.6): `MeshEntity.CreateGrid`,
 * `SetGridPositions`, `SetGridShade`.
 *
 * A script gives a grid of points, row by row, and the surface between
 * them is drawn here: two triangles for each cell of four neighbouring
 * points. The script then writes every point's place again, or every
 * point's shade, as often as every frame: ground that follows the view,
 * shaded by the script's own reckoning of the light. Nothing but the
 * numbers changes; the triangles are made once.
 *
 * The surface is unlit. It is drawn in its colour times each point's
 * shade, from both sides, and no light of the world changes it, so there
 * are no normals to work out when the points move.
 *
 * The grid is drawn under an entity's own node, so the entity's place,
 * turn, visibility and deletion are the grid's. It is not one of the
 * entity's meshes as the scene counts them, which is what keeps it from
 * ever being stood on: a surface of half a million triangles that moves
 * every frame is no floor for the walking collider.
 *
 * The arrays arrive as their own bytes and are copied once, into arrays
 * kept here. The bytes are a script's own array, or a plugin's data the
 * shell read from the world's own store for the script: the two are
 * written the same way and held to the same rules. An array of the wrong length, or a place that is not a finite
 * number, changes nothing.
 *
 * A grid may also carry a detail, a picture repeated across it by the place
 * of each point, so that it stays put on the ground as the script moves the
 * grid under the view.
 *
 * A grid may show more than its colour and shade. It carries a second
 * number at every point, and a ramp draws that number as a colour inside a
 * circle; and a shade map, a picture the script fills, is multiplied over
 * the whole surface. Both are parts of the grid's one unlit material, added
 * when a script first asks for them (gridLookChunk.ts). A ramp is a few
 * numbers the shader reads, kept here and changed in place: moving it
 * writes nothing at the points.
 *
 * This loads with the script engine, never before. The scene's own code
 * only says which node is an entity's. The mesh and material classes are
 * the ones the scene already has, found at run time: importing them here
 * would split them out of the first download and make it larger.
 */
import { GetClass } from '@babylonjs/core/Misc/typeStore';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { Node } from '@babylonjs/core/node';
import type { StandardMaterial } from '../engine/shaderImports';
import type { EntityModel } from './modelNodes';
import type { DetailState, DetailTexture, GridLookModule, RampState, ShadeMap } from './gridLookChunk';

/**
 * The most points along one side of a grid, the most points all of a world's grids hold together, and the most
 * grids a world has at once.
 */
export const GRID_LIMITS = { side: 1025, worldPoints: 2_097_152, grids: 64, mapSide: 2048, worldMapPixels: 8_388_608, rampStops: 8, address: 2048 } as const;
/** The name a grid's second number is known by on its mesh. */
const VALUES = 'gridValue';

/** A grid's shade map as it is kept here: its size and its pixels, four bytes each. */
export interface ShadeMapState {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** The engine's names for a mesh's positions and its points' colours. */
const POSITIONS = 'position';
const COLORS = 'color';

export interface GridSurfaces {
  /**
   * Makes a grid under a new entity and answers the entity's id. `positions` and `shade` are the bytes of the
   * script's arrays: three 32-bit floats a point, row by row, and one a point. `shade` undefined is no shade
   * given; null is one that was not an array of floats. `makeEntity` is called only for a grid that will be made.
   * Null, with nothing made and the reason said, for a grid outside the bounds or arrays that do not fit it.
   */
  create(spec: unknown, positions: Uint8Array | null, shade: Uint8Array | null | undefined, makeEntity: () => string | null): string | null;
  /** Writes every point's place again. False, with nothing changed, for no such grid or an array that does not fit. */
  setPositions(id: string, positions: Uint8Array | null): boolean;
  /** Writes every point's shade again, each held to 0 to 1. False, with nothing changed, for no such grid or an array that does not fit. */
  setShade(id: string, shade: Uint8Array | null): boolean;
  /**
   * Writes every point's second number again: one 32-bit float a point. False, with nothing changed, for no such
   * grid, an array that does not fit, or a number that is not finite.
   */
  setValues(id: string, values: Uint8Array | null): boolean;
  /**
   * Sets the grid's ramp, or with null turns it off: `{ low, high, colors, center, radius, opacity?, outside?,
   * shaded?, edge? }`. False,
   * with the ramp as it was, for no such grid or anything that is not a ramp.
   */
  setRamp(id: string, ramp: unknown): boolean;
  /** The numbers the shader reads for the grid's ramp, changed in place; null for a grid that never had one. */
  rampOf(id: string): RampState | null;
  /**
   * Lays a picture over the grid, multiplied with it, or with a null `spec` takes it away. `spec` is
   * `{ width, height }`; `pixels` is one byte a pixel (a grey) or four (red, green, blue and one unused), row by
   * row. False, with the map as it was, for no such grid, a size out of bounds, or pixels that do not fit it.
   */
  setShadeMap(id: string, spec: unknown, pixels: Uint8Array | null): boolean;
  /** The grid's shade map as kept; null for a grid without one. */
  shadeMapOf(id: string): ShadeMapState | null;
  /**
   * Sets the grid's detail, or with null takes it away: `{ image, tile, strength?, offset? }`. False, with the
   * detail as it was, for no such grid, anything that is not a detail, or a picture that cannot be asked for.
   */
  setDetail(id: string, detail: unknown): boolean;
  /** The grid's detail as kept; null for a grid without one. */
  detailOf(id: string): DetailState | null;
  /** How many bytes the positions, the shades or the second numbers of entity `id`'s grid are; null for an entity that carries no grid. */
  bytesOf(id: string, which: 'positions' | 'shade' | 'values'): number | null;
  /** Resolves once every ramp and shade map asked for so far is in place. */
  settled(): Promise<void>;
}

interface Grid {
  mesh: Mesh;
  points: number;
  /** The places drawn now, and the array the next ones are read into: the two change over on each write that is taken. */
  places: Float32Array;
  spare: Float32Array;
  /** Each point's colour as the engine draws it: its shade three times over, and 1. */
  colors: Float32Array;
  /** The shades as they arrive, before they are held to their range. */
  shades: Float32Array;
  /** Where the box of the places being read is put. */
  box: Box;
  columns: number;
  rows: number;
  /** The surface's own colour. */
  color: [number, number, number];
  /** Each point's second number, once any was given or a ramp was set. */
  values?: Float32Array;
  /** The ramp's numbers, read by the shader each time the grid is drawn. */
  ramp?: RampState;
  /** Whether the ramp's part of the material has been asked for. */
  ramped?: boolean;
  /** The detail, and how the shader is told a picture came, went or arrived. */
  detail?: DetailState;
  detailed?: boolean;
  redetail?: () => void;
  /** The shade map wanted, and the one in place. */
  map?: ShadeMapState;
  drawn?: ShadeMap;
  /** Whether a refused array has been spoken of, so a script that sends one every frame is told once. */
  said: boolean;
}

const isNode = (n: unknown): n is Node => !!n && typeof n === 'object' && 'getScene' in n && 'getChildren' in n;

/** Copies an array's bytes into `into` when they are exactly as many floats; false, with `into` as it was, when they are not. */
function read(bytes: Uint8Array | null | undefined, into: Float32Array): boolean {
  if (!bytes || bytes.byteLength !== into.byteLength) return false;
  new Uint8Array(into.buffer, into.byteOffset, into.byteLength).set(bytes);
  return true;
}

/** The least and the greatest of a grid's places along each axis: x, y, z, then x, y, z. */
type Box = [number, number, number, number, number, number];

/**
 * Whether every place is finite, with the box they lie in put into `box`. One pass does both, because the places
 * are a megabyte or three and are written every frame: a number that is not finite turns the sum into one that is
 * not, whatever comes after, so nothing is tested point by point.
 */
function measure(places: Float32Array, box: Box): boolean {
  let sum = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < places.length; i += 3) {
    const x = places[i]!;
    const y = places[i + 1]!;
    const z = places[i + 2]!;
    sum += (x + y + z) * 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  box[0] = minX;
  box[1] = minY;
  box[2] = minZ;
  box[3] = maxX;
  box[4] = maxY;
  box[5] = maxZ;
  return sum === 0;
}

/**
 * Gives a mesh the box its places lie in, which is what decides whether it is in view. The engine would work the
 * box out itself with a pass of its own over every place; it has just been worked out here.
 */
function bound(mesh: Mesh, box: Box): void {
  const info = mesh.getBoundingInfo();
  const held = info.boundingBox;
  held.minimum.copyFromFloats(box[0], box[1], box[2]);
  held.maximum.copyFromFloats(box[3], box[4], box[5]);
  info.reConstruct(held.minimum, held.maximum, mesh.getWorldMatrix());
}

/** Each shade into its point's colour, held to 0 to 1; a shade that is not a number is 0. */
function shadeInto(shades: Float32Array, colors: Float32Array): void {
  for (let i = 0, c = 0; i < shades.length; i++, c += 4) {
    const s = shades[i]!;
    const held = s > 0 ? (s < 1 ? s : 1) : 0;
    colors[c] = held;
    colors[c + 1] = held;
    colors[c + 2] = held;
  }
}

/** The triangles of a grid: for each cell, its four corners as two triangles. */
function trianglesOf(columns: number, rows: number): Uint32Array {
  const out = new Uint32Array((columns - 1) * (rows - 1) * 6);
  let o = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = a + columns;
      const e = d + 1;
      out[o++] = a;
      out[o++] = d;
      out[o++] = b;
      out[o++] = b;
      out[o++] = d;
      out[o++] = e;
    }
  }
  return out;
}

const side = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= GRID_LIMITS.side;
/** A colour's part, 0 to 1; 1 where it is not given as a finite number. */
const part = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const unit = (v: number): number => Math.min(1, Math.max(0, v));

export function createGridSurfaces(
  modelOf: (id: string) => EntityModel | null,
  warn: (message: string) => void = () => {},
  /** The parts of a grid's material beyond its colour and shade, fetched once. */
  load: () => Promise<GridLookModule> = () => import('./gridLookChunk'),
  /** The picture a script names by its address, from the scene; null where there is none to be had. */
  image: (file: string) => DetailTexture | null = () => null,
): GridSurfaces {
  let look: GridLookModule | undefined;
  let loading: Promise<void> | undefined;
  /** Runs `run` with the material's further parts: now when they are here, or as they arrive. */
  const withLook = (run: (m: GridLookModule) => void): void => {
    if (look) return run(look);
    loading ??= load().then(
      (m) => void (look = m),
      (err: unknown) => warn(`[webverse] grid: the code for ramps and shade maps did not load, so none is drawn (${err instanceof Error ? err.message : String(err)})`),
    );
    loading = loading.then(() => {
      if (look) run(look);
    });
  };
  let worldMapPixels = 0;
  /** Each grid by its entity's id. A grid leaves when its mesh goes, which is when its entity does. */
  const grids = new Map<string, Grid>();
  let worldPoints = 0;

  /** Brings the picture drawn over a grid in step with the shade map it is to have: written in place, made, or let go. */
  const place = (grid: Grid): void => {
    if (!look || grid.mesh.isDisposed()) return;
    const want = grid.map;
    if (want && grid.drawn && grid.drawn.width === want.width && grid.drawn.height === want.height) return grid.drawn.update(want.rgba);
    grid.drawn?.dispose();
    grid.drawn = want ? look.makeShadeMap(grid.mesh.getScene(), grid.mesh.material, want.width, want.height, want.rgba) : undefined;
  };

  /** The grid of entity `id`, while its entity still carries it: a grid is forgotten as its mesh goes. */
  const gridOf = (id: string): Grid | undefined => grids.get(id);
  const refuse = (grid: Grid, id: string, why: string): false => {
    if (!grid.said) warn(`[webverse] grid: '${id}' was not changed: ${why}. Further refusals for this grid are not shown`);
    grid.said = true;
    return false;
  };

  return {
    create(spec, positions, shade, makeEntity) {
      const no = (why: string): null => {
        warn(`[webverse] grid: no grid was made: ${why}`);
        return null;
      };
      if (!spec || typeof spec !== 'object') return no('it was not described');
      const { columns, rows, color } = spec as { columns?: unknown; rows?: unknown; color?: unknown };
      if (!side(columns) || !side(rows)) return no(`columns and rows are each a whole number from 2 to ${GRID_LIMITS.side}`);
      const points = columns * rows;
      if (grids.size >= GRID_LIMITS.grids) return no(`this world already has ${GRID_LIMITS.grids} grids`);
      if (worldPoints + points > GRID_LIMITS.worldPoints) {
        return no(`its ${points} points would take this world's grids past ${GRID_LIMITS.worldPoints} points in all`);
      }
      const places = new Float32Array(points * 3);
      if (!read(positions, places)) return no(`positions must be a Float32Array of ${points * 3} numbers, three for each of ${columns} by ${rows} points`);
      const box: Box = [0, 0, 0, 0, 0, 0];
      if (!measure(places, box)) return no('a position is not a finite number');
      const shades = new Float32Array(points).fill(1);
      if (shade !== undefined && !read(shade, shades)) return no(`shade must be a Float32Array of ${points} numbers, one for each point`);
      const colors = new Float32Array(points * 4).fill(1);
      shadeInto(shades, colors);

      const Meshes = GetClass('BABYLON.Mesh') as typeof Mesh | null;
      if (!Meshes) return no('this client cannot draw one');

      const id = makeEntity();
      const root = id === null ? null : modelOf(id)?.root;
      if (id === null || !isNode(root)) return null;
      const scene: Scene = root.getScene();
      // No name: a script reaches a model's nodes by their names, and this is no part of a model.
      const mesh = new Meshes('', scene);
      mesh.parent = root;
      mesh.setVerticesData(POSITIONS, places, true);
      mesh.setVerticesData(COLORS, colors, true, 4);
      mesh.setIndices(trianglesOf(columns, rows), points);
      bound(mesh, box);
      mesh.isPickable = false;
      // Never solid, whatever sets the engine's flag afterwards: the flag is held on the mesh itself.
      Object.defineProperty(mesh, 'checkCollisions', { configurable: true, get: () => false, set: () => {} });
      const material = new (scene.defaultMaterial.constructor as typeof StandardMaterial)('', scene);
      // Unlit: with no light counted, what is drawn is this colour times the point's own.
      material.disableLighting = true;
      const { r, g, b } = (color && typeof color === 'object' ? color : {}) as { r?: unknown; g?: unknown; b?: unknown };
      material.emissiveColor.set(part(r), part(g), part(b));
      material.backFaceCulling = false;
      mesh.material = material;

      const grid: Grid = { mesh, points, places, spare: new Float32Array(points * 3), colors, shades, box, columns, rows, color: [part(r), part(g), part(b)], said: false };
      grids.set(id, grid);
      worldPoints += points;
      mesh.onDisposeObservable.add(() => {
        grid.drawn?.dispose();
        grid.detail?.texture.dispose();
        if (grid.map) worldMapPixels -= grid.map.width * grid.map.height;
        material.dispose();
        worldPoints -= points;
        if (grids.get(id) === grid) grids.delete(id);
      });
      return id;
    },
    setPositions(id, positions) {
      const grid = gridOf(id);
      if (!grid) return false;
      const next = grid.spare;
      if (!read(positions, next)) return refuse(grid, id, `positions must be a Float32Array of ${grid.points * 3} numbers`);
      if (!measure(next, grid.box)) return refuse(grid, id, 'a position is not a finite number');
      grid.spare = grid.places;
      grid.places = next;
      grid.mesh.updateVerticesData(POSITIONS, next, false);
      // The box moves with the places, so a grid that has moved is still found in view.
      bound(grid.mesh, grid.box);
      return true;
    },
    setShade(id, shade) {
      const grid = gridOf(id);
      if (!grid) return false;
      if (!read(shade, grid.shades)) return refuse(grid, id, `shade must be a Float32Array of ${grid.points} numbers`);
      shadeInto(grid.shades, grid.colors);
      grid.mesh.updateVerticesData(COLORS, grid.colors);
      return true;
    },
    setValues(id, values) {
      const grid = gridOf(id);
      if (!grid) return false;
      const next = new Float32Array(grid.points);
      if (!read(values, next)) return refuse(grid, id, `values must be a Float32Array of ${grid.points} numbers`);
      let sum = 0;
      for (let i = 0; i < next.length; i++) sum += next[i]! * 0;
      if (sum !== 0) return refuse(grid, id, 'a value is not a finite number');
      if (grid.values) {
        grid.values.set(next);
        grid.mesh.updateVerticesData(VALUES, grid.values);
      } else {
        grid.values = next;
        grid.mesh.setVerticesData(VALUES, next, true, 1);
      }
      return true;
    },
    setRamp(id, ramp) {
      const grid = gridOf(id);
      if (!grid) return false;
      if (ramp === null) {
        if (grid.ramp) grid.ramp.opacity = 0;
        return true;
      }
      if (!ramp || typeof ramp !== 'object' || Array.isArray(ramp)) return refuse(grid, id, 'a ramp is { low, high, colors, center, radius }');
      const { low, high, colors: stops, center, radius, opacity, outside, shaded, edge } = ramp as Record<string, unknown>;
      const c = (center && typeof center === 'object' ? center : {}) as Record<string, unknown>;
      if (!finite(low) || !finite(high) || !(high > low)) return refuse(grid, id, 'a ramp’s low and high are finite numbers, high the greater');
      if (!finite(c.x) || !finite(c.y) || !finite(c.z) || !finite(radius) || radius < 0) return refuse(grid, id, 'a ramp’s center is a Vector3 and its radius 0 or more');
      if (opacity !== undefined && opacity !== null && !finite(opacity)) return refuse(grid, id, 'a ramp’s opacity is a number from 0 to 1');
      const given = (v: unknown): boolean => v !== undefined && v !== null;
      if (given(outside) && outside !== 'clamp' && outside !== 'none') return refuse(grid, id, 'a ramp’s outside is "clamp" or "none"');
      if (given(shaded) && typeof shaded !== 'boolean') return refuse(grid, id, 'a ramp’s shaded is true or false');
      if (given(edge) && (!finite(edge) || edge < 0)) return refuse(grid, id, 'a ramp’s edge is a width, 0 or more');
      if (!Array.isArray(stops) || stops.length < 2 || stops.length > GRID_LIMITS.rampStops) return refuse(grid, id, `a ramp has from 2 to ${GRID_LIMITS.rampStops} colors`);
      const flat: number[] = [];
      for (const stop of stops) {
        const { r, g, b } = (stop && typeof stop === 'object' ? stop : {}) as Record<string, unknown>;
        if (!finite(r) || !finite(g) || !finite(b)) return refuse(grid, id, 'each of a ramp’s colors is a Color');
        flat.push(unit(r), unit(g), unit(b));
      }
      const next: RampState = {
        base: grid.color,
        center: [c.x, c.y, c.z],
        radius,
        low,
        high,
        opacity: finite(opacity) ? unit(opacity) : 1,
        stops: flat,
        edge: finite(edge) ? edge : 0,
        outside: outside === 'none' ? 'none' : 'clamp',
        shaded: shaded !== false,
      };
      // The same object each time: the shader's part reads it as the grid is drawn.
      const state = (grid.ramp ??= next);
      Object.assign(state, next);
      if (!grid.ramped) {
        grid.ramped = true;
        // The shader is never without the numbers it colours by: a grid given none has them all 0.
        if (!grid.values) {
          grid.values = new Float32Array(grid.points);
          grid.mesh.setVerticesData(VALUES, grid.values, true, 1);
        }
        withLook((m) => {
          if (!grid.mesh.isDisposed()) m.attachRamp(grid.mesh.material, state);
        });
      }
      return true;
    },
    rampOf: (id) => gridOf(id)?.ramp ?? null,
    setShadeMap(id, spec, pixels) {
      const grid = gridOf(id);
      if (!grid) return false;
      const held = grid.map ? grid.map.width * grid.map.height : 0;
      if (spec === null) {
        if (grid.map) {
          worldMapPixels -= held;
          grid.map = undefined;
          withLook(() => place(grid));
        }
        return true;
      }
      const { width, height } = (spec && typeof spec === 'object' ? spec : {}) as Record<string, unknown>;
      const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= GRID_LIMITS.mapSide;
      if (!whole(width) || !whole(height)) return refuse(grid, id, `a shade map’s width and height are each a whole number from 1 to ${GRID_LIMITS.mapSide}`);
      const count = width * height;
      if (!(pixels instanceof Uint8Array) || (pixels.byteLength !== count && pixels.byteLength !== count * 4)) {
        return refuse(grid, id, `a shade map’s pixels are a Uint8Array of ${count} numbers, or ${count * 4}`);
      }
      if (worldMapPixels - held + count > GRID_LIMITS.worldMapPixels) {
        return refuse(grid, id, `its ${count} pixels would take this world’s shade maps past ${GRID_LIMITS.worldMapPixels} pixels in all`);
      }
      const rgba = grid.map && held === count ? grid.map.rgba : new Uint8Array(count * 4);
      if (pixels.byteLength === count) {
        // One number a pixel is a grey: the same in red, green and blue.
        for (let i = 0, o = 0; i < count; i++, o += 4) {
          const v = pixels[i]!;
          rgba[o] = v;
          rgba[o + 1] = v;
          rgba[o + 2] = v;
          rgba[o + 3] = 255;
        }
      } else rgba.set(pixels);
      worldMapPixels += count - held;
      grid.map = { width, height, rgba };
      if (!grid.mesh.isVerticesDataPresent('uv')) {
        // Each point's place in the picture: 0 to 1 across the columns and down the rows. Made once.
        const uv = new Float32Array(grid.points * 2);
        for (let r = 0, o = 0; r < grid.rows; r++) {
          for (let col = 0; col < grid.columns; col++) {
            uv[o++] = col / (grid.columns - 1);
            uv[o++] = r / (grid.rows - 1);
          }
        }
        grid.mesh.setVerticesData('uv', uv, false, 2);
      }
      withLook(() => place(grid));
      return true;
    },
    shadeMapOf: (id) => gridOf(id)?.map ?? null,
    setDetail(id, detail) {
      const grid = gridOf(id);
      if (!grid) return false;
      if (detail === null) {
        grid.detail?.texture.dispose();
        grid.detail = undefined;
        grid.redetail?.();
        return true;
      }
      if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return refuse(grid, id, 'a detail is { image, tile }');
      const { image: file, tile, strength, offset } = detail as Record<string, unknown>;
      if (typeof file !== 'string' || file.length === 0 || file.length > GRID_LIMITS.address) return refuse(grid, id, 'a detail’s image is the address of a picture');
      if (!finite(tile) || !(tile > 0)) return refuse(grid, id, 'a detail’s tile is a size, more than 0');
      const given = (v: unknown): boolean => v !== undefined && v !== null;
      if (given(strength) && !finite(strength)) return refuse(grid, id, 'a detail’s strength is a number from 0 to 1');
      const o = (offset && typeof offset === 'object' ? offset : {}) as Record<string, unknown>;
      if (given(offset) && (!finite(o.x) || !finite(o.y) || !finite(o.z))) return refuse(grid, id, 'a detail’s offset is a Vector3');
      // The same picture is kept; another is asked of the scene, and the old one let go only once the new is had.
      let texture = grid.detail?.image === file ? grid.detail.texture : null;
      const fresh = !texture;
      texture ??= image(file);
      if (!texture) return refuse(grid, id, 'this client cannot load a picture for it');
      if (fresh) grid.detail?.texture.dispose();
      grid.detail = { image: file, tile, strength: finite(strength) ? unit(strength) : 1, offset: given(offset) ? [o.x as number, o.y as number, o.z as number] : [0, 0, 0], texture };
      if (fresh) {
        // The shader takes the picture up when it has arrived, and is told when that is.
        texture.onLoadObservable.addOnce(() => grid.redetail?.());
        grid.redetail?.();
      }
      if (!grid.detailed) {
        grid.detailed = true;
        withLook((m) => {
          if (!grid.mesh.isDisposed()) grid.redetail = m.attachDetail(grid.mesh.material, () => grid.detail ?? null);
        });
      }
      return true;
    },
    detailOf: (id) => gridOf(id)?.detail ?? null,
    bytesOf(id, which) {
      const grid = gridOf(id);
      if (!grid) return null;
      return which === 'positions' ? grid.places.byteLength : grid.points * 4;
    },
    settled: () => (loading ?? Promise.resolve()).then(() => undefined),
  };
}
