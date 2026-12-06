// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The page around a world frame, driven as a browser drives it: an address,
 * a frame, and the messages that frame (or anything else) posts at the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META, FRAME_ALLOW, FRAME_MESSAGES_PER_SECOND, FRESH_PER_MINUTE, WORLD_FRAME_SANDBOX } from '../../src/outer/outerCore';
import { STRINGS } from '../../src/outer/outerStrings';
import { frameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import { formatWorldUrlHash, parseWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { secretOf } from '../../src/host/portHost';

const WORLD = 'https://worlds.example/a/world.veml';
const OTHER = 'https://other.example/b/world.veml';

let page: OuterPage | undefined;
let activation: boolean | undefined;
let clock = 0;

/** The one frame address, whatever the world. */
const frameOriginOf = (_worldUrl: string): string => {
  const port = window.location.port ? `:${window.location.port}` : '';
  return `${window.location.protocol}//frames.example${port}`;
};

/**
 * `spare`: whether the page keeps a spare StraightFour; `migrate`: whether it moves old saved values from
 * StraightFour's address. Each is off unless a test is of it.
 */
function mount(o: { hash?: string; framesDomain?: string | null; spare?: boolean; migrate?: boolean } = {}): OuterPage {
  document.head.innerHTML = o.framesDomain === null ? '' : `<meta name="${FRAMES_DOMAIN_META}" content="${o.framesDomain ?? 'frames.example'}">`;
  document.body.innerHTML = '';
  window.history.replaceState(null, '', window.location.pathname + (o.hash ?? ''));
  page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: o.spare ?? false, migrate: o.migrate ?? false });
  return page;
}

const frames = (): HTMLIFrameElement[] => [...document.querySelectorAll('iframe')];
const theFrame = (): HTMLIFrameElement => {
  const all = frames();
  if (all.length !== 1) throw new Error(`expected one frame, found ${all.length}`);
  return all[0]!;
};
const worldIn = (frame: HTMLIFrameElement): string | null => parseWorldUrlHash(new URL(frame.src).hash);
const theFrameOf = (all: HTMLIFrameElement[]): HTMLIFrameElement => {
  if (all.length !== 1) throw new Error(`expected one frame, found ${all.length}`);
  return all[0]!;
};
const byId = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node;
};
/** What the bar's field holds at rest: the address as it is read, with no https in front. */
const inBar = (): string => (byId('outer-address') as HTMLInputElement).value;
/** The whole address of the place on show, as focusing the bar's field puts it there to copy or type over. */
const addressShown = (): string => {
  const box = byId('outer-address') as HTMLInputElement;
  box.dispatchEvent(new Event('focus'));
  const held = box.value;
  box.dispatchEvent(new Event('blur'));
  return held;
};

/** The origin a frame's messages arrive with: "null" for one with no rights, else its address's own. */
const originOf = (frame: HTMLIFrameElement | undefined): string =>
  !frame || !/\ballow-same-origin\b/.test(frame.getAttribute('sandbox') ?? '') ? 'null' : new URL(frame.src).origin;

/** Post `data` at the page as the browser delivers a frame's message. */
function post(data: unknown, from: { source?: Window | null; origin?: string } = {}): void {
  const frame = frames()[0];
  const source = from.source === undefined ? (frame?.contentWindow ?? null) : from.source;
  const origin = from.origin ?? originOf(frame);
  window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
}
const say = (message: FrameMessage, from?: Parameters<typeof post>[1]): void => post(frameMessage(message), from);

beforeEach(() => {
  activation = true;
  clock = 0;
});

afterEach(() => {
  page?.dispose();
  page = undefined;
});

