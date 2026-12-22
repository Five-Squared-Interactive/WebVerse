// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A restricted world's pass, held by the WebVerse app for its lifetime in the tab. It is kept in the tab's own notes,
 * for the world it is for, so a reload opens the world again without going back to its host. Before it runs out it is
 * renewed from the world's host with the pass and the renewal secret the host gave with it. The secret stays in the
 * tab: it is never sent with the world's files, so a pass seen on its way to them cannot be renewed. Each renewal
 * gives a fresh secret, and the host's gate decides again each time, so a visitor taken off the allow-list stops being
 * renewed at once. The renewed pass, never the secret, goes to the world's frame. Opened with no pass, the app goes to
 * the world's host once for one, and not again for that world straight away.
 */
import { describe, expect, it } from 'vitest';
import { holdPass, keepPass, keptPass, mayHandOff, PASS_LASTS_MS, RENEW_AFTER_MS, renewWorldPass } from '../../src/net/passKeeping';
import { HANDED_OFF_KEY, NOTED_KEYS, tabNotes, WORLD_PASS_KEY, type OuterStorage } from '../../src/outer/outerStore';
import { withWorldPass, WORLD_PASS_HEADER } from '../../src/net/worldPass';

const DOC = 'https://worlds.example/w/abc123/index.veml';
const FOLDER = 'https://worlds.example/w/abc123/';
const T0 = 1_800_000_000_000;

function notes(): OuterStorage & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) };
}

describe('the tab keeps the pass, for its world, while it lasts', () => {
  it('is among the tab’s notes, which the tab alone holds', () => {
    expect(NOTED_KEYS as readonly string[]).toContain(WORLD_PASS_KEY);
    expect(NOTED_KEYS as readonly string[]).toContain(HANDED_OFF_KEY);
    const session = new Map<string, string>();
    const win = { sessionStorage: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) } } as unknown as Window;
    keepPass(tabNotes(win), { worldUrl: DOC, pass: 'pay.sig', at: T0, renew: 'sec0' });
    expect(keptPass(tabNotes(win), T0 + 1000)).toEqual({ worldUrl: DOC, pass: 'pay.sig', at: T0, renew: 'sec0' });
    // A pass the host gave without a renewal secret is kept too, and simply not renewed.
    keepPass(tabNotes(win), { worldUrl: DOC, pass: 'pay.sig', at: T0 });
    expect(keptPass(tabNotes(win), T0 + 1000)).toEqual({ worldUrl: DOC, pass: 'pay.sig', at: T0 });
  });

  it('gives back nothing once the pass has run out, nothing from the future, and nothing spoiled', () => {
    const n = notes();
    keepPass(n, { worldUrl: DOC, pass: 'pay.sig', at: T0 });
    expect(keptPass(n, T0 + PASS_LASTS_MS - 60_000)).not.toBeNull();
    expect(keptPass(n, T0 + PASS_LASTS_MS)).toBeNull();
    expect(keptPass(n, T0 - 1)).toBeNull();
    for (const spoiled of ['{', '[]', JSON.stringify({ worldUrl: DOC, pass: 3, at: T0 }), JSON.stringify({ worldUrl: 'javascript:x', pass: 'a.b', at: T0 }), JSON.stringify({ worldUrl: DOC, pass: 'a.b', at: T0, renew: 5 })]) {
      n.all.set(WORLD_PASS_KEY, spoiled);
      expect(keptPass(n, T0 + 1000), spoiled).toBeNull();
    }
    expect(keptPass(null, T0)).toBeNull();
  });
});

