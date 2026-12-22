// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a shader is handed as its material is bound, read where the numbers
 * leave for the graphics card: below a material's stored inputs, a plugin's
 * uniform buffer and anything the scene does to a matrix on the way.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Observable } from '@babylonjs/core/Misc/observable';
import type { Scene } from '@babylonjs/core/scene';

interface Watched {
  name: string;
  onBindObservable: Observable<AbstractMesh>;
}

/** One bind of a watched material: every input set since the frame began, the latest value of each. */
export interface Handed {
  material: string;
  mesh: string;
  camera: string;
  values: Record<string, number[]>;
}

type Setter = (this: object, name: string, ...rest: unknown[]) => unknown;

const numbersOf = (rest: unknown[]): number[] => {
  const first = rest[0];
  if (typeof first === 'number') return rest.filter((v): v is number => typeof v === 'number');
  if (first instanceof Float32Array || Array.isArray(first)) return Array.from(first as ArrayLike<number>);
  const o = first as { m?: ArrayLike<number>; x?: number; y?: number; z?: number; w?: number; r?: number; g?: number; b?: number };
  if (o?.m) return Array.from(o.m);
  if (o?.x !== undefined) return [o.x, o.y, o.z, o.w].filter((v): v is number => typeof v === 'number');
  return [];
};

const SETTERS = ['setFloat', 'setFloat2', 'setFloat3', 'setFloat4', 'setVector2', 'setVector3', 'setVector4', 'setMatrix', 'setMatrices', 'setArray3', 'setArray4'] as const;

/** The object the scene's compiled shaders send their inputs through, once any of them is compiled. */
function uploads(scene: Scene): Record<string, Setter> | null {
  for (const mesh of scene.meshes) {
    const own = (mesh.material as unknown as { getEffect?: () => { _pipelineContext?: object } | null } | null)?.getEffect?.();
    const effect = (mesh.subMeshes?.[0]?.effect as unknown as { _pipelineContext?: object } | undefined) ?? own;
    if (effect?._pipelineContext) return Object.getPrototypeOf(effect._pipelineContext) as Record<string, Setter>;
  }
  return null;
}

/** Draws the scene until its shaders exist: they are made over a few turns of the event loop. */
export async function shadersReady(scene: Scene, frames = 12): Promise<void> {
  for (let i = 0; i < frames; i++) {
    scene.render();
    await new Promise((r) => setTimeout(r, 1));
  }
  if (!uploads(scene)) throw new Error('no shader was compiled');
}

/** Every bind of the watched materials while `frames` runs, with what the shader had been handed by then. */
export function handedDuring(scene: Scene, materials: readonly Watched[], frames: () => void): Handed[] {
  const proto = uploads(scene);
  if (!proto) throw new Error('no shader was compiled');
  const originals = new Map<string, Setter>();
  const last: Record<string, number[]> = {};
  for (const name of SETTERS) {
    const original = proto[name];
    if (typeof original !== 'function') continue;
    originals.set(name, original);
    proto[name] = function (this: object, uniform: string, ...rest: unknown[]) {
      last[uniform] = numbersOf(rest);
      return original.call(this, uniform, ...rest);
    };
  }
  const out: Handed[] = [];
  const observers = materials.map((m) =>
    m.onBindObservable.add((mesh) => {
      out.push({ material: m.name, mesh: mesh.name, camera: scene.activeCamera?.name ?? '', values: Object.fromEntries(Object.entries(last).map(([k, v]) => [k, [...v]])) });
    }),
  );
  try {
    frames();
  } finally {
    materials.forEach((m, i) => m.onBindObservable.remove(observers[i]!));
    for (const [name, original] of originals) proto[name] = original;
  }
  return out;
}