describe('a world runs with no rights, WebVerse its host', () => {
  /** The frame's start handshake: its window says `ready` with the secret in its address; what the page posts back. */
  const handshake = (frame: HTMLIFrameElement) => {
    const sent: Array<{ message: unknown; target: string; transfer: unknown[] }> = [];
    const win = frame.contentWindow!;
    win.postMessage = ((message: unknown, target: string, transfer?: unknown[]) => void sent.push({ message, target, transfer: transfer ?? [] })) as typeof win.postMessage;
    const secret = secretOf(new URL(frame.src).hash);
    post({ type: 'ready', secret });
    return { sent, secret };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** What comes first on the port handed over: `begin`, what the page keeps and the start document. */
  const begunOn = (port: MessagePort): Promise<{ type: string; areas: Record<string, Record<string, string>>; session: Record<string, Record<string, string>>; document?: unknown }> =>
    new Promise((resolve) => {
      port.onmessage = (m) => resolve(m.data);
    });

  it('frames StraightFour with no origin of its own, a fresh secret in its address, and the world still named there', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    expect((first.getAttribute('sandbox') ?? '').split(' ').sort()).toEqual(['allow-pointer-lock', 'allow-scripts']);
    expect(first.getAttribute('allow')).toBe(FRAME_ALLOW);
    const secret = secretOf(new URL(first.src).hash);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(worldIn(first)).toBe(WORLD);
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(secretOf(new URL(theFrame().src).hash)).not.toBe(secret);
  });

  it('answers the frame’s ready at once with the world and one port, fetches the start document once, with no credentials, and sends it on the port', async () => {
    const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
    const realFetch = window.fetch;
    window.fetch = (async (url: string, init?: RequestInit) => {
      asked.push({ url: String(url), init });
      const res = new Response('<veml/>', { status: 200, headers: { 'content-type': 'application/xml' } });
      Object.defineProperty(res, 'url', { value: OTHER });
      return res;
    }) as typeof fetch;
    try {
      mount({ hash: formatWorldUrlHash(WORLD) });
      const { sent } = handshake(theFrame());
      expect(sent).toHaveLength(1);
      // Nothing of the visit by window message: the port, and the rest on it.
      expect(sent[0]!.message).toEqual({ type: 'start' });
      expect(sent[0]!.transfer).toHaveLength(1);
      const begin = await begunOn(sent[0]!.transfer[0] as MessagePort);
      expect(asked).toEqual([{ url: WORLD, init: expect.objectContaining({ credentials: 'omit', redirect: 'follow' }) }]);
      expect(begin).toMatchObject({ type: 'begin', world: WORLD, document: { url: WORLD, finalUrl: OTHER, status: 200, text: '<veml/>' } });
      expect(sent).toHaveLength(1);
      (sent[0]!.transfer[0] as MessagePort).close();
    } finally {
      window.fetch = realFetch;
    }
  });

  it('hears the frame from its own window at origin "null", and not at the address it is served from', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD }, { origin: frameOriginOf(WORLD) });
    expect(document.body.getAttribute('data-outer-state')).not.toBe('entered');
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(document.body.getAttribute('data-outer-state')).toBe('entered');
  });

  it('lets the frame go when its document is replaced: a second load is not the StraightFour it started', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    frame.dispatchEvent(new Event('load'));
    expect(frames()).toHaveLength(1);
    frame.dispatchEvent(new Event('load'));
    expect(frames()).toHaveLength(0);
  });

  it('at each start, asks migrate.html at the StraightFour address for what visitors saved there before, hidden', () => {
    mount({ hash: formatWorldUrlHash(WORLD), migrate: true });
    const migration = document.querySelector<HTMLIFrameElement>('iframe[data-migration]');
    expect(migration).not.toBeNull();
    expect(migration!.src).toBe(`${new URL(theFrameOf([...document.querySelectorAll<HTMLIFrameElement>('iframe:not([data-migration])')]).src).origin}/migrate.html`);
    expect(migration!.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    // With no StraightFour address, nothing is asked.
    page?.dispose();
    mount({ hash: formatWorldUrlHash(WORLD), framesDomain: null, migrate: true });
    expect(document.querySelector('iframe[data-migration]')).toBeNull();
  });

  it('makes a spare StraightFour once a world is entered, and a change of folder takes it, gives it the world, and makes the next', async () => {
    mount({ hash: formatWorldUrlHash(WORLD), spare: true });
    const spares = (): HTMLIFrameElement[] => [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-spare]')];
    const framed = (): HTMLIFrameElement[] => [...document.querySelectorAll<HTMLIFrameElement>('iframe:not([data-spare])')];
    // None until the world in front is in: it does not compete with it for the network.
    expect(spares()).toHaveLength(0);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(spares()).toHaveLength(1);
    const spare = spares()[0]!;
    // With no rights and a secret of its own, at the one StraightFour address, naming no world, and not shown.
    expect(spare.getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
    expect(new URL(spare.src).origin).toBe(new URL(theFrameOf(framed()).src).origin);
    expect(worldIn(spare)).toBeNull();
    const secret = secretOf(new URL(spare.src).hash);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(spare.style.display).toBe('none');
    // Its StraightFour says it is ready: it is given its port, and nothing else yet.
    const sent: Array<{ message: unknown; transfer: unknown[] }> = [];
    spare.contentWindow!.postMessage = ((message: unknown, _t: string, transfer?: unknown[]) => void sent.push({ message, transfer: transfer ?? [] })) as Window['postMessage'];
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'ready', secret }, origin: 'null', source: spare.contentWindow }));
    expect(sent).toEqual([{ message: { type: 'start' }, transfer: [expect.anything()] }]);
    const port = sent[0]!.transfer[0] as MessagePort;
    const begun = begunOn(port);
    // A change of folder: the spare is the frame now, shown, and given the world.
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(framed()).toEqual([spare]);
    expect(spare.hasAttribute('data-spare')).toBe(false);
    expect(spare.style.display).toBe('');
    expect(spare.id).toBe('outer-frame');
    expect(spares()).toHaveLength(0);
    expect((await begun) as unknown).toMatchObject({ type: 'begin', world: OTHER });
    expect(addressShown()).toBe(OTHER);
    // The next is made once that world is in.
    say({ type: 'status', state: 'entered', url: OTHER });
    expect(spares()).toHaveLength(1);
    expect(spares()[0]).not.toBe(spare);
    port.close();
  });

  it('keeps what StraightFour writes, and gives it to the next StraightFour it starts', async () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const { sent } = handshake(theFrame());
    for (let i = 0; i < 50 && sent.length === 0; i++) await settle();
    const port = sent[0]!.transfer[0] as MessagePort;
    port.postMessage({ type: 'store', lasting: true, area: 'settings', key: 'webverse:settings', value: '{"a":1}' });
    port.postMessage({ type: 'store', lasting: false, area: 'passes', key: 'webverse:sign-in:pending', value: 'x' });
    // A port's messages arrive on a later turn, sooner or later under load: wait for both writes to be kept.
    const both = () => localStorage.getItem('webverse-host:settings:webverse:settings') !== null && sessionStorage.getItem('webverse-host:passes:webverse:sign-in:pending') !== null;
    for (let i = 0; i < 200 && !both(); i++) await settle();
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const again = handshake(theFrame()).sent;
    const nextPort = again[0]!.transfer[0] as MessagePort;
    const next = await begunOn(nextPort);
    expect(next.areas.settings).toEqual({ 'webverse:settings': '{"a":1}' });
    expect(next.session.passes).toEqual({ 'webverse:sign-in:pending': 'x' });
    port.close();
    nextPort.close();
  });
});

