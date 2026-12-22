// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The view the visitor has of a place made from their file, as a picture
 * small enough to send with it: a JPEG at a card's shape, taken the way a
 * world's owner takes its picture (the scene alone, rendered into a target
 * of that size, on either engine). Fetched only when the page around the
 * frame asks for one.
 */
import type { Scene } from '@babylonjs/core/scene';
import { shootView } from '../scene/placements/worldPicture';

/** The most a service takes for a world's picture. */
const MAX_BYTES = 2 * 1024 * 1024;
/** How much of the view a JPEG keeps: a card's worth, at a few hundred kilobytes. */
const QUALITY = 0.85;

/** The view as JPEG bytes; null with no camera to take it from, or when it comes out bigger than a service takes. */
export async function viewPicture(scene: Scene): Promise<Uint8Array | null> {
  const shot = await shootView(scene, 'image/jpeg', QUALITY);
  if (shot === null || shot.size === 0 || shot.size > MAX_BYTES) return null;
  return new Uint8Array(await shot.arrayBuffer());
}
