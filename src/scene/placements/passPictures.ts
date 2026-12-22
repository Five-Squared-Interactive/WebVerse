// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A restricted world's pictures, under the WebVerse app. An image element is asked for without the world pass, so
 * the world's host refuses it. A picture in the world's own folder is fetched with the pass instead, once, and shown
 * from what was fetched (an object URL, kept for the frame's life); a picture anywhere else is shown as it always was.
 */
import { inFolder } from '../../net/worldPass';

/** The address to show each picture from, or null when it cannot be shown. */
export function picturesWithPass(
  fetchImpl: typeof fetch,
  folder: string,
  objectUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
): (src: string) => Promise<string | null> {
  const made = new Map<string, Promise<string | null>>();
  return (src) => {
    if (!inFolder(src, folder)) return Promise.resolve(src);
    let got = made.get(src);
    if (!got) {
      got = fetchImpl(src, { credentials: 'omit' })
        .then(async (res) => (res.ok ? objectUrl(await res.blob()) : null))
        .catch(() => null);
      made.set(src, got);
    }
    return got;
  };
}