describe('opening a world', () => {
  it('a link to the page with a world in it opens that world in a frame named for its source', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    // The world in the fragment, and after it the secret its host checks (host/portHost.ts).
    expect(frame.src.startsWith(`${frameOriginOf(WORLD)}/frame.html?bar=1${formatWorldUrlHash(WORLD)}&secret=`)).toBe(true);
    expect(frame.getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
    expect(frame.getAttribute('allow')).toBe(FRAME_ALLOW);
    expect(frame.getAttribute('sandbox')).not.toMatch(/top-navigation|popups|forms|modals/);
    expect(addressShown()).toBe(WORLD);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(inBar()).toBe('worlds.example/a/world.veml');
  });

  it('with no world named there is no frame', () => {
    mount();
    expect(frames()).toEqual([]);
    expect(document.body.getAttribute('data-outer-state')).toBe('empty');
  });

  it('typing an address opens it and puts it in the page\'s own address', () => {
    mount();
    (byId('outer-address') as HTMLInputElement).value = `  ${WORLD} `;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(worldIn(theFrame())).toBe(WORLD);
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
  });

  it('an address the page does not open is refused in words, and no frame is made for it', () => {
    mount();
    for (const bad of ['javascript:alert(1)', 'http://worlds.example/a.veml', 'https://frames.example/a.veml']) {
      (byId('outer-address') as HTMLInputElement).value = bad;
      byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      expect(frames(), bad).toEqual([]);
      expect(byId('outer-notice').textContent).not.toBe('');
      expect(byId('outer-notice').hidden).toBe(false);
    }
  });

  it('a page that names no frames domain opens nothing; the visitor is told it is not set up, and whoever set it up is told what is missing', () => {
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...said: unknown[]) => void warned.push(said.join(' '));
    try {
      mount({ hash: formatWorldUrlHash(WORLD), framesDomain: null });
    } finally {
      console.warn = warn;
    }
    expect(frames()).toEqual([]);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.noFramesDomain);
    expect(STRINGS.noFramesDomain).not.toMatch(/frames/);
    expect(warned.join('\n')).toMatch(/webverse-frames-domain/);
  });

  it('on this machine, the frame address this machine uses opens worlds as ever (the page is on a loopback host)', () => {
    mount({ hash: formatWorldUrlHash(WORLD), framesDomain: 'frame.localhost' });
    expect(new URL(theFrame().src).hostname).toBe('frame.localhost');
  });

  it("the page's own host is no frame address, on this machine as anywhere: worlds would run on the page's own origin", () => {
    mount({ hash: formatWorldUrlHash(WORLD), framesDomain: window.location.hostname });
    expect(frames()).toEqual([]);
  });

  it('the address changing under the page (Back, Forward, an edit) opens what it now names', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    window.history.replaceState(null, '', formatWorldUrlHash(OTHER));
    window.dispatchEvent(new Event('hashchange'));
    expect(worldIn(theFrame())).toBe(OTHER);
    window.history.replaceState(null, '', window.location.pathname);
    window.dispatchEvent(new Event('hashchange'));
    expect(frames()).toEqual([]);
  });
});

