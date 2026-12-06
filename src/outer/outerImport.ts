// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where a world made from the visitor's own file is shown.
 *
 * Such a world has no address of its own until it is saved or published.
 * It is shown at the frame address like any world, by another page of the
 * client there: `import.html` (importFrame.ts), which opens only what it is
 * handed. The world's files are kept in the frame address's own store, so
 * its source is the frame address itself, and what it saves is kept apart
 * from every other source's as any world's is.
 *
 * No DOM.
 */
import { WRAPPED_WORD, frameOriginOf, type FramesDomain, type PageAddress } from './outerCore';

/** The client's page for a world made from a file, inside the frame host's folder. */
export const IMPORT_PAGE = 'import.html';

export interface ImportPlace {
  /** The only origin a world as files is posted to, and the only one messages about it are heard from. */
  frameOrigin: string;
  frameUrl: string;
}

/**
 * Whether this page may open a window at `url`: only at a whole web address
 * on another origin than its own. A window on its own origin would share
 * everything it keeps, and could be made a different page of that origin by
 * whatever is served there.
 */
export function mayOpenWindow(url: string, pageOrigin: string): boolean {
  try {
    const to = new URL(url);
    return (to.protocol === 'https:' || to.protocol === 'http:') && to.origin !== pageOrigin;
  } catch {
    return false;
  }
}

export function importPlace(page: PageAddress, frames: FramesDomain): ImportPlace {
  const frameOrigin = frameOriginOf(page, frames);
  // Wrapped by the bar as a world's frame is (outerCore.ts).
  return { frameOrigin, frameUrl: `${frameOrigin}${frames.path}${IMPORT_PAGE}${WRAPPED_WORD}` };
}
