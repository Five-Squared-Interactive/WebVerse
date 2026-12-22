// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The parts of the shell's default look (defaultLook.ts) that wait until the world is entered: the session starts
 * them once a world with the default look is walkable, so none of it weighs on the way in. Main-bundle: as a chunk
 * of its own it costs first paint more than it saves (measured: 2.2 KB more), since the bundler then splits the
 * light and picking modules it shares with the first paint into files of their own.
 *
 * - The default sun's shadow. The default sun casts shadows, so what stands in a world stands on its ground, unless
 *   the visitor's arrival point is under cover (cover.ts), where a roof would leave the inside in the dark. Judged
 *   at entry, and again whenever the world's walkable content changes in the few seconds after (a roof in a model
 *   that loads behind the world); after that the judgement stands.
 * - Ambient occlusion, switched on where the visitor's tier draws it; its passes arrive in a chunk of their own.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Scene } from '@babylonjs/core/scene';
import type { ShadowRig } from '../shadows';
import { createAmbientOcclusionSwitch, type AmbientOcclusionModule, type AmbientOcclusionSwitch } from '../view/ambientOcclusion';
import { underCover } from './cover';
import { DEFAULT_KEY_NAME } from './defaultLighting';
import { DEFAULT_SUN_SHADOW_TAG, hasDefaultLook } from './defaultLook';

/** For how long after entry the arrival point's cover is judged again as content arrives, in milliseconds. */
export const COVER_RECHECK_MS = 5000;

export interface DefaultLookAfterEntry {
  readonly ambientOcclusion: AmbientOcclusionSwitch;
}

export function startDefaultLook(o: {
  scene: Scene;
  camera: Camera;
  engineKind?: string;
  /** The world's walkable meshes: what can be stood on, and so what can be a roof. */
  walkable: () => readonly AbstractMesh[];
  shadows: ShadowRig;
  /** The visitor's eye at the arrival point. */
  eye: { x: number; y: number; z: number };
  /** The shadow report changed. */
  shadowsChanged: () => void;
  /** Whether the visitor's tier draws ambient occlusion now. */
  occlusion: boolean;
  occlusionLoader?: () => Promise<AmbientOcclusionModule>;
  warn: (detail: string) => void;
}): DefaultLookAfterEntry {
  const { scene, shadows } = o;
  let casting = false;
  const judge = (): void => {
    const sun = hasDefaultLook(scene) ? scene.getLightByName(DEFAULT_KEY_NAME) : null;
    if (!sun) return;
    const covered = underCover(o.eye, o.walkable());
    if (covered === !casting) return;
    casting = !covered;
    if (covered) {
      shadows.detach(sun);
      o.shadowsChanged();
    } else {
      // Not waited for: the shadow's code arrives behind the world, and the report follows when it has.
      void shadows.attach(sun, DEFAULT_SUN_SHADOW_TAG, { quiet: true }).then(o.shadowsChanged);
    }
  };
  judge();
  const until = performance.now() + COVER_RECHECK_MS;
  let seen = o.walkable().length;
  const watch = scene.onBeforeRenderObservable.add(() => {
    if (performance.now() > until || !hasDefaultLook(scene)) {
      scene.onBeforeRenderObservable.remove(watch);
      return;
    }
    const now = o.walkable().length;
    if (now === seen) return;
    seen = now;
    judge();
  });

  const ambientOcclusion = createAmbientOcclusionSwitch({
    scene,
    camera: o.camera,
    ...(o.engineKind ? { engineKind: o.engineKind } : {}),
    ...(o.occlusionLoader ? { load: o.occlusionLoader } : {}),
    warn: o.warn,
  });
  ambientOcclusion.set(o.occlusion && hasDefaultLook(scene));
  return { ambientOcclusion };
}
