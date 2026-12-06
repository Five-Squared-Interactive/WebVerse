// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Starts the fog profile's volumes for a world that places any: loads the
 * volume chunk (fogVolumeChunk.ts), places each volume under its entity's
 * node, and keeps the nearest drawn, as many as the quality tier allows, each
 * frame. A world with no volume loads nothing. A chunk that fails to load
 * leaves the world in clear air, with one line in the console: no world
 * depends on a volume (profiles/fog.md).
 */
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { VemlFogVolume } from '../../veml/documentModel';
import type { FogVolumeChunkModule, FogVolumeLayer } from './fogVolumeChunk';
import { log } from '../../logging/runtimeLog';

export interface FogVolumePlacement {
  volume: VemlFogVolume;
  /** The entity's node it goes under; null in the world frame. */
  node: TransformNode | null;
}

export type FogVolumeChunkLoader = () => Promise<FogVolumeChunkModule>;

export interface FogVolumesHandle {
  /** The layer, once loaded. */
  layer(): FogVolumeLayer | null;
  dispose(): void;
}

export function startFogVolumes(
  scene: Scene,
  camera: Camera,
  engineKind: string | undefined,
  placements: readonly FogVolumePlacement[],
  cap: () => number,
  loader: FogVolumeChunkLoader = () => import('./fogVolumeChunk'),
): FogVolumesHandle {
  let layer: FogVolumeLayer | null = null;
  let disposed = false;
  let observer: ReturnType<Scene['onBeforeRenderObservable']['add']> = null;
  if (placements.length > 0) {
    loader().then(
      (m) => {
        if (disposed) return;
        layer = m.createFogVolumeLayer(scene, camera, engineKind, cap());
        for (const p of placements) layer.add(p.volume, p.node);
        observer = scene.onBeforeRenderObservable.add(() => {
          layer!.setCap(cap());
          layer!.update();
        });
      },
      (e: unknown) => log.warn('[webverse] fog volumes are not drawn: their code did not load', e),
    );
  }
  return {
    layer: () => layer,
    dispose() {
      disposed = true;
      if (observer) scene.onBeforeRenderObservable.remove(observer);
      layer?.dispose();
      layer = null;
    },
  };
}