describe('renewing the pass at the world’s host', () => {
  it('asks beside the world’s document with the pass and the secret in its body: no cookies, no redirect followed', async () => {
    const seen: Array<{ url: string; method?: string; pass: string | null; body: unknown; credentials?: RequestCredentials; redirect?: RequestRedirect }> = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), method: init?.method, pass: new Headers(init?.headers).get(WORLD_PASS_HEADER), body: init?.body, credentials: init?.credentials, redirect: init?.redirect });
      return new Response(JSON.stringify({ pass: 'new.sig', renew: 'sec1', expires: T0 + PASS_LASTS_MS }), { status: 200 });
    }) as typeof fetch;
    expect(await renewWorldPass(f, FOLDER, 'old.sig', 'sec0')).toEqual({ pass: 'new.sig', renew: 'sec1' });
    expect(seen).toEqual([{ url: `${FOLDER}world-pass`, method: 'POST', pass: 'old.sig', body: 'sec0', credentials: 'omit', redirect: 'error' }]);
  });

  it('is refused when the host says no, and nothing when the host could not be asked or answered nonsense', async () => {
    const answer = (res: Response | Error) => (async () => (res instanceof Error ? Promise.reject(res) : res)) as unknown as typeof fetch;
    expect(await renewWorldPass(answer(new Response('', { status: 401 })), FOLDER, 'a.b', 's')).toBe('refused');
    expect(await renewWorldPass(answer(new Response('', { status: 403 })), FOLDER, 'a.b', 's')).toBe('refused');
    expect(await renewWorldPass(answer(new Response('', { status: 404 })), FOLDER, 'a.b', 's')).toBe('refused');
    expect(await renewWorldPass(answer(new Response('', { status: 502 })), FOLDER, 'a.b', 's')).toBeNull();
    expect(await renewWorldPass(answer(new TypeError('offline')), FOLDER, 'a.b', 's')).toBeNull();
    expect(await renewWorldPass(answer(new Response('{"pass":7}', { status: 200 })), FOLDER, 'a.b', 's')).toBeNull();
    expect(await renewWorldPass(answer(new Response('{"pass":"a.b"}', { status: 200 })), FOLDER, 'a.b', 's'), 'no fresh secret').toBeNull();
  });
});

