// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The client as a world frame: a page at the one frame address, started for
 * the source of the world its address names, inside a page it does not
 * trust. It opens worlds from that source only, asks the page around it for
 * any other, and tells that page where it is.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORLD_FRAME_META, isWorldFrame, startWorldFrame, type FrameWindow } from '../../src/frame/frameChunk';
import { readFrameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import { createWorldRules } from '../../src/net/worldRequests';
import type { NavigationController } from '../../src/navigation/navigationController';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

const SOURCE = 'https://worlds.example';
const HOME = `${SOURCE}/a/world.veml`;
const NEIGHBOUR = `${SOURCE}/b/world.veml`;
const ELSEWHERE = 'https://other.example/c/world.veml';
/** The one address every frame is at, whatever world it is for. */
const FRAME_HOST = 'frames.example';
const FRAME_ORIGIN = `https://${FRAME_HOST}`;

interface Posted {
  message: FrameMessage | null;
  raw: unknown;
  target: string;
}

/** A frame window started for `world` (null: its address names none): inside an outer page unless `top`. */
function frameWindow(world: string | null = HOME, top = false, host = FRAME_HOST): { win: FrameWindow; posted: Posted[] } {
  const posted: Posted[] = [];
  const win = {
    location: { hostname: host, origin: `https://${host}`, href: `https://${host}/frame.html?bar=1${world === null ? '' : formatWorldUrlHash(world)}` },
    parent: {
      postMessage: (raw: unknown, target: string) => void posted.push({ raw, target, message: readFrameMessage(raw) }),
    },
  } as FrameWindow;
  if (top) (win as { parent: unknown }).parent = win;
  return { win, posted };
}

function navigation(): NavigationController & { navigate: ReturnType<typeof vi.fn> } {
  return {
    navigate: vi.fn(async () => null),
    clear: vi.fn(),
    currentWorldUrl: vi.fn(() => null),
    syncFromHash: vi.fn(async () => null),
    dispose: vi.fn(),
  } as unknown as NavigationController & { navigate: ReturnType<typeof vi.fn> };
}

const opens = (posted: Posted[]): FrameMessage[] => posted.map((p) => p.message).filter((m): m is FrameMessage => m?.type === 'open');

describe('isWorldFrame', () => {
  const docWith = (present: boolean) => ({ querySelector: (s: string) => (present && s === `meta[name="${WORLD_FRAME_META}"]` ? {} : null) });

  it('is what the page says of itself in its own markup', () => {
    expect(isWorldFrame(docWith(true))).toBe(true);
    expect(isWorldFrame(docWith(false))).toBe(false);
  });
});

describe('which worlds a frame opens', () => {
  it('a world from the source it was started for', () => {
    const rules = createWorldRules(startWorldFrame(frameWindow().win).rules);
    expect(rules.refusal(HOME)).toBeNull();
    expect(rules.refusal(NEIGHBOUR)).toBeNull();
  });

  it('no world from anywhere else, and the refusal names the address', () => {
    const rules = createWorldRules(startWorldFrame(frameWindow().win).rules);
    for (const url of [ELSEWHERE, 'http://worlds.example/a/world.veml', 'https://worlds.example:8443/a/world.veml', `${FRAME_ORIGIN}/fixtures/a.veml`, '/relative/world.veml']) {
      const why = rules.refusal(url);
      expect(why, url).not.toBeNull();
      expect(why).toContain(url);
    }
  });

  it('is for one source from the start: the frame at the same address for another world opens that one and not this', () => {
    const victim = createWorldRules(startWorldFrame(frameWindow(HOME, true).win).rules);
    expect(victim.refusal('https://evil.example/w.veml')).not.toBeNull();
    // The stranger's world gets a frame document of its own, at the same address, and that one opens it.
    const own = createWorldRules(startWorldFrame(frameWindow('https://evil.example/w.veml').win).rules);
    expect(own.refusal('https://evil.example/w.veml')).toBeNull();
    expect(own.refusal(HOME)).not.toBeNull();
  });

  it('keeps the source it started with when the page address is changed afterwards', () => {
    const { win } = frameWindow();
    const frame = startWorldFrame(win);
    (win.location as { href: string }).href = `${FRAME_ORIGIN}/frame.html?bar=1${formatWorldUrlHash('https://evil.example/w.veml')}`;
    const rules = createWorldRules(frame.rules);
    expect(rules.refusal(HOME)).toBeNull();
    expect(rules.refusal('https://evil.example/w.veml')).not.toBeNull();
  });

  it('a redirect that lands on another source is refused by the same rule', () => {
    // The session asks the rule again of where the document really came from.
    const rules = createWorldRules(startWorldFrame(frameWindow().win).rules);
    const requested = `${SOURCE}/go`;
    const landed = 'https://evil.example/w.veml';
    expect(rules.refusal(requested)).toBeNull();
    expect(rules.refusal(landed)).not.toBeNull();
  });

  it('nothing at all when its address names no world, or one that is not a web address', () => {
    for (const world of [null, 'data:text/xml,<veml/>', 'not an address']) {
      const rules = createWorldRules(startWorldFrame(frameWindow(world).win).rules);
      expect(rules.refusal(HOME)).not.toBeNull();
      expect(rules.refusal(ELSEWHERE)).not.toBeNull();
    }
  });

  it("nothing when the world named is on the frame's own address, which serves the client and no world", () => {
    const rules = createWorldRules(startWorldFrame(frameWindow(`${FRAME_ORIGIN}/fixtures/a.veml`).win).rules);
    expect(rules.refusal(`${FRAME_ORIGIN}/fixtures/a.veml`)).not.toBeNull();
    expect(rules.refusal(HOME)).not.toBeNull();
  });

  it('ignores a list of world origins: the frame page has no say beyond the world it was started for', () => {
    const rules = createWorldRules({ ...startWorldFrame(frameWindow().win).rules, worldOrigins: ['*', 'https://evil.example'] });
    expect(rules.refusal('https://evil.example/w.veml')).not.toBeNull();
  });

  it("treats the frame's own host as the page's origin: a world may not ask it for anything", () => {
    const frame = startWorldFrame(frameWindow().win);
    expect(frame.rules.pageOrigin).toBe(FRAME_ORIGIN);
    expect(createWorldRules(frame.rules).accessFor(HOME).refuses(`${FRAME_ORIGIN}/frame.html`)).toBe(true);
  });
});

describe('leaving for a world', () => {
  it('on the same source: the frame goes there itself, and says nothing to the page around it', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const guarded = startWorldFrame(win).guard(inner);
    posted.length = 0;

    await guarded.navigate(NEIGHBOUR);

    expect(inner.navigate).toHaveBeenCalledWith(NEIGHBOUR, undefined);
    expect(opens(posted)).toEqual([]);
  });

  it('under a host, bound to a folder: only a world in that folder is the frame’s own; one in another folder of the same source is asked of the page', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const guarded = startWorldFrame(win, undefined, `${SOURCE}/a/`).guard(inner);
    posted.length = 0;
    await guarded.navigate(`${SOURCE}/a/inner/room.veml`);
    expect(inner.navigate).toHaveBeenCalledWith(`${SOURCE}/a/inner/room.veml`, undefined);
    await expect(guarded.navigate(NEIGHBOUR)).resolves.toBeNull();
    expect(inner.navigate).toHaveBeenCalledTimes(1);
    expect(opens(posted)).toEqual([{ type: 'open', url: NEIGHBOUR, gesture: true }]);
  });

  it('on another source, by a door: the frame does not load it, it asks the page around it', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const guarded = startWorldFrame(win).guard(inner);

    await expect(guarded.navigate(ELSEWHERE)).resolves.toBeNull();

    expect(inner.navigate).not.toHaveBeenCalled();
    expect(opens(posted)).toEqual([{ type: 'open', url: ELSEWHERE, gesture: true }]);
  });

  it('on another source, by a script: the request says no visitor asked', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const guarded = startWorldFrame(win).guard(inner);

    await guarded.navigate(ELSEWHERE, { unasked: true });

    expect(inner.navigate).not.toHaveBeenCalled();
    expect(opens(posted)).toEqual([{ type: 'open', url: ELSEWHERE, gesture: false }]);
  });

  it('the same source by a script still goes inside the frame', async () => {
    const { win } = frameWindow();
    const inner = navigation();
    await startWorldFrame(win).guard(inner).navigate(NEIGHBOUR, { unasked: true });
    expect(inner.navigate).toHaveBeenCalledTimes(1);
  });

  it("a relative address is read against the document of the world the visitor is in, never against the frame page", async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const frame = startWorldFrame(win);
    const guarded = frame.guard(inner);
    // Opened as /go, which answered from HOME.
    frame.onLifecycle({ kind: 'world-entered', url: `${SOURCE}/go`, title: null }, HOME);

    await guarded.navigate('../b/world.veml', { unasked: true });
    await guarded.navigate('/c.veml');

    expect(inner.navigate.mock.calls).toEqual([
      [NEIGHBOUR, { unasked: true }],
      [`${SOURCE}/c.veml`, undefined],
    ]);
    expect(opens(posted)).toEqual([]);
  });

  it('before any world is in, or after it is unloaded, a relative address has only the frame page to stand on, which is no source', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const frame = startWorldFrame(win);
    const guarded = frame.guard(inner);
    await guarded.navigate('/fixtures/a.veml');
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: null }, HOME);
    frame.onLifecycle({ kind: 'unloaded' }, null);
    await guarded.navigate('/fixtures/b.veml');
    expect(inner.navigate).not.toHaveBeenCalled();
    expect(opens(posted)).toEqual([
      { type: 'open', url: `${FRAME_ORIGIN}/fixtures/a.veml`, gesture: true },
      { type: 'open', url: `${FRAME_ORIGIN}/fixtures/b.veml`, gesture: true },
    ]);
  });

  it('what is not a web address is left to fail inside the frame, as it does on any page', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    const guarded = startWorldFrame(win).guard(inner);
    for (const url of ['javascript:alert(1)', 'data:text/xml,<veml/>', 'blob:https://worlds.example/1']) await guarded.navigate(url);
    expect(inner.navigate).toHaveBeenCalledTimes(3);
    expect(opens(posted)).toEqual([]);
  });

  it('an address too long to ask for is dropped', async () => {
    const { win, posted } = frameWindow();
    const inner = navigation();
    await startWorldFrame(win).guard(inner).navigate(`https://other.example/${'x'.repeat(5000)}`);
    expect(inner.navigate).not.toHaveBeenCalled();
    expect(opens(posted)).toEqual([]);
  });

  it('with no page around it there is nobody to ask: the frame tries, and its own rule refuses', async () => {
    const { win, posted } = frameWindow(FRAME_HOST, true);
    const inner = navigation();
    await startWorldFrame(win).guard(inner).navigate(ELSEWHERE);
    expect(inner.navigate).toHaveBeenCalledWith(ELSEWHERE, undefined);
    expect(posted).toEqual([]);
  });

  it('every other part of navigation is the frame\'s own', () => {
    const inner = navigation();
    const guarded = startWorldFrame(frameWindow().win).guard(inner);
    guarded.clear();
    guarded.currentWorldUrl();
    void guarded.syncFromHash();
    guarded.dispose();
    expect(inner.clear).toHaveBeenCalledTimes(1);
    expect(inner.currentWorldUrl).toHaveBeenCalledTimes(1);
    expect(inner.syncFromHash).toHaveBeenCalledTimes(1);
    expect(inner.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('what the frame tells the page around it', () => {
  it('that it is there, as soon as it starts', () => {
    const { win, posted } = frameWindow();
    startWorldFrame(win);
    expect(posted.map((p) => p.message)).toEqual([{ type: 'ready' }]);
  });

  it('that VR can be offered here, on the status that a place was entered, once the browser has said so', async () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win, async () => true);
    await new Promise((r) => setTimeout(r, 0));
    posted.length = 0;
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: 't' }, HOME);
    expect(posted.map((p) => p.message)).toEqual([{ type: 'status', state: 'entered', url: HOME, vr: true }]);
    const none = frameWindow();
    const plain = startWorldFrame(none.win, async () => false);
    await new Promise((r) => setTimeout(r, 0));
    plain.onLifecycle({ kind: 'world-entered', url: HOME, title: 't' }, HOME);
    expect(none.posted.at(-1)?.message).toEqual({ type: 'status', state: 'entered', url: HOME });
  });

  it('that the world has taken the pointer, on the status that a place was entered, as the world says when it is entered', async () => {
    const { win, posted } = frameWindow();
    let worldPointer = true;
    const frame = startWorldFrame(win, async () => false, undefined, () => worldPointer);
    await new Promise((r) => setTimeout(r, 0));
    posted.length = 0;
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: 't' }, HOME);
    worldPointer = false;
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: 't' }, HOME);
    expect(posted.map((p) => p.message)).toEqual([
      { type: 'status', state: 'entered', url: HOME, pointer: 'world' },
      { type: 'status', state: 'entered', url: HOME },
    ]);
  });

  it('says in its own console whether the browser can present VR here, so a missing button can be told from a browser that offers none', async () => {
    const said: unknown[][] = [];
    const info = console.info;
    console.info = (...args: unknown[]) => void said.push(args);
    try {
      startWorldFrame(frameWindow().win, async () => false);
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      console.info = info;
    }
    expect(said.map((a) => a.join(' '))).toContain('[webverse] frame: immersive-vr supported here: false');
  });

  it('a file dragged over the world is told to the page around it, which cannot see it, in one word; any other drag is not', () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const doc = {
      pointerLockElement: null as unknown,
      addEventListener: (type: string, fn: (event: unknown) => void) => void listeners.set(type, fn),
      documentElement: { toggleAttribute: () => undefined },
    };
    const { win, posted } = frameWindow();
    startWorldFrame({ ...win, document: doc as never }, async () => false);
    posted.length = 0;
    listeners.get('dragenter')!({ dataTransfer: { types: ['text/uri-list'] } });
    expect(posted).toEqual([]);
    listeners.get('dragenter')!({ dataTransfer: { types: ['Files'] } });
    expect(posted.map((p) => p.message)).toEqual([{ type: 'dragging' }]);
    expect(readFrameMessage(posted[0]!.raw)).toEqual({ type: 'dragging' });
  });

  it('while the visitor walks the page says so on itself, so its own controls can step aside as the bar does', () => {
    const listeners = new Map<string, () => void>();
    const marks = new Set<string>();
    const doc = {
      pointerLockElement: null as unknown,
      addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
      documentElement: { toggleAttribute: (name: string, on: boolean) => void (on ? marks.add(name) : marks.delete(name)) },
    };
    const { win } = frameWindow();
    startWorldFrame({ ...win, document: doc as never }, async () => false);
    doc.pointerLockElement = {};
    listeners.get('pointerlockchange')!();
    expect(marks.has('data-webverse-walking')).toBe(true);
    doc.pointerLockElement = null;
    listeners.get('pointerlockchange')!();
    expect(marks.has('data-webverse-walking')).toBe(false);
  });

  it('each step of a load, with the address the document really came from once it is in', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win);
    posted.length = 0;

    frame.onLifecycle({ kind: 'load-started', url: `${SOURCE}/go` }, null);
    frame.onLifecycle({ kind: 'document-parsed', url: `${SOURCE}/go`, title: 'Harbor Town' }, HOME);
    frame.onLifecycle({ kind: 'world-entered', url: `${SOURCE}/go`, title: 'Harbor Town' }, HOME);

    expect(posted.map((p) => p.message)).toEqual([
      { type: 'status', state: 'loading', url: `${SOURCE}/go` },
      { type: 'title', title: 'Harbor Town' },
      { type: 'status', state: 'entered', url: HOME },
    ]);
  });

  it('a failed load, and nothing for an unload or a world with no title', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win);
    posted.length = 0;

    frame.onLifecycle({ kind: 'load-failed', url: ELSEWHERE, errors: [] }, null);
    frame.onLifecycle({ kind: 'document-parsed', url: HOME, title: null }, HOME);
    frame.onLifecycle({ kind: 'unloaded' }, null);

    expect(posted.map((p) => p.message)).toEqual([{ type: 'status', state: 'failed', url: ELSEWHERE }]);
  });

  it('an address is told in full, whatever it was given as', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win);
    posted.length = 0;
    frame.onLifecycle({ kind: 'load-started', url: '/fixtures/a.veml' }, null);
    expect(posted[0]?.message).toEqual({ type: 'status', state: 'loading', url: `${FRAME_ORIGIN}/fixtures/a.veml` });
  });

  it('every message is one the page can read, addressed to whoever the page is', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win);
    frame.onLifecycle({ kind: 'document-parsed', url: HOME, title: 'x'.repeat(5000) }, HOME);
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: 'x'.repeat(5000) }, HOME);
    void frame.guard(navigation()).navigate(ELSEWHERE);
    expect(posted.length).toBe(4);
    for (const p of posted) {
      expect(p.message, JSON.stringify(p.raw)).not.toBeNull();
      expect(p.target).toBe('*');
    }
  });

  it('nothing at all when there is no page around it, and a page that throws does not stop the frame', () => {
    const top = frameWindow(FRAME_HOST, true);
    const frame = startWorldFrame(top.win);
    frame.onLifecycle({ kind: 'world-entered', url: HOME, title: 't' }, HOME);
    expect(top.posted).toEqual([]);

    const { win } = frameWindow();
    (win.parent as { postMessage: unknown }).postMessage = () => {
      throw new Error('gone');
    };
    expect(() => startWorldFrame(win).onLifecycle({ kind: 'load-started', url: HOME }, null)).not.toThrow();
  });
});