describe('a world asks to go to another source', () => {
  it('by a door the visitor used: the old frame is replaced by one for the new source', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();

    say({ type: 'open', url: OTHER, gesture: true });

    const after = theFrame();
    expect(after).not.toBe(before);
    expect(before.isConnected).toBe(false);
    expect(new URL(after.src).origin).toBe(frameOriginOf(OTHER));
    expect(worldIn(after)).toBe(OTHER);
    expect(parseWorldUrlHash(window.location.hash)).toBe(OTHER);
    say({ type: 'status', state: 'entered', url: OTHER });
    expect(inBar()).toBe('other.example/b/world.veml');
  });

  it('with no visitor gesture: the visitor is not moved; the page names the place and waits', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();

    say({ type: 'open', url: OTHER, gesture: false });

    expect(theFrame()).toBe(before);
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
    expect(byId('outer-ask').hidden).toBe(false);
    // The site once, in bold, and the rest of the address after it, quieter: nothing said twice.
    const where = byId('outer-ask-where');
    expect(where.textContent).toBe(`${STRINGS.askWhere('other.example')}/b/world.veml`);
    expect(where.textContent!.split('other.example')).toHaveLength(2);
    expect(where.querySelector('strong')?.textContent).toBe('other.example');
    expect(byId('outer-ask-path').textContent).toBe('/b/world.veml');
    expect(STRINGS.askWhere('other.example')).toBe('This place wants to take you to other.example');

    byId('outer-ask-go').click();

    expect(worldIn(theFrame())).toBe(OTHER);
    expect(byId('outer-ask').hidden).toBe(true);
  });

  it('and the visitor may stay', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    say({ type: 'open', url: OTHER, gesture: false });
    byId('outer-ask-stay').click();
    expect(theFrame()).toBe(before);
    expect(byId('outer-ask').hidden).toBe(true);
  });

  it('a frame claiming a gesture the browser did not see is asked about, not obeyed', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    activation = false;
    say({ type: 'open', url: OTHER, gesture: true });
    expect(theFrame()).toBe(before);
    expect(byId('outer-ask').hidden).toBe(false);
  });

  it('the question on show is not replaced by a later unasked request', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'open', url: OTHER, gesture: false });
    say({ type: 'open', url: 'https://third.example/c.veml', gesture: false });
    expect(byId('outer-ask-where').querySelector('strong')?.textContent).toBe('other.example');
    expect(byId('outer-ask-path').textContent).toBe('/b/world.veml');
    byId('outer-ask-go').click();
    expect(worldIn(theFrame())).toBe(OTHER);
  });

  it('an address the page would not open is ignored', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    for (const url of ['javascript:alert(1)', 'http://other.example/b.veml', '/relative.veml', 'https://frames.example/a.veml']) {
      say({ type: 'open', url, gesture: true });
      say({ type: 'open', url, gesture: false });
    }
    expect(theFrame()).toBe(before);
    expect(byId('outer-ask').hidden).toBe(true);
  });
});

