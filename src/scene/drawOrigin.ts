// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The point a world's scene is being drawn about: the eye of whichever
 * camera is drawing (engineChoice.ts `WORLD_SCENE_OPTIONS`).
 *
 * The engine takes that point from the matrices it names itself (`world`,
 * `view` and their products), so a shader's world positions arrive counted
 * from the eye, small and exact, however far the eye is from the world's
 * origin. A shader of ours that is handed a place under a name of its own
 * (an eye, a planet's centre, a matrix out of the scene's axes) must be
 * handed it counted from the same point, or it compares a position counted
 * from the eye with one counted from the origin. Everything here does that
 * subtraction in doubles, before the number is cut to single precision.
 *
 * The point changes from camera to camera within a frame, so it is read as a
 * material is bound, never once a frame. In a scene not drawn about the eye
 * it is the origin, and nothing here changes anything.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Matrix } from '@babylonjs/core/Maths/math.vector';
import type { Observable } from '@babylonjs/core/Misc/observable';
import type { Scene } from '@babylonjs/core/scene';

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The point the scene is being drawn about, now. Read it while binding or drawing. */
export function drawOrigin(scene: Scene): Point {
  return scene.floatingOriginOffset;
}

/**
 * Into `out`: `m`, which takes a place in the scene to somewhere else (a
 * volume's own axes, a clip space), made to take a place counted from
 * `origin` there instead. Babylon's matrices take a row vector on the left,
 * so this is the shift by `origin` first, then `m`. `out` may be `m`.
 */
export function fromDrawnToRef(m: Matrix, origin: Point, out: Matrix): Matrix {
  const a = m.m;
  const x = origin.x * a[0]! + origin.y * a[4]! + origin.z * a[8]! + a[12]!;
  const y = origin.x * a[1]! + origin.y * a[5]! + origin.z * a[9]! + a[13]!;
  const z = origin.x * a[2]! + origin.y * a[6]! + origin.z * a[10]! + a[14]!;
  const w = origin.x * a[3]! + origin.y * a[7]! + origin.z * a[11]! + a[15]!;
  if (out !== m) out.copyFrom(m);
  out.setRowFromFloats(3, x, y, z, w);
  return out;
}

/** The part of a compiled shader that takes its inputs. */
export interface ShaderInputs {
  setFloat3(name: string, x: number, y: number, z: number): unknown;
  setFloat4(name: string, x: number, y: number, z: number, w: number): unknown;
  setMatrix(name: string, m: Matrix): unknown;
  setMatrices(name: string, m: Float32Array): unknown;
}

/** A material that says when it is bound, and with which compiled shader. */
interface Bound {
  onBindObservable: Observable<AbstractMesh>;
  getEffect(): ShaderInputs | null;
}

/**
 * Calls `write` each time `material` is bound to draw `mesh`, after the
 * material's own stored inputs are set, with the point the scene is drawn
 * about at that moment: the place to hand a shader its positions.
 */
export function atEachBind(material: Bound, scene: Scene, write: (inputs: ShaderInputs, origin: Point, mesh: AbstractMesh) => void): void {
  material.onBindObservable.add((mesh) => {
    const inputs = material.getEffect();
    if (inputs) write(inputs, drawOrigin(scene), mesh);
  });
}
