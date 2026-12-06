// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, it, expect, vi } from 'vitest';
import {
  createHashNavigationController,
  type NavigationHost,
  type NavigationSession,
} from '../../src/navigation/navigationController';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import type { VemlParseResult } from '../../src/veml/parser';

/**
 * Scripted host: records hash writes + pushState calls; the TEST fires
 * hashchange echoes manually (deterministic control over echo timing is the
 * whole point — the stale-echo race is untestable under jsdom's own event
 * scheduling).
 */
function makeHost(initialHash = '') {
  const listeners: Array<() => void> = [];
  const pushStates: string[] = [];
  const hashWrites: string[] = [];
  const location = {
    pathname: '/',
    search: '',
    _hash: initialHash,
    get hash(): string {
      return this._hash;
    },
    set hash(value: string) {
      // Browser semantics: assignment normalizes to a leading '#'.
      this._hash = value.startsWith('#') ? value : `#${value}`;
      hashWrites.push(this._hash);
    },
  };
  const host: NavigationHost = {
    location,
    history: {
      pushState: (_data, _unused, url) => {
        pushStates.push(String(url));
        location._hash = ''; // pushState to a fragment-less URL clears the hash
      },
    },
    addEventListener: (_type, listener) => listeners.push(listener),
    removeEventListener: (_type, listener) => {
      const i = listeners.indexOf(listener);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  const fireHashChange = (): void => {
    for (const l of [...listeners]) l();
  };
  return { host, location, pushStates, hashWrites, fireHashChange, listeners };
}

function makeSession() {
  const loads: string[] = [];
  const unloads: { count: number } = { count: 0 };
  let rejectNext: Error | null = null;
  const okResult = { ok: true } as unknown as VemlParseResult;
  const session: NavigationSession = {
    loadWorld: vi.fn((url: string) => {
      loads.push(url);
      if (rejectNext) {
        const err = rejectNext;
        rejectNext = null;
        return Promise.reject(err);
      }
      return Promise.resolve(okResult);
    }),
    unloadWorld: vi.fn(() => {
      unloads.count++;
    }),
  };
  return {
    session,
    loads,
    unloads,
    okResult,
    rejectNextLoad: (err: Error) => {
      rejectNext = err;
    },
  };
}

const A = '/fixtures/a.veml';
const B = '/fixtures/b.veml';
const C = '/fixtures/c.veml';

describe('NavigationController web backing (Story 4.2 AC2 — one transition, never a double-fire; conformance F.7)', () => {
  it('navigate writes the hash FIRST, then loads (address bar honest during the load)', async () => {
    const { host, location, hashWrites } = makeHost();
    const s = makeSession();
    let hashAtLoadTime: string | undefined;
    (s.session.loadWorld as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      hashAtLoadTime = location.hash; // capture what the bar showed WHEN the load began
      s.loads.push(url);
      return Promise.resolve(s.okResult);
    });
    const nav = createHashNavigationController(host, s.session);
    const result = await nav.navigate(A);
    expect(hashWrites).toEqual([formatWorldUrlHash(A)]);
    expect(location.hash).toBe(formatWorldUrlHash(A));
    // The hash write happened BEFORE loadWorld ran (write-then-load order).
    expect(hashAtLoadTime).toBe(formatWorldUrlHash(A));
    expect(result).toBe(s.okResult);
    expect(nav.currentWorldUrl()).toBe(A);
  });

  it("navigate's own hashchange echo is a no-op — ONE transition", async () => {
    const { host, fireHashChange } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    fireHashChange(); // the echo arrives after the write, live hash === target
    await Promise.resolve();
    expect(s.loads).toEqual([A]);
    expect(s.session.unloadWorld).not.toHaveBeenCalled();
    expect(nav.currentWorldUrl()).toBe(A);
  });

  it('THE STALE-ECHO RACE: two navigates before any echo → exactly 2 loads, both echoes no-op', async () => {
    const { host, fireHashChange } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    // Both hash writes happen synchronously before either echo processes —
    // during BOTH echoes the LIVE hash is already C. An event-newURL
    // comparison would see stale B ≠ currentTarget C and fire a phantom
    // third load; the live-hash reconcile must not.
    void nav.navigate(B);
    void nav.navigate(C);
    fireHashChange(); // echo for B (stale)
    fireHashChange(); // echo for C
    await Promise.resolve();
    expect(s.loads).toEqual([B, C]);
    expect(nav.currentWorldUrl()).toBe(C);
  });

  it('an external hashchange (user edit / Back / Forward) applies the new target once', async () => {
    const { host, location, fireHashChange } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    // Browser traversal: the hash flips without going through navigate().
    location._hash = formatWorldUrlHash(B);
    fireHashChange();
    await Promise.resolve();
    expect(s.loads).toEqual([A, B]);
    expect(nav.currentWorldUrl()).toBe(B);
  });

  it('Back to the no-hash initial entry unloads to the no-world state', async () => {
    const { host, location, fireHashChange } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    location._hash = ''; // browser Back to the hash-less entry
    fireHashChange();
    await Promise.resolve();
    expect(s.session.unloadWorld).toHaveBeenCalledTimes(1);
    expect(s.loads).toEqual([A]);
    expect(nav.currentWorldUrl()).toBeNull();
  });

  it('same-URL navigate is an idempotent no-op: resolves null, ZERO session calls, no hash write', async () => {
    const { host, hashWrites } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    const writesAfterFirst = hashWrites.length;
    const result = await nav.navigate(A);
    expect(result).toBeNull();
    expect(s.loads).toEqual([A]);
    expect(s.session.unloadWorld).not.toHaveBeenCalled();
    expect(hashWrites.length).toBe(writesAfterFirst);
  });

  it('{ force: true } on the same URL performs reload semantics (load runs again)', async () => {
    const { host } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    const result = await nav.navigate(A, { force: true });
    expect(result).toBe(s.okResult);
    expect(s.loads).toEqual([A, A]);
    expect(nav.currentWorldUrl()).toBe(A);
  });

  it('clear() removes the fragment via pushState (clean bar), unloads, and nulls the target', async () => {
    const { host, location, pushStates } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    nav.clear();
    expect(pushStates).toEqual(['/']); // pathname + search, no dangling '#'
    expect(location.hash).toBe('');
    expect(s.session.unloadWorld).toHaveBeenCalledTimes(1);
    expect(nav.currentWorldUrl()).toBeNull();
  });

  it('clear() when idle is a pure no-op — no history entry, no session call', () => {
    const { host, pushStates } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    nav.clear();
    expect(pushStates).toEqual([]);
    expect(s.session.unloadWorld).not.toHaveBeenCalled();
    expect(s.loads).toEqual([]);
  });

  it('syncFromHash at boot loads the hash target through the same reconcile path (conformance F.8)', async () => {
    const { host } = makeHost(formatWorldUrlHash(A));
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    const result = await nav.syncFromHash();
    expect(result).toBe(s.okResult);
    expect(s.loads).toEqual([A]);
    expect(nav.currentWorldUrl()).toBe(A);
  });

  it('syncFromHash with no target is a no-op (no phantom unload at boot)', async () => {
    const { host } = makeHost('');
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    const result = await nav.syncFromHash();
    expect(result).toBeNull();
    expect(s.loads).toEqual([]);
    expect(s.session.unloadWorld).not.toHaveBeenCalled();
  });

  it('a malformed world-url value passes through RAW — the load-failed path owns the error (never a crash)', async () => {
    const { host } = makeHost('#world-url=http%3A%2F%2F%zzhost');
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.syncFromHash();
    expect(s.loads).toEqual(['http://%zzhost']);
  });

  it('a rejected load (build-fatal rethrow) propagates to the navigate caller but never wedges the controller', async () => {
    const { host } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    s.rejectNextLoad(new Error('build exploded'));
    await expect(nav.navigate(A)).rejects.toThrow('build exploded');
    // The controller stays fully usable; the failed URL stayed the target
    // (the hash honestly names what was tried).
    expect(nav.currentWorldUrl()).toBe(A);
    const result = await nav.navigate(B);
    expect(result).toBe(s.okResult);
    expect(s.loads).toEqual([A, B]);
  });

  it('a rejected load reached via hashchange never becomes an unhandled rejection', async () => {
    const { host, location, fireHashChange } = makeHost();
    const s = makeSession();
    createHashNavigationController(host, s.session);
    s.rejectNextLoad(new Error('fetch exploded'));
    location._hash = formatWorldUrlHash(A);
    fireHashChange(); // no caller to reject to — must swallow internally
    await new Promise((r) => setTimeout(r, 0));
    expect(s.loads).toEqual([A]);
  });

  it('dispose removes the hashchange listener (idempotent double-dispose)', async () => {
    const { host, location, fireHashChange, listeners } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session);
    await nav.navigate(A);
    nav.dispose();
    nav.dispose();
    expect(listeners.length).toBe(0);
    location._hash = formatWorldUrlHash(B);
    fireHashChange();
    await Promise.resolve();
    expect(s.loads).toEqual([A]); // no reaction after dispose
  });
});

