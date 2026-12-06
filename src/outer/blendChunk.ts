// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether this build offers Blender files at all (code-split: fetched when
 * a `.blend` is chosen).
 *
 * Blender never runs on this page or on its origin. It runs in a window on
 * the host kept for a visitor's files (blendHandback.ts), and this page only
 * opens that window. A build ships Blender's files only when asked, and
 * ships them to every host it serves alike, so their being beside this page
 * is how it knows whether to open the window or to say plainly that Blender
 * files are not set up here.
 */

/** The list of Blender's files, where a build put them. */
const RUNTIME_MANIFEST = 'blender-runtime/manifest.json';

/** Is Blender served beside this page? */
export async function blenderHere(win: Window): Promise<boolean> {
  try {
    return (await win.fetch(new URL(RUNTIME_MANIFEST, win.location.href).href, { cache: 'no-store' })).ok;
  } catch {
    return false;
  }
}
