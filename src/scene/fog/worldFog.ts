// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Starts the world's fog with its height and patches (fogHeightChunk.ts), for
 * a world whose `fog:fog` has a `height` or `patchiness`. Even fog, which is
 * what such a fog is drawn as until the chunk arrives, and what stays if it
 * fails, is the scene's own (environment/liteFog.ts applyWorldFog); a fog
 * with neither needs nothing more.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { VemlFog } from '../../veml/documentModel';
import type { FogHeightChunkModule, HeightFogHandle } from './fogHeightChunk';
import { log } from '../../logging/runtimeLog';

export type FogHeightChunkLoader = () => Promise<FogHeightChunkModule>;

/** Whether this fog needs more than even fog to be drawn as written. */
export const needsHeightFog = (fog: VemlFog): boolean => fog.amount > 0 && (fog.height !== null || fog.patchiness > 0);

export function startWorldFog(
  scene: Scene,
  camera: Camera,
  fog: VemlFog | undefined,
  loader: FogHeightChunkLoader = () => import('./fogHeightChunk'),
): { dispose(): void } {
  let handle: HeightFogHandle | null = null;
  let disposed = false;
  if (fog && needsHeightFog(fog)) {
    loader().then(
      (m) => {
        if (!disposed) handle = m.startHeightFog(scene, camera, fog);
      },
      (e: unknown) => log.warn('[webverse] the fog keeps no height or patches: its code did not load, so it is even', e),
    );
  }
  return {
    dispose() {
      disposed = true;
      handle?.dispose();
      handle = null;
    },
  };
}