describe('the page that becomes a frame', () => {
  const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

  it('the client asks its markup the same question the frame code names', () => {
    expect(read('src/main.ts')).toContain(`document.querySelector('meta[name="${WORLD_FRAME_META}"]')`);
  });

  it('the build marks the frame page with that name, and no other page', () => {
    // The build names the mark, and the page maker writes it as the one line the frame code looks for.
    expect(read('vite.config.ts')).toContain(`framedPage(html, '${WORLD_FRAME_META}', framedCss)`);
    expect(read('tooling/framed-pages.mjs')).toContain('<meta name="${mark}" content="1" />');
    expect(read('index.html')).not.toContain(`name="${WORLD_FRAME_META}"`);
    expect(read('app.html')).not.toContain(`name="${WORLD_FRAME_META}"`);
  });

  // The client's boot does not run outside a browser, so what is pinned here is how it is wired.
  it('every way of leaving a world goes through the frame, and a script is marked as no visitor\'s doing', () => {
    const main = read('src/main.ts');
    expect(main).toContain('const navigation = frame?.guard(ownNavigation) ?? ownNavigation;');
    expect(main).toContain('controllerRef = navigation;');
    expect(main).toContain('controllerRef?.navigate(url, { unasked: true })');
    // Nothing reaches the frame's own navigation except through the guard.
    expect(main.split('ownNavigation').length - 1).toBe(3);
  });

  it('a frame page whose frame code fails to load does not start as an ordinary page', () => {
    // The frame code is awaited before the engine and the session exist.
    const main = read('src/main.ts');
    const frameAt = main.indexOf("(await import('./frame/frameChunk')).startWorldFrame(window, undefined, boundFolder,");
    expect(frameAt).toBeGreaterThan(0);
    expect(frameAt).toBeLessThan(main.indexOf('await createEngine(canvas'));
    expect(frameAt).toBeLessThan(main.indexOf('const session = createWorldSession({'));
  });
});