describe("a page's own world is home: no world in the address means that world, never the test scene", () => {
  const HOME = '/w/garden/index.veml';

  it('opening the page loads its world without writing the address or adding a history entry', async () => {
    const { host, hashWrites, pushStates } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session, { home: HOME });
    await nav.syncFromHash();
    expect(s.loads).toEqual([HOME]);
    expect(hashWrites).toEqual([]);
    expect(pushStates).toEqual([]);
    expect(nav.currentWorldUrl()).toBe(HOME);
  });

  it('Back after a portal reloads the page\'s world, and never unloads to the test scene', async () => {
    const { host, location, fireHashChange } = makeHost();
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session, { home: HOME });
    await nav.syncFromHash();
    await nav.navigate(B);
    fireHashChange(); // the navigate's own echo
    await Promise.resolve();
    location._hash = ''; // the browser's Back to the page's first entry
    fireHashChange();
    await Promise.resolve();
    expect(s.loads).toEqual([HOME, B, HOME]);
    expect(s.unloads.count).toBe(0);
  });

  it('a page opened at a portal destination loads that destination, not home', async () => {
    const { host } = makeHost(formatWorldUrlHash(B));
    const s = makeSession();
    const nav = createHashNavigationController(host, s.session, { home: HOME });
    await nav.syncFromHash();
    expect(s.loads).toEqual([B]);
  });
});
