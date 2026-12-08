// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Loading the page again.
 *
 * On its own, a page that wants a fresh start loads itself again. Under a
 * host it must not: the host made this document, and takes a second one in
 * the same frame for a document it did not start, lets it go, and tells the
 * visitor the place was closed. So under a host the page asks, in one word,
 * and the host makes it again; for VR the word says so, and the host makes
 * it in the engine VR presents in. A start that failed on WebGPU asks for
 * WebGL2 the same way, and on its own loads again with the word for it.
 *
 * Every fresh start the app asks for goes through here. Main-bundle; the
 * word's wrapping is fetched only when it is sent.
 */

/** The slice of `window` this needs. `parent` is the window itself when no page is around it. */
export interface AgainWindow {
  parent: unknown;
  location: { href?: string; reload(): void; replace?(to: string): void };
}

/** The word in a page's address that starts its engine in WebGL2, and nothing else. */
export const ENGINE_PARAM = 'engine';
export const OLDER_ENGINE = 'webgl2';

/** `href` with that word, its place (everything after `#`) kept as it is. */
export function olderEngineAddress(href: string): string {
  const at = href.indexOf('#');
  const before = at < 0 ? href : href.slice(0, at);
  return `${before}${before.includes('?') ? '&' : '?'}${ENGINE_PARAM}=${OLDER_ENGINE}${at < 0 ? '' : href.slice(at)}`;
}

/** Loads the page again, or asks for it. False when it is under a host with no page around it to ask. */
export type LoadAgain = (how?: { vr?: boolean; webgl2?: boolean }) => boolean;

/** The words, wrapped as a frame's messages are. */
type Wrap = (message: { type: 'again'; vr?: true; webgl2?: true }) => unknown;

/**
 * `hosted`: a host started this page. On its own, VR's fresh start is not
 * this one's to make: it goes to another address (xr/vrReload.ts).
 */
export function createLoadAgain(
  win: AgainWindow,
  hosted: boolean,
  wrap: () => Promise<Wrap> = () => import('../frame/frameMessages').then((m) => m.frameMessage),
): LoadAgain {
  return (how = {}) => {
    if (!hosted) {
      if (how.webgl2 && win.location.replace && win.location.href !== undefined) win.location.replace(olderEngineAddress(win.location.href));
      else win.location.reload();
      return true;
    }
    if (win.parent === win) return false;
    const outer = win.parent as { postMessage(message: unknown, targetOrigin: string): void };
    void wrap().then(
      (wrapped) => {
        try {
          outer.postMessage(wrapped(how.vr ? { type: 'again', vr: true } : how.webgl2 ? { type: 'again', webgl2: true } : { type: 'again' }), '*');
        } catch {
          // The page around it is gone or refuses: nothing loads again.
        }
      },
      () => undefined,
    );
    return true;
  };
}
