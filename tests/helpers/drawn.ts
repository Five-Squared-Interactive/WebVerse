// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where a point is drawn, as a graphics card would work it out, for tests of
 * precision far from the world's origin.
 *
 * A probe material takes `world` and `viewProjection` from the engine as any
 * of the world's materials does. What reaches the graphics card is copied in
 * single precision, as an upload is, and a corner is taken through both in
 * single-precision arithmetic with every product and sum rounded. Dividing
 * the perspective back out gives the corner in the eye's space. The true
 * place is worked out apart from the engine, in doubles.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '../../src/engine/shaderImports';

export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

const f = Math.fround;

/** A row vector times a single-precision matrix, rounded at every step. */
export function mul32(m: ArrayLike<number>, p: V3): V3 {
  const x = f(p[0]);
  const y = f(p[1]);
  const z = f(p[2]);
  return [
    f(f(f(f(x * m[0]!) + f(y * m[4]!)) + f(z * m[8]!)) + m[12]!),
    f(f(f(f(x * m[1]!) + f(y * m[5]!)) + f(z * m[9]!)) + m[13]!),
    f(f(f(f(x * m[2]!) + f(y * m[6]!)) + f(z * m[10]!)) + m[14]!),
  ];
}

/** `v` turned by the unit quaternion `q`, in doubles. */
export function turn(q: Q4, v: V3): V3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const unit = (a: V3): V3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** One draw of a probed mesh: what reached the graphics card, in single precision, and the camera drawing. */
export interface Draw {
  mesh: string;
  camera: string;
  world: Float32Array;
  viewProjection: Float32Array;
  /** The camera's own view and projection, in doubles: the true place is turned by the one, and the other is divided out. */
  view: number[];
  projection: number[];
}

/** A material that takes `world` and `viewProjection` from the engine, as any material of the world's does. */
export function probeMaterial(scene: Scene): StandardMaterial {
  const m = new StandardMaterial('probe', scene);
  m.disableLighting = true;
  return m;
}

interface Uploads {
  setMatrix(name: string, m: { m: ArrayLike<number> }): unknown;
}

/** Draws the scene until the probe's shader exists: it is made over a few turns of the event loop. */
export async function probeReady(scene: Scene, probe: StandardMaterial): Promise<void> {
  for (let i = 0; i < 200; i++) {
    scene.render();
    const worn = scene.meshes.find((m) => m.material === probe);
    if ((worn?.subMeshes?.[0]?.effect as unknown as { _pipelineContext?: object } | undefined)?._pipelineContext && worn?.subMeshes[0]!.effect!.isReady()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error('the probe never drew');
}

/**
 * Every draw of a mesh wearing `probe` while `frames` runs. It listens where
 * matrices leave for the graphics card, below anything the scene does to
 * them on the way. The probe must have drawn once before, so that its shader
 * exists.
 */
export function drawsDuring(scene: Scene, probe: StandardMaterial, frames: () => void): Draw[] {
  const worn = scene.meshes.find((m) => m.material === probe && m.subMeshes?.[0]?.effect);
  const effect = worn?.subMeshes[0]!.effect as unknown as { _pipelineContext?: object } | undefined;
  if (!effect?._pipelineContext) throw new Error('the probe has not drawn yet');
  const proto = Object.getPrototypeOf(effect._pipelineContext) as Uploads;
  const original = proto.setMatrix;
  const last: Record<string, Float32Array> = {};
  proto.setMatrix = function (this: Uploads, name, m) {
    last[name] = Float32Array.from(m.m);
    return original.call(this, name, m);
  };
  const draws: Draw[] = [];
  const observer = probe.onBindObservable.add((mesh: AbstractMesh) => {
    draws.push({
      mesh: mesh.name,
      camera: scene.activeCamera?.name ?? '',
      world: last['world']!,
      viewProjection: last['viewProjection']!,
      view: [...scene.getViewMatrix().m],
      projection: [...scene.getProjectionMatrix().m],
    });
  });
  try {
    frames();
  } finally {
    probe.onBindObservable.remove(observer);
    proto.setMatrix = original;
  }
  return draws;
}

/** Where `corner` (in the mesh's own axes) is drawn, in the eye's space: through both matrices, the perspective divided out. */
export function drawnAt(d: Draw, corner: V3): V3 {
  const w = mul32(d.world, corner);
  const m = d.viewProjection;
  const clip = mul32(m, w);
  const x = f(w[0]);
  const y = f(w[1]);
  const z = f(w[2]);
  const depth = f(f(f(f(x * m[3]!) + f(y * m[7]!)) + f(z * m[11]!)) + m[15]!);
  return [clip[0] / d.projection[0]!, clip[1] / d.projection[5]!, depth];
}

/** Where a true world point lies in the eye's space, for an eye truly at `eye`, turned as the draw's view is. */
export function trulyAt(d: Draw, point: V3, eye: V3): V3 {
  const r = sub(point, eye);
  const m = d.view;
  return [r[0] * m[0]! + r[1] * m[4]! + r[2] * m[8]!, r[0] * m[1]! + r[1] * m[5]! + r[2] * m[9]!, r[0] * m[2]! + r[1] * m[6]! + r[2] * m[10]!];
}

/** The eight corners of a box of the given size about its centre. */
export function corners(w: number, h: number, d: number): V3[] {
  const out: V3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.push([(x * w) / 2, (y * h) / 2, (z * d) / 2]);
  return out;
}

/** The diagonal of the box around a set of points: how far they spread. */
export function spread(points: V3[]): number {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, p[i]!);
      hi[i] = Math.max(hi[i]!, p[i]!);
    }
  }
  return dist(lo, hi);
}