describe('holding the pass while the world is open', () => {
  function rig(answers: Array<'refused' | null | string>, start = T0, secret: string | null = 's0') {
    let clock = start;
    const timers: Array<{ at: number; run: () => void; id: number }> = [];
    let nextId = 1;
    const n = notes();
    const pushed: string[] = [];
    const asked: string[] = [];
    const secrets: string[] = [];
    let frameGone = false;
    let frameReady = true;
    const stop = holdPass({
      notes: n,
      worldUrl: DOC,
      folder: FOLDER,
      pass: 'p0',
      at: start,
      ...(secret ? { renew: secret } : {}),
      renewal: async (pass, renew) => {
        asked.push(pass);
        secrets.push(renew);
        const a = answers.shift();
        return a === undefined || a === null ? null : a === 'refused' ? 'refused' : { pass: a, renew: `s${a.slice(1)}` };
      },
      push: (pass) => (frameGone ? false : frameReady ? (pushed.push(pass), true) : null),
      now: () => clock,
      setTimer: (run, ms) => {
        const id = nextId++;
        timers.push({ at: clock + ms, run, id });
        return id;
      },
      clearTimer: (id) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
    });
    /** Moves the clock to the next timer and runs it, letting the renewal settle. */
    const tick = async () => {
      timers.sort((a, b) => a.at - b.at);
      const t = timers.shift();
      if (!t) return false;
      clock = t.at;
      t.run();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      return true;
    };
    return { n, pushed, asked, secrets, stop, tick, timers, clock: () => clock, gone: () => void (frameGone = true), notReady: (v: boolean) => void (frameReady = !v) };
  }

  it('keeps the pass in the tab, renews it before it runs out, keeps and hands on each renewed one', async () => {
    const r = rig(['p1', 'p2']);
    expect(keptPass(r.n, T0)?.pass).toBe('p0');
    expect(r.timers[0]!.at - T0).toBe(RENEW_AFTER_MS);
    expect(RENEW_AFTER_MS).toBeLessThan(PASS_LASTS_MS - 60_000);
    await r.tick();
    expect(r.asked).toEqual(['p0']);
    expect(r.pushed).toEqual(['p1']);
    expect(keptPass(r.n, r.clock())).toEqual({ worldUrl: DOC, pass: 'p1', at: T0 + RENEW_AFTER_MS, renew: 's1' });
    await r.tick();
    expect(r.asked).toEqual(['p0', 'p1']);
    // Each renewal is asked with the secret that came with the pass, and the frame is handed the pass alone.
    expect(r.secrets).toEqual(['s0', 's1']);
    expect(r.pushed).toEqual(['p1', 'p2']);
  });

  it('renews at once a pass that is already due, as one kept from before a reload may be', async () => {
    // A hold over a pass received long ago: its first renewal is no more than a few seconds away.
    const n = notes();
    const timers: number[] = [];
    holdPass({ notes: n, worldUrl: DOC, folder: FOLDER, pass: 'p0', at: T0 - RENEW_AFTER_MS - 1000, renew: 's0', renewal: async () => null, push: () => true, now: () => T0, setTimer: (_r, ms) => (timers.push(ms), 1), clearTimer: () => {} });
    expect(timers[0]).toBeLessThanOrEqual(5000);
  });

  it('stops at once when the host refuses, and forgets the kept pass', async () => {
    const r = rig(['refused']);
    await r.tick();
    expect(r.pushed).toEqual([]);
    expect(keptPass(r.n, r.clock())).toBeNull();
    expect(r.timers).toHaveLength(0);
  });

  it('asks again soon when the host could not be asked, while the pass still lasts, and not after', async () => {
    const r = rig([null, 'p1']);
    await r.tick();
    expect(r.timers).toHaveLength(1);
    expect(r.timers[0]!.at).toBeLessThan(T0 + PASS_LASTS_MS);
    await r.tick();
    expect(r.pushed).toEqual(['p1']);
    const never = rig(Array(50).fill(null));
    while (await never.tick());
    expect(never.clock()).toBeLessThan(T0 + PASS_LASTS_MS);
  });

  it('stops when the world’s frame is gone, and keeps nothing more: the tab may hold another world’s pass by then', async () => {
    const r = rig(['p1', 'p2']);
    r.gone();
    // Another world opened since, and the tab keeps its pass.
    keepPass(r.n, { worldUrl: 'https://worlds.example/w/other/index.veml', pass: 'q0', at: T0, renew: 'r0' });
    await r.tick();
    expect(keptPass(r.n, r.clock())?.pass).toBe('q0');
    expect(r.timers).toHaveLength(0);
  });

  it('hands a renewed pass on again shortly when the frame was not ready for it', async () => {
    const r = rig(['p1', 'p2']);
    r.notReady(true);
    await r.tick();
    expect(r.pushed).toEqual([]);
    r.notReady(false);
    await r.tick();
    expect(r.pushed).toEqual(['p1']);
    expect(r.asked).toEqual(['p0']);
  });

  it('a pass given without a renewal secret is kept, and never renewed', () => {
    const r = rig(['p1'], T0, null);
    expect(keptPass(r.n, T0)?.pass).toBe('p0');
    expect(r.timers).toHaveLength(0);
  });

  it('stopped, it renews nothing more', async () => {
    const r = rig(['p1']);
    r.stop();
    expect(r.timers).toHaveLength(0);
  });

  it('stopped while a renewal is on its way, it takes nothing from the answer', async () => {
    const n = notes();
    let answer: (v: { pass: string; renew: string }) => void = () => {};
    let run: () => void = () => {};
    const pushed: string[] = [];
    const stop = holdPass({ notes: n, worldUrl: DOC, folder: FOLDER, pass: 'p0', at: T0, renew: 's0', renewal: () => new Promise((ok) => (answer = ok)), push: (p) => (pushed.push(p), true), now: () => T0 + RENEW_AFTER_MS, setTimer: (r) => ((run = r), 1), clearTimer: () => {} });
    run();
    stop();
    answer({ pass: 'p1', renew: 's1' });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(pushed).toEqual([]);
    expect(keptPass(n, T0 + RENEW_AFTER_MS)?.pass).toBe('p0');
  });
});

describe('going to the world’s host for a pass', () => {
  it('goes once for a world, and not again for it within a minute; another world may go', () => {
    const n = notes();
    expect(mayHandOff(n, DOC, T0)).toBe(true);
    expect(mayHandOff(n, DOC, T0 + 30_000)).toBe(false);
    expect(mayHandOff(n, 'https://worlds.example/w/other/index.veml', T0 + 30_000)).toBe(true);
    expect(mayHandOff(n, DOC, T0 + 120_000)).toBe(true);
  });

  it('never goes where the tab keeps no notes, so a refusal can never send it round and round', () => {
    expect(mayHandOff(null, DOC, T0)).toBe(false);
  });
});

describe('the frame sends whichever pass is current', () => {
  it('reads the pass at each request', async () => {
    const seen: Array<string | null> = [];
    const f = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get(WORLD_PASS_HEADER));
      return new Response('{}');
    }) as typeof fetch;
    let pass = 'p0';
    const sending = withWorldPass(f, FOLDER, () => pass);
    await sending(`${FOLDER}a.glb`);
    pass = 'p1';
    await sending(`${FOLDER}b.glb`);
    expect(seen).toEqual(['p0', 'p1']);
  });
});
