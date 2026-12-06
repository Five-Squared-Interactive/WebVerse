// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Audio entity builder.
 *
 * Builds a declared `audio` entity into a spatial Babylon Sound at the entity
 * position, honoring audio-file / auto-play / loop / volume, disposing with
 * the entity. Autoplay is GESTURE-GATED: the WebAudio autoplay policy blocks
 * sound until a user gesture, so it cannot start at load. See audioGesture.ts.
 *
 * Field mapping:
 * - audio-file → the sound source (resolved URL). loop → loop. volume →
 *   volume. Position (spatial) → the entity transform position.
 * - pitch → setPlaybackRate BEST-EFFORT, and only when non-zero: the VEML
 *   schema default pitch is 0, which as a playback-rate multiplier would
 *   silence the sound — 0 is treated as "unset / normal rate".
 * - priority and stereo-pan have NO analogue for a spatialized WebAudio sound
 *   (parse-only).
 *
 * A `soundFactory` seam (mirroring buildWorld's gltfChunkLoader/fetchImpl)
 * lets unit tests assert wiring + the gesture-gate state machine WITHOUT a real
 * AudioContext (NullEngine/node has none). The real Babylon Sound is exercised
 * by the browser e2e.
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
// NOTE: the real Babylon `Sound` (and the ~24 KB WebAudio engine it drags) is
// NOT imported here. It lives in the CODE-SPLIT `audioChunk.ts` (a registered
// chunk manifest module, dynamic-import only) so a world with no `audio` entity
// never pays for WebAudio at first paint — mirroring gltfChunk.ts. This
// module stays engine-light: it drives the sound through the `SoundFactory`
// seam, which buildWorld resolves to the chunk's `createSound` (or a test fake).
import type { Scene } from '@babylonjs/core/scene';
import type { VemlAudioEntity } from '../veml/documentModel';
import { vemlPositionToBabylon } from './vemlTransform';
import type { AudioGestureGate } from './audioGesture';
import { log } from '../logging/runtimeLog';

/** The subset of Babylon `Sound` the builder drives (fakeable in tests). */
export interface SpatialSound {
  loop: boolean;
  spatialSound: boolean;
  readonly isPlaying: boolean;
  setPosition(position: Vector3): void;
  setVolume(volume: number): void;
  setPlaybackRate(rate: number): void;
  play(): void;
  stop(): void;
  dispose(): void;
}

export interface SoundFactoryOptions {
  loop: boolean;
  volume: number;
  spatialSound: boolean;
  /** A glb emitter's distance settings (KHR_audio_emitter positional). */
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  distanceModel?: 'linear' | 'inverse' | 'exponential';
  /** A glb emitter's directional cone: full angles in radians, linear outer
   * gain, and the world direction it faces. */
  cone?: {
    innerAngle: number;
    outerAngle: number;
    outerGain: number;
    direction: { x: number; y: number; z: number };
  };
}

/**
 * Constructs the spatial sound. Default builds a real Babylon `Sound`; tests
 * inject a fake. NOTE: `autoplay` is NEVER passed to the factory — v4 owns play
 * timing via the gesture gate.
 */
export type SoundFactory = (
  name: string,
  url: string,
  scene: Scene,
  options: SoundFactoryOptions,
) => SpatialSound;

/** Position from the (spatial) transform; origin when absent. */
function audioPosition(entity: VemlAudioEntity): Vector3 {
  const transform = entity.transform;
  if (transform !== undefined && transform.kind === 'scaletransform') {
    return vemlPositionToBabylon(transform.position);
  }
  return new Vector3(0, 0, 0);
}

export interface BuiltAudio {
  /** The created sound (undefined when no audio-file was authored). */
  sound?: SpatialSound;
  /** LIFO teardown: remove the gate callback FIRST, then dispose the sound. */
  disposers: Array<() => void>;
  /** Observability descriptor (window.__webverse.worldState.audio). */
  autoPlay: boolean;
  spatial: boolean;
  position: { x: number; y: number; z: number };
}

/**
 * Build the audio entity's sound + disposers. The caller registers them under
 * the entity (they ride the registry entry's `disposers` — a Sound is not a
 * mesh/material/texture).
 */
export function createAudioEntity(
  entity: VemlAudioEntity,
  scene: Scene,
  gate: AudioGestureGate,
  soundFactory: SoundFactory,
): BuiltAudio {
  const tag = entity.tag ?? 'audio';
  const position = audioPosition(entity);
  const posJson = { x: position.x, y: position.y, z: position.z };
  const url = entity.audioFile?.resolved;
  if (url === undefined) {
    // audio-file is required (XSD minOccurs 1). Missing → warn, register the
    // entity with no sound so disposal/count stay consistent (world loads on).
    log.warn(`[webverse] audio '${tag}' missing required field: audio-file — no sound created`);
    return { disposers: [], autoPlay: entity.autoPlay, spatial: true, position: posJson };
  }

  const sound = soundFactory(`audio:${tag}`, url, scene, {
    loop: entity.loop,
    volume: entity.volume,
    spatialSound: true,
  });
  sound.setPosition(position);
  // pitch: best-effort, non-zero only (schema default 0 = leave at normal rate).
  if (entity.pitch !== 0) sound.setPlaybackRate(entity.pitch);

  // Teardown runs LIFO — the registry POPS `disposers` (entityRegistry.ts:150).
  // So the LAST pushed runs FIRST. To honor the invariant "remove the pending
  // gate callback BEFORE disposing the sound" (a post-unload gesture must never
  // resurrect a disposed sound), the sound disposer is pushed FIRST (popped
  // last) and the gate-callback remover LAST (popped first).
  const disposers: Array<() => void> = [];
  let disposed = false;

  disposers.push(() => {
    disposed = true;
    sound.dispose();
  });

  if (entity.autoPlay) {
    // Deferred to the first user gesture (or immediate if already gestured).
    // Guard the late callback: a gesture AFTER unload must never resurrect a
    // disposed sound / play into a disposed scene.
    const removeGateCallback = gate.onGesture(() => {
      if (disposed || scene.isDisposed) return;
      sound.play();
    });
    // Pushed last → popped FIRST: the gate callback is removed before dispose.
    disposers.push(removeGateCallback);
  }

  return { sound, disposers, autoPlay: entity.autoPlay, spatial: true, position: posJson };
}
