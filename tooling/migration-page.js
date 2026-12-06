// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The script of migrate.html: the one-off page at StraightFour's address
 * that hands what visitors saved there, from before StraightFour ran with no
 * rights, to WebVerse, and removes it.
 *
 * `migrationPageModule` is written whole into the page by the build
 * (write-migration-page.mjs) with WebVerse's origin, so everything it uses is
 * inside it: no import, nothing of StraightFour's. Its `movedArea` and caps
 * are also what WebVerse checks what it is handed against.
 *
 * What it does, and refuses:
 * - Nothing as a page of its own, with no host built in, or under a page
 *   that is not exactly the host (where the browser names its ancestors).
 * - Idle until its parent, at exactly the host, sends a start with a nonce;
 *   then, once, hands the parent, addressed to the host, only the values
 *   whose keys have a known shape: world values keyed by a folder, the
 *   visitor's name, the known settings. Never a pass (a bearer token), an
 *   answer (a grant), a world value keyed by a whole origin or by nothing,
 *   or anything else. Each value is capped, and all of them together.
 * - On the parent's acknowledgement with the same nonce, naming only keys it
 *   was handed, removes those WebVerse filed or already had that still hold
 *   what was sent, and every other value but those held back by the total
 *   cap, which go on a later run. Any other acknowledgement, or a second,
 *   removes nothing.
 */
export function migrationPageModule() {
  /** The most one value may take, and all of them together, in characters. */
  const CAPS = { value: 1000000, total: 4000000 };
  const SETTINGS = ['webverse:settings:v1', 'webverse:placements-edit-keys'];
  const SETTINGS_PREFIXES = ['webverse:planet-edit-bar:', 'webverse:hints:'];
  const FOLDER_VALUE = /^webverse:ls:(https?:\/\/[^/|\s]+\/(?:[^|\s]*\/)?)\|.+$/;

  /** The area of WebVerse's an old value moves to, or null for one that does not move. */
  function movedArea(key) {
    if (typeof key !== 'string') return null;
    const value = FOLDER_VALUE.exec(key);
    if (value) {
      try {
        const folder = new URL(value[1]);
        return `${folder.origin}${folder.pathname}` === value[1] ? 'world-values' : null;
      } catch (_) {
        return null;
      }
    }
    if (key === 'webverse.visitorName') return 'visitor';
    if (SETTINGS.indexOf(key) >= 0 || SETTINGS_PREFIXES.some((p) => key.indexOf(p) === 0)) return 'settings';
    return null;
  }

  const isText = (v) => typeof v === 'string';
  const isTextList = (v) => Array.isArray(v) && v.every(isText);

  /** Run the page in `win` over `storage`, for WebVerse at `host`. Says whether it is waiting, or why it refused. */
  function migrationPage(o) {
    const win = o.win;
    const host = o.host;
    let exact = false;
    try {
      exact = isText(host) && host !== '' && new URL(host).origin === host;
    } catch (_) {
      exact = false;
    }
    if (!exact) return 'refused: no host built in';
    if (!o.storage) return 'refused: no storage';
    if (!win.parent || win.parent === win) return 'refused: not embedded';
    const ancestors = win.location && win.location.ancestorOrigins;
    if (ancestors && ancestors.length > 0 && ancestors[0] !== host) return 'refused: not under the host';

    let nonce = null;
    let offered = null;
    let deferred = [];
    let acted = false;
    const parent = win.parent;
    const fromHost = (e) => e.source === parent && e.origin === host;

    const read = () => {
      const all = [];
      for (let i = 0; i < o.storage.length; i++) {
        const key = o.storage.key(i);
        if (key !== null) all.push(key);
      }
      return all;
    };

    const onMessage = (e) => {
      if (!fromHost(e) || e.data === null || typeof e.data !== 'object') return;
      const d = e.data;
      if (d.type === 'old-values-start' && nonce === null && isText(d.nonce) && d.nonce !== '' && d.nonce.length <= 128) {
        nonce = d.nonce;
        offered = {};
        let total = 0;
        for (const key of read()) {
          const value = o.storage.getItem(key);
          if (value === null || movedArea(key) === null || value.length > CAPS.value) continue;
          if (total + key.length + value.length > CAPS.total) {
            deferred.push(key);
            continue;
          }
          total += key.length + value.length;
          offered[key] = value;
        }
        parent.postMessage({ type: 'old-values', nonce, values: offered }, host);
        return;
      }
      if (d.type === 'old-values-filed' && !acted && nonce !== null && d.nonce === nonce && isTextList(d.filed) && isTextList(d.skipped)) {
        const named = d.filed.concat(d.skipped);
        if (!named.every((key) => Object.prototype.hasOwnProperty.call(offered, key))) return;
        acted = true;
        win.removeEventListener('message', onMessage);
        for (const key of named) if (o.storage.getItem(key) === offered[key]) o.storage.removeItem(key);
        // Everything else but what was handed over and not yet taken, or held back for a later run, goes.
        for (const key of read()) {
          if (Object.prototype.hasOwnProperty.call(offered, key) || deferred.indexOf(key) >= 0) continue;
          o.storage.removeItem(key);
        }
        parent.postMessage({ type: 'old-values-done', nonce }, host);
      }
    };
    win.addEventListener('message', onMessage);
    return 'waiting';
  }

  return { migrationPage, movedArea, CAPS };
}

const made = migrationPageModule();
export const migrationPage = made.migrationPage;
export const movedArea = made.movedArea;
export const MIGRATION_CAPS = made.CAPS;
