// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The share of the sun's direct light an entity is given (script interface
 * §2.2, `SetSunlight`), drawn. Code-split: loaded the first time a script
 * gives an entity less than all of it.
 *
 * The sun is the world's first directional light: the one a world's planets
 * turn to their sun, and the one a world without planets is lit by. The
 * shell's default key is the sun only where the world has no directional
 * light of its own (the `client-hints` profile's "the shell's default light
 * where the world declares none"). An
 * entity given less than all of its light has its meshes taken off the sun
 * and, unless its share is 0, lit by a copy of the sun at that share, which
 * reaches those meshes only. The copy follows the sun every frame, so
 * whatever turns, dims or colours the sun does the same to it. Nothing else
 * that lights the entity is touched.
 *
 * This works out no share. It never asks what stands between an entity and
 * the sun: the world says, and this dims to match.
 *
 * A copy casts no shadows, so an entity in part of the sun's light takes
 * none of the sun's shadows; it still casts its own on the rest of the world.
 *
 * It imports no engine code of its own: a copy is made with the sun's own
 * constructor, so loading this moves no shared module into first paint. The
 * caller says which light is the shell's own default key.
 */
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Light } from '@babylonjs/core/Lights/light';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

/** Frames between looks for meshes that arrived under a dimmed entity, as a model's do. */
const LOOK_EVERY = 30;

export interface SunlightShares {
  dispose(): void;
}

interface Copy {
  light: DirectionalLight;
  meshes: AbstractMesh[];
}

const sameMeshes = (a: readonly AbstractMesh[], b: readonly AbstractMesh[]): boolean => a.length === b.length && a.every((m, i) => m === b[i]);

/**
 * `shares` gives each entity that has been given a share, by its node, each
 * time it is asked: the entity and the entities under it have that share,
 * except one given a share of its own. `isShellKey` answers whether a light is
 * the shell's default key, the sun only where the world has no directional
 * light of its own.
 */
export function createSunlightShares(
  scene: Scene,
  shares: () => Iterable<readonly [TransformNode, number]>,
  isShellKey: (light: Light) => boolean = () => false,
): SunlightShares {
  /** The copies of the sun, by the node of the entity whose share each draws. */
  const copies = new Map<TransformNode, Copy>();
  const own = new Set<Light>();
  /** The sun the meshes below were taken off, and those meshes. */
  let sun: DirectionalLight | null = null;
  let taken: AbstractMesh[] = [];
  let given = new Map<TransformNode, number>();
  let frame = 0;

  const findSun = (): DirectionalLight | null => {
    const directional = scene.lights.filter((l) => l.getClassName() === 'DirectionalLight' && !own.has(l)) as DirectionalLight[];
    return directional.find((l) => !isShellKey(l)) ?? directional[0] ?? null;
  };

  /** Gives a sun back the meshes this took off it, leaving any the world itself keeps off it. */
  const giveBack = (to: DirectionalLight | null): void => {
    if (to && !to.isDisposed() && taken.length) to.excludedMeshes = to.excludedMeshes.filter((m) => !taken.includes(m));
    taken = [];
  };

  const drop = (node: TransformNode): void => {
    const copy = copies.get(node);
    if (!copy) return;
    own.delete(copy.light);
    copy.light.dispose();
    copies.delete(node);
  };

  /** Which meshes have which entity's share, and the lights set to match. */
  const place = (): void => {
    const groups = new Map<TransformNode, AbstractMesh[]>();
    if (sun) {
      const seen = new Set<AbstractMesh>();
      for (const [node, share] of given) {
        if (share >= 1) continue;
        const under = node.getChildMeshes(false);
        if ('subMeshes' in node) under.unshift(node as unknown as AbstractMesh);
        for (const mesh of under) {
          if (seen.has(mesh)) continue;
          seen.add(mesh);
          // The nearest entity above the mesh that was given a share has the say.
          let owner: TransformNode | null = mesh;
          while (owner && !given.has(owner)) owner = owner.parent as TransformNode | null;
          if (!owner || given.get(owner)! >= 1) continue;
          const group = groups.get(owner);
          if (group) group.push(mesh);
          else groups.set(owner, [mesh]);
        }
      }
    }
    const dimmed = [...groups.values()].flat();
    if (sun && !sameMeshes(dimmed, taken)) {
      const kept = sun.excludedMeshes.filter((m) => !taken.includes(m));
      sun.excludedMeshes = [...kept, ...dimmed];
      taken = dimmed;
    }
    for (const node of [...copies.keys()]) if (!groups.has(node) || given.get(node) === 0) drop(node);
    for (const [node, meshes] of groups) {
      // In none of the sun's light: off the sun, and no copy.
      if (given.get(node) === 0) continue;
      let copy = copies.get(node);
      if (!copy) {
        const light = new (sun!.constructor as typeof DirectionalLight)(`sunlight:${node.name}`, sun!.direction.clone(), scene);
        own.add(light);
        copy = { light, meshes: [] };
        copies.set(node, copy);
      }
      if (!sameMeshes(copy.meshes, meshes)) {
        copy.light.includedOnlyMeshes = meshes;
        copy.meshes = meshes;
      }
    }
  };

  const observer = scene.onBeforeRenderObservable.add(() => {
    frame++;
    const now = new Map<TransformNode, number>(shares());
    const found = findSun();
    // A share crossing 0 or 1 changes which lights reach the entity; one moving between them changes only how bright.
    const kind = (s: number | undefined) => (s === undefined || s >= 1 ? 1 : s <= 0 ? 0 : 0.5);
    let changed = found !== sun || now.size !== given.size || frame % LOOK_EVERY === 0;
    if (!changed) for (const [node, share] of now) if (kind(share) !== kind(given.get(node))) changed = true;
    given = now;
    if (found !== sun) {
      giveBack(sun);
      for (const node of [...copies.keys()]) drop(node);
      sun = found;
    }
    if (changed) place();
    if (!sun) return;
    // The way the sun shines in the world: a sun that rides an entity (a script's light does) shines along its
    // direction turned by that entity, as the engine draws it. The copies hang from nothing, so they take that.
    (sun.parent as { computeWorldMatrix?: () => unknown } | null)?.computeWorldMatrix?.();
    const travel = sun.computeTransformedInformation() ? sun.transformedDirection : sun.direction;
    for (const [node, copy] of copies) {
      const light = copy.light;
      light.direction.copyFrom(travel);
      light.intensity = sun.intensity * (given.get(node) ?? 1);
      light.diffuse.copyFrom(sun.diffuse);
      light.specular.copyFrom(sun.specular);
      // Counted among a mesh's lights as the sun was, where a material draws only its first few.
      light.renderPriority = sun.renderPriority;
      if (light.isEnabled() !== sun.isEnabled()) light.setEnabled(sun.isEnabled());
    }
  });

  return {
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const node of [...copies.keys()]) drop(node);
      giveBack(sun);
      sun = null;
    },
  };
}