describe('who the page listens to', () => {
  it('not another window, though it names the frame\'s origin', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    say({ type: 'open', url: OTHER, gesture: true }, { source: window });
    say({ type: 'open', url: OTHER, gesture: true }, { source: null });
    expect(theFrame()).toBe(before);
  });

  it('not the frame\'s window at an origin the page did not work out', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    // A world's frame has no rights and posts at "null"; the address it is served from is not an origin it posts at.
    for (const origin of ['https://evil.example', frameOriginOf(WORLD), new URL(OTHER).origin, 'https://sub.frames.example', window.location.origin]) {
      say({ type: 'open', url: OTHER, gesture: true }, { origin });
    }
    expect(theFrame()).toBe(before);
  });

  it('not a frame it has already replaced', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const old = theFrame();
    const oldWindow = old.contentWindow;
    const oldOrigin = new URL(old.src).origin;
    say({ type: 'open', url: OTHER, gesture: true });
    const current = theFrame();

    say({ type: 'open', url: WORLD, gesture: true }, { source: oldWindow, origin: oldOrigin });

    expect(theFrame()).toBe(current);
    expect(worldIn(current)).toBe(OTHER);
  });

  it('not anything that is not a message: the page goes on working', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    for (const data of [null, 'open', 42, [], { type: 'open', url: OTHER, gesture: true }, { worldFrame: 1, type: 'run', code: 'alert(1)' }]) post(data);
    expect(theFrame()).toBe(before);
    say({ type: 'open', url: OTHER, gesture: true });
    expect(worldIn(theFrame())).toBe(OTHER);
  });
});

