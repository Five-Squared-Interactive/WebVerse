// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * WebVerse refuses to run inside another page.
 *
 * It is StraightFour's host and keeps what every world keeps; a page that
 * put WebVerse in a frame of its own could lay its own controls over
 * WebVerse's bar and take the visitor's clicks. A policy set in markup cannot
 * say `frame-ancestors`, so WebVerse looks for itself when it starts: in a
 * frame, or where it cannot tell, it says so in plain words and builds
 * nothing.
 */
import { STRINGS } from './outerStrings';

/** Whether `win` is inside another page: its top window is not itself, or it may not ask. */
export function framedByAnother(win: { readonly top: unknown; readonly self: unknown }): boolean {
  try {
    return win.top !== win.self;
  } catch {
    return true;
  }
}

/** Replace the page with one line saying WebVerse does not run inside another page. */
export function refuseFramed(doc: Document): void {
  const line = doc.createElement('p');
  line.textContent = STRINGS.framedByAnother;
  doc.body.replaceChildren(line);
}
