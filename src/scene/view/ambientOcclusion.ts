// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Ambient occlusion for a world, switched on and off as the visitor's quality tier says (settings/quality.ts:
 * high and ultra draw it, medium and low never do).
 *
 * The soft darkening where surfaces meet and in corners is what makes a placed thing sit in a room rather than
 * float in it. It is a pass over the view at half its size, so it is never on the way in: the session switches it
 * on once the world is entered, and its code arrives in a chunk of its own (ambientOcclusionChunk.ts) the first
 * time a world wants it. A world with planets has its own contact shadows and never asks for it.
 *
 * Main-bundle, zero Babylon imports: only the switch is here.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';

export interface AmbientOcclusionHandle {
  dispose(): void;
}

/** The chunk as the switch asks for it. */
export interface AmbientOcclusionModule {
  createAmbientOcclusion(scene: Scene, camera: Camera, opts?: { engineKind?: string }): AmbientOcclusionHandle;
}

export interface AmbientOcclusionSwitch {
  /** On or off; a chunk that arrives after the switch went off draws nothing. */
  set(on: boolean): void;
  /** Whether the pass is drawn now. */
  isOn(): boolean;
  dispose(): void;
}

export function createAmbientOcclusionSwitch(o: {
  scene: Scene;
  camera: Camera;
  /** 'webgpu' draws the passes' WGSL, anything else their GLSL. */
  engineKind?: string;
  load?: () => Promise<AmbientOcclusionModule>;
  warn: (detail: string) => void;
}): AmbientOcclusionSwitch {
  const load = o.load ?? (() => import('./ambientOcclusionChunk'));
  let handle: AmbientOcclusionHandle | undefined;
  let wanted = false;
  let loading = false;
  let gone = false;
  const make = (): void => {
    if (handle || loading) return;
    loading = true;
    void load().then(
      (m) => {
        loading = false;
        if (gone || !wanted || handle || o.scene.isDisposed) return;
        try {
          handle = m.createAmbientOcclusion(o.scene, o.camera, o.engineKind ? { engineKind: o.engineKind } : {});
        } catch (err) {
          o.warn(String(err));
        }
      },
      (err: unknown) => {
        loading = false;
        o.warn(String(err));
      },
    );
  };
  return {
    set(on) {
      if (gone) return;
      wanted = on;
      if (on) make();
      else {
        handle?.dispose();
        handle = undefined;
      }
    },
    isOn: () => handle !== undefined,
    dispose() {
      gone = true;
      wanted = false;
      handle?.dispose();
      handle = undefined;
    },
  };
}