describe('what a frame may change on the page', () => {
  it('another world in its folder is the frame’s own: a world reporting one elsewhere is a change of folder, and WebVerse starts a fresh StraightFour there', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    const elsewhere = 'https://worlds.example/b/next.veml';
    say({ type: 'status', state: 'entered', url: elsewhere });
    const fresh = theFrame();
    expect(fresh).not.toBe(first);
    expect(worldIn(fresh)).toBe(elsewhere);
    expect(addressShown()).toBe(elsewhere);
  });

  it(`makes at most ${FRESH_PER_MINUTE} fresh StraightFours a minute, however often a world asks, and makes them again a minute on`, () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    let made = 1;
    for (let i = 0; i < FRESH_PER_MINUTE + 10; i++) {
      const before = theFrame();
      say({ type: 'status', state: 'entered', url: `https://worlds.example/f${i}/w.veml` });
      if (theFrame() !== before) made++;
    }
    expect(made).toBe(FRESH_PER_MINUTE);
    // The visitor is told why nothing more is opening, in the page's own words.
    expect(document.body.textContent).toContain(STRINGS.tooManyPlaces);
    clock += 60_000;
    const before = theFrame();
    say({ type: 'status', state: 'entered', url: 'https://worlds.example/later/w.veml' });
    expect(theFrame()).not.toBe(before);
  });

  it('the address, to another world in its folder, once it is in it', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    const next = 'https://worlds.example/a/inner/next.veml';
    say({ type: 'status', state: 'loading', url: next });
    expect(addressShown()).toBe(WORLD);
    say({ type: 'status', state: 'entered', url: next });
    expect(addressShown()).toBe(next);
    expect(parseWorldUrlHash(window.location.hash)).toBe(next);
    expect(theFrame()).toBe(frame);
    expect(document.body.getAttribute('data-outer-state')).toBe('entered');
  });

  it('never to an address on another site', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: 'https://bank.example/login' });
    expect(addressShown()).toBe(WORLD);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(inBar()).toBe('worlds.example/a/world.veml');
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
  });

  it('the title goes in the tab\'s title, as text, and nowhere in the page', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'title', title: '<img src=x onerror=alert(1)> Harbor' });
    expect(document.title).toBe(STRINGS.tabTitle('<img src=x onerror=alert(1)> Harbor'));
    expect(byId('outer-bar').querySelector('img')).toBeNull();
    expect(byId('outer-bar').textContent).not.toContain('Harbor');
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(inBar()).toBe('worlds.example/a/world.veml');
    // A title with a site's name in it would read as the page's own word for where the visitor is.
    say({ type: 'title', title: '<img src=x onerror=alert(1)> bank.example' });
    expect(document.title).toBe(STRINGS.tabTitle('worlds.example'));
    say({ type: 'title', title: 'Harbor' });
    say({ type: 'open', url: OTHER, gesture: true });
    expect(document.title).toBe(STRINGS.tabTitle('other.example'));
  });
});

describe('a frame that floods the page', () => {
  it('is closed, the visitor is told, and nothing it says afterwards is acted on', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    const source = frame.contentWindow;
    const origin = new URL(frame.src).origin;

    for (let i = 0; i < FRAME_MESSAGES_PER_SECOND + 1; i += 1) say({ type: 'title', title: `t${i}` }, { source, origin });

    expect(frames()).toEqual([]);
    expect(byId('outer-notice').hidden).toBe(false);
    expect(byId('outer-notice').textContent).toMatch(/closed/);
    expect(document.body.getAttribute('data-outer-state')).toBe('closed');

    for (let i = 0; i < 10_000; i += 1) say({ type: 'open', url: OTHER, gesture: true }, { source, origin });
    expect(frames()).toEqual([]);
    // The address is still there to open again.
    expect(addressShown()).toBe(WORLD);
  });

  it('a frame that talks at an ordinary pace is never closed', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    for (let second = 0; second < 20; second += 1) {
      clock = second * 1000;
      for (let i = 0; i < FRAME_MESSAGES_PER_SECOND; i += 1) say({ type: 'status', state: 'loading', url: WORLD });
    }
    expect(theFrame()).toBe(frame);
  });
});

describe('a place that never starts', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is said after 20 s with a Reload, never a spinner for ever', () => {
    vi.useFakeTimers();
    mount({ hash: formatWorldUrlHash(WORLD) });
    vi.advanceTimersByTime(19_000);
    expect(document.body.textContent).not.toContain(STRINGS.didNotStart);
    vi.advanceTimersByTime(2_000);
    expect(document.body.textContent).toContain(STRINGS.didNotStart);
    const reload = [...document.querySelectorAll('button')].find((b) => b.textContent === STRINGS.reload);
    expect(reload).toBeDefined();
  });

  it('a frame that has spoken is starting, however slowly, and is not said to have failed', () => {
    vi.useFakeTimers();
    mount({ hash: formatWorldUrlHash(WORLD) });
    post({ type: 'ready', secret: secretOf(new URL(theFrame().src).hash) });
    vi.advanceTimersByTime(60_000);
    expect(document.body.textContent).not.toContain(STRINGS.didNotStart);
  });
});
