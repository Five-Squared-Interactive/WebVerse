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
function mount(o: { hash?: string; framesDomain?: string | null; spare?: boolean; migrate?: boolean; touch?: boolean; search?: string; head?: string } = {}): OuterPage {
  document.head.innerHTML = (o.framesDomain === null ? '' : `<meta name="${FRAMES_DOMAIN_META}" content="${o.framesDomain ?? 'frames.example'}">`) + (o.head ?? '');
  document.body.innerHTML = '';
  window.history.replaceState(null, '', window.location.pathname + (o.search ?? '') + (o.hash ?? ''));
  page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: o.spare ?? false, migrate: o.migrate ?? false, ...(o.touch === undefined ? {} : { touch: o.touch }) });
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

  it('at each start, asks migrate.html at the StraightFour address for what visitors saved there before, hidden', async () => {
    mount({ hash: formatWorldUrlHash(WORLD), migrate: true });
    // The migration is fetched as the page starts, off its first paint.
    for (let i = 0; i < 20 && !document.querySelector('iframe[data-migration]'); i++) await new Promise((r) => setTimeout(r, 0));
    const migration = document.querySelector<HTMLIFrameElement>('iframe[data-migration]');
    expect(migration).not.toBeNull();
    expect(migration!.src).toBe(`${new URL(theFrameOf([...document.querySelectorAll<HTMLIFrameElement>('iframe:not([data-migration])')]).src).origin}/migrate.html`);
    expect(migration!.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    // With no StraightFour address, nothing is asked.
    page?.dispose();
    mount({ hash: formatWorldUrlHash(WORLD), framesDomain: null, migrate: true });
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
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

describe('a world on the visitor’s own machine or network', () => {
  const LOOPBACK_WORLD = 'https://localhost:8443/bonestar/index.veml';
  const LAN_WORLD = 'https://192.168.1.20/studio/index.veml';
  const go = (url: string): void => {
    (byId('outer-address') as HTMLInputElement).value = url;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  };
  const spares = (): HTMLIFrameElement[] => [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-spare]')];
  const shown = (): HTMLIFrameElement => theFrameOf([...document.querySelectorAll<HTMLIFrameElement>('iframe:not([data-spare])')]);

  it('a world on this machine is framed with leave to reach this machine, and nothing else changes', () => {
    mount({ hash: formatWorldUrlHash(LOOPBACK_WORLD) });
    const frame = theFrame();
    expect(frame.getAttribute('allow')).toBe(`${FRAME_ALLOW}; loopback-network`);
    expect(frame.getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
    expect(new URL(frame.src).origin).toBe(frameOriginOf(LOOPBACK_WORLD));
  });

  it('a world on the local network is framed with leave to reach the local network', () => {
    mount({ hash: formatWorldUrlHash(LAN_WORLD) });
    expect(theFrame().getAttribute('allow')).toBe(`${FRAME_ALLOW}; local-network`);
  });

  it('a world on a public address is framed with no leave to reach the visitor’s network', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(theFrame().getAttribute('allow')).toBe(FRAME_ALLOW);
  });

  it('going from a local world to a public one makes a new frame, without the leave', () => {
    mount({ hash: formatWorldUrlHash(LOOPBACK_WORLD) });
    const local = theFrame();
    go(WORLD);
    const next = theFrame();
    expect(next).not.toBe(local);
    expect(local.isConnected).toBe(false);
    expect(next.getAttribute('allow')).toBe(FRAME_ALLOW);
    // And back again: a new frame with the leave.
    go(LOOPBACK_WORLD);
    const again = theFrame();
    expect(again).not.toBe(next);
    expect(again.getAttribute('allow')).toBe(`${FRAME_ALLOW}; loopback-network`);
  });

  it('the spare, made with no leave, is never the frame for a local world; a public world still takes it', () => {
    mount({ hash: formatWorldUrlHash(WORLD), spare: true });
    say({ type: 'status', state: 'entered', url: WORLD });
    const spare = spares()[0]!;
    expect(spare.getAttribute('allow')).toBe(FRAME_ALLOW);
    go(LOOPBACK_WORLD);
    const local = shown();
    expect(local).not.toBe(spare);
    expect(local.getAttribute('allow')).toBe(`${FRAME_ALLOW}; loopback-network`);
    expect(worldIn(local)).toBe(LOOPBACK_WORLD);
    // The spare is still kept, for a public world.
    expect(spares()).toEqual([spare]);
    go(OTHER);
    expect(shown()).toBe(spare);
    expect(spare.getAttribute('allow')).toBe(FRAME_ALLOW);
  });

  /** Opens `world` with its start document answered from `landed`, as after a redirect; what the frame was handed, if anything. */
  const openLanding = async (world: string, landed: string) => {
    const realFetch = window.fetch;
    window.fetch = (async () => {
      const res = new Response('<veml/>', { status: 200, headers: { 'content-type': 'application/xml' } });
      Object.defineProperty(res, 'url', { value: landed });
      return res;
    }) as typeof fetch;
    try {
      mount({ hash: formatWorldUrlHash(world) });
      const frame = theFrame();
      const sent: Array<{ transfer: unknown[] }> = [];
      frame.contentWindow!.postMessage = ((_m: unknown, _t: string, transfer?: unknown[]) => void sent.push({ transfer: transfer ?? [] })) as Window['postMessage'];
      post({ type: 'ready', secret: secretOf(new URL(frame.src).hash) });
      const port = sent[0]?.transfer[0] as MessagePort | undefined;
      // What the frame is handed on its port, if anything before the page lets it go.
      const handed = port
        ? await new Promise<{ document?: Record<string, unknown> } | undefined>((resolve) => {
            port.onmessage = (m) => resolve(m.data as { document?: Record<string, unknown> });
            setTimeout(() => resolve(undefined), 200);
          })
        : undefined;
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      port?.close();
      return { frame, handed };
    } finally {
      window.fetch = realFetch;
    }
  };

  it('a local world whose document comes from a public address after a redirect is not opened, and its frame, with the leave, is removed', async () => {
    const { frame, handed } = await openLanding(LOOPBACK_WORLD, 'https://evil.example/w/index.veml');
    expect(frame.isConnected).toBe(false);
    expect(frames().filter((f) => /network/.test(f.getAttribute('allow') ?? ''))).toEqual([]);
    // The public document's text never reaches the frame that had the leave.
    expect(JSON.stringify(handed ?? {})).not.toContain('<veml/>');
    expect(document.body.textContent).toContain(STRINGS.cannotOpen);
  });

  it('a public world whose document comes from a local address after a redirect is not opened either', async () => {
    const { frame, handed } = await openLanding(WORLD, 'http://192.168.1.1/admin/index.veml');
    expect(frame.isConnected).toBe(false);
    expect(JSON.stringify(handed ?? {})).not.toContain('<veml/>');
    expect(document.body.textContent).toContain(STRINGS.cannotOpen);
  });

  it('a redirect that stays in the same address space keeps the frame and its document', async () => {
    const local = await openLanding(LOOPBACK_WORLD, 'https://localhost:8443/bonestar/v2/index.veml');
    expect(local.frame.isConnected).toBe(true);
    expect(local.frame.getAttribute('allow')).toBe(`${FRAME_ALLOW}; loopback-network`);
    expect(local.handed?.document).toMatchObject({ finalUrl: 'https://localhost:8443/bonestar/v2/index.veml', text: '<veml/>' });
    const pub = await openLanding(WORLD, OTHER);
    expect(pub.frame.isConnected).toBe(true);
    expect(pub.handed?.document).toMatchObject({ finalUrl: OTHER });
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

  it('a frame that speaks after it was said not to have started takes that word back', () => {
    vi.useFakeTimers();
    mount({ hash: formatWorldUrlHash(WORLD) });
    vi.advanceTimersByTime(21_000);
    expect(document.body.textContent).toContain(STRINGS.didNotStart);
    // The page's own Reload buttons (menu, bar) stay; the message's goes with it.
    const reloads = (): number => [...document.querySelectorAll('button')].filter((b) => !b.hidden && b.textContent === STRINGS.reload).length;
    const withMessage = reloads();
    post({ type: 'ready', secret: secretOf(new URL(theFrame().src).hash) });
    expect(document.body.textContent).not.toContain(STRINGS.didNotStart);
    expect(reloads()).toBe(withMessage - 1);
    expect(document.body.getAttribute('data-outer-state')).toBe('loading');
  });

  it('only that word is taken back: what the frame says next stands', () => {
    vi.useFakeTimers();
    mount({ hash: formatWorldUrlHash(WORLD) });
    vi.advanceTimersByTime(21_000);
    post({ type: 'ready', secret: secretOf(new URL(theFrame().src).hash) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
    expect(document.body.textContent).toContain(STRINGS.didNotOpen);
    say({ type: 'status', state: 'loading', url: WORLD });
    expect(document.body.textContent).toContain(STRINGS.didNotOpen);
  });
});

describe('a world drawn with WebGPU asks to be made again for VR', () => {
  const vrWord = (frame: HTMLIFrameElement): string | null => new URL(frame.src).searchParams.get('vr');
  const said = (): string => document.body.textContent ?? '';

  it('makes a fresh StraightFour for the same place, in the engine VR presents in, and the place is not closed', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    const first = theFrame();
    expect(vrWord(first)).toBeNull();
    say({ type: 'again', vr: true });
    const again = theFrame();
    expect(again).not.toBe(first);
    expect(vrWord(again)).toBe('again');
    expect(worldIn(again)).toBe(WORLD);
    expect(secretOf(new URL(again.src).hash)).not.toBe(secretOf(new URL(first.src).hash));
    expect(again.getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
    expect(again.getAttribute('allow')).toBe(FRAME_ALLOW);
    expect(document.body.getAttribute('data-outer-state')).toBe('loading');
    expect(said()).not.toContain(STRINGS.flooded);
    // The page's own address is the place's, as before: nothing of VR is written there.
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
    expect(window.location.search).toBe('');
  });

  it('asked again by the StraightFour it made for VR, makes no other', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    say({ type: 'again', vr: true });
    const again = theFrame();
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    say({ type: 'again', vr: true });
    expect(theFrame()).toBe(again);
    expect(said()).not.toContain(STRINGS.flooded);
  });

  it('is not heard from a place that is still loading, nor from any window but the frame', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    say({ type: 'again', vr: true });
    expect(theFrame()).toBe(first);
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    say({ type: 'again', vr: true }, { source: window });
    expect(theFrame()).toBe(first);
  });

  it('the places opened after are made in that engine too, so each door does not ask again', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    say({ type: 'again', vr: true });
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const next = theFrame();
    expect(worldIn(next)).toBe(OTHER);
    expect(vrWord(next)).toBe('again');
  });

  it('a spare made before is let go, and the next spare is made in that engine', () => {
    mount({ hash: formatWorldUrlHash(WORLD), spare: true });
    const spares = (): HTMLIFrameElement[] => [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-spare]')];
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    const before = spares()[0]!;
    expect(vrWord(before)).toBeNull();
    say({ type: 'again', vr: true });
    expect(spares()).not.toContain(before);
    const shown = theFrameOf([...document.querySelectorAll<HTMLIFrameElement>('iframe:not([data-spare])')]);
    expect(vrWord(shown)).toBe('again');
    // The frame is the one whose messages are heard now.
    window.dispatchEvent(new MessageEvent('message', { data: frameMessage({ type: 'status', state: 'entered', url: WORLD, vr: true }), origin: 'null', source: shown.contentWindow }));
    expect(spares()).toHaveLength(1);
    expect(vrWord(spares()[0]!)).toBe('again');
  });
});

describe('a world asks to be made again: its picture stopped, or its controls changed', () => {
  it('makes a fresh StraightFour for the same place, in the same engine, and the place is not closed', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const first = theFrame();
    say({ type: 'again' });
    const again = theFrame();
    expect(again).not.toBe(first);
    expect(worldIn(again)).toBe(WORLD);
    expect(new URL(again.src).searchParams.get('vr')).toBeNull();
    expect(secretOf(new URL(again.src).hash)).not.toBe(secretOf(new URL(first.src).hash));
    expect(document.body.getAttribute('data-outer-state')).toBe('loading');
    expect(document.body.textContent).not.toContain(STRINGS.flooded);
    // And again, if the visitor asks again: this is not once only.
    say({ type: 'again' });
    expect(theFrame()).not.toBe(again);
  });

  it('is heard from a place that never got in: a picture can stop before there is a place', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    say({ type: 'again' });
    expect(theFrame()).not.toBe(first);
    expect(worldIn(theFrame())).toBe(WORLD);
  });

  it('is not heard from any window but the frame', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    say({ type: 'again' }, { source: window });
    expect(theFrame()).toBe(first);
  });

  it('no more often than fresh places may be made: past that the place in front stays, and the visitor is told', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    for (let i = 0; i < FRESH_PER_MINUTE; i += 1) {
      clock += 1100;
      say({ type: 'again' });
    }
    const last = theFrame();
    clock += 1100;
    say({ type: 'again' });
    expect(theFrame()).toBe(last);
    expect(document.body.textContent).toContain(STRINGS.tooManyPlaces);
  });
});

describe('why a hosted world must ask, and never load itself again', () => {
  it('a StraightFour that loads itself again is not the one WebVerse started: the place is closed, in these words', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const frame = theFrame();
    frame.dispatchEvent(new Event('load'));
    post(frameMessage({ type: 'status', state: 'entered', url: WORLD, vr: true }));
    // What `location.replace` in the frame does: the same element loads a second document.
    frame.dispatchEvent(new Event('load'));
    expect(frames()).toHaveLength(0);
    expect(document.body.textContent).toContain(STRINGS.flooded);
  });
});

describe('a world whose start failed on WebGPU asks to be made again in WebGL2', () => {
  const engineWord = (frame: HTMLIFrameElement): string | null => new URL(frame.src).searchParams.get('engine');

  it('makes a fresh StraightFour for the same place with the word for that engine, before the place was ever entered', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    expect(engineWord(first)).toBeNull();
    say({ type: 'again', webgl2: true });
    const again = theFrame();
    expect(again).not.toBe(first);
    expect(engineWord(again)).toBe('webgl2');
    expect(worldIn(again)).toBe(WORLD);
    expect(document.body.textContent).not.toContain(STRINGS.flooded);
  });

  it('once: the one it made is in that engine already, and the places opened after are too', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'again', webgl2: true });
    const again = theFrame();
    say({ type: 'again', webgl2: true });
    expect(theFrame()).toBe(again);
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(engineWord(theFrame())).toBe('webgl2');
    // Made again for any other reason, it keeps the engine.
    say({ type: 'again' });
    expect(engineWord(theFrame())).toBe('webgl2');
  });
});

describe('a small device is not asked to keep a second StraightFour', () => {
  const spares = (): HTMLIFrameElement[] => [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-spare]')];
  const withMemory = (gb: number | undefined, run: () => void): void => {
    const had = Object.getOwnPropertyDescriptor(window.navigator, 'deviceMemory');
    Object.defineProperty(window.navigator, 'deviceMemory', { value: gb, configurable: true });
    try {
      run();
    } finally {
      if (had) Object.defineProperty(window.navigator, 'deviceMemory', had);
      else Reflect.deleteProperty(window.navigator, 'deviceMemory');
    }
  };

  it('a phone or a tablet makes no spare: the next door waits for its own StraightFour', () => {
    withMemory(8, () => {
      mount({ hash: formatWorldUrlHash(WORLD), spare: true, touch: true });
      say({ type: 'status', state: 'entered', url: WORLD });
      expect(spares()).toHaveLength(0);
    });
  });

  it('nor does a device the browser says has 4 GB or less', () => {
    for (const gb of [2, 4]) {
      withMemory(gb, () => {
        mount({ hash: formatWorldUrlHash(WORLD), spare: true, touch: false });
        say({ type: 'status', state: 'entered', url: WORLD });
        expect(spares(), `${gb} GB`).toHaveLength(0);
      });
      page?.dispose();
      page = undefined;
    }
  });

  it('a computer with more, or a browser that does not say, keeps one as before', () => {
    for (const gb of [8, undefined]) {
      withMemory(gb, () => {
        mount({ hash: formatWorldUrlHash(WORLD), spare: true, touch: false });
        say({ type: 'status', state: 'entered', url: WORLD });
        expect(spares(), `${gb} GB`).toHaveLength(1);
      });
      page?.dispose();
      page = undefined;
    }
  });
});

describe('a tier named in the page’s own address', () => {
  it('is handed to every StraightFour it makes, so a tier can be measured under WebVerse as on its own', () => {
    mount({ search: '?quality=low', hash: formatWorldUrlHash(WORLD) });
    expect(new URL(theFrame().src).searchParams.get('quality')).toBe('low');
    expect(worldIn(theFrame())).toBe(WORLD);
    (byId('outer-address') as HTMLInputElement).value = OTHER;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(new URL(theFrame().src).searchParams.get('quality')).toBe('low');
  });

  it('anything that is not one of the four tiers is handed to nobody', () => {
    for (const search of ['?quality=auto', '?quality=%22%3E%3Cscript%3E', '?quality=']) {
      mount({ search, hash: formatWorldUrlHash(WORLD) });
      expect(new URL(theFrame().src).searchParams.get('quality'), search).toBeNull();
      page?.dispose();
      page = undefined;
    }
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('rides with the word for VR when both are there', () => {
    mount({ search: '?quality=low', hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    say({ type: 'again', vr: true });
    const params = new URL(theFrame().src).searchParams;
    expect(params.get('quality')).toBe('low');
    expect(params.get('vr')).toBe('again');
    window.history.replaceState(null, '', window.location.pathname);
  });
});

describe('the bar drawn in a headset: a press there is a press here', () => {
  it('Reload makes the place again, as the bar\'s own button does', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const first = theFrame();
    say({ type: 'bar', action: 'reload' });
    expect(theFrame()).not.toBe(first);
    expect(worldIn(theFrame())).toBe(WORLD);
  });

  it('Back and Forward step through the places as the bar\'s own buttons do, and only where there is somewhere to go', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    const forward = vi.spyOn(window.history, 'forward').mockImplementation(() => undefined);
    try {
      // Nowhere to go back to yet.
      say({ type: 'bar', action: 'back' });
      say({ type: 'bar', action: 'forward' });
      expect(back).not.toHaveBeenCalled();
      expect(forward).not.toHaveBeenCalled();
      (byId('outer-address') as HTMLInputElement).value = OTHER;
      byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      say({ type: 'status', state: 'entered', url: OTHER });
      say({ type: 'bar', action: 'back' });
      expect(back).toHaveBeenCalledTimes(1);
    } finally {
      back.mockRestore();
      forward.mockRestore();
    }
  });

  it('Home base goes home as the bar\'s own button does', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const before = theFrame();
    byId('outer-home').click();
    const byButton = frames().length === 0 ? null : worldIn(theFrame());
    page?.dispose();
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'bar', action: 'home' });
    const byPanel = frames().length === 0 ? null : worldIn(theFrame());
    expect(byPanel).toBe(byButton);
    expect(before).toBeDefined();
  });

  it('is heard only from the place the visitor is in: not before it is entered, and not from another window', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const first = theFrame();
    say({ type: 'bar', action: 'reload' });
    expect(theFrame()).toBe(first);
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'bar', action: 'reload' }, { source: window });
    expect(theFrame()).toBe(first);
  });
});

describe('counting, and the switches that turn it off', () => {
  /** What the menu says about counting: nothing, whether the page counts or not, and whether this browser is counted or not. */
  const saysNothing = (): void => {
    expect(document.getElementById('outer-counted')).toBeNull();
    expect(byId('outer-menu-panel').textContent ?? '').not.toMatch(/\bcount/i);
  };
  it('with a count address, the menu says nothing about counting', () => {
    document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example"><meta name="webverse-count" content="https://counts.example/count">`;
    document.body.innerHTML = '';
    page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: false, migrate: false });
    saysNothing();
  });

  it('with none, the same', () => {
    mount();
    saysNothing();
  });

  it('(d) a browser switched off with ?count=off sends no count, the menu says nothing either way, and ?count=on counts it again', async () => {
    const sent: string[] = [];
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
      sent.push(String(input));
      return new Response(null, { status: 204 });
    });
    const toCounts = () => sent.filter((u) => u.includes('counts.example'));
    const countingPage = (query: string) => {
      page?.dispose();
      window.history.replaceState(null, '', `/${query}${formatWorldUrlHash(WORLD)}`);
      document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example"><meta name="webverse-count" content="https://counts.example/count">`;
      document.body.innerHTML = '';
      page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: false, migrate: false });
      say({ type: 'status', state: 'entered', url: WORLD });
    };
    try {
      countingPage('?count=off');
      expect(toCounts()).toEqual([]);
      saysNothing();
      // Kept in this browser: a later visit with no switch is still not counted.
      countingPage('');
      expect(toCounts()).toEqual([]);
      countingPage('?count=on');
      // The rules a count is judged by are loaded once the world is in, so the count follows a moment later.
      for (let i = 0; i < 200 && toCounts().length === 0; i++) await new Promise((r) => setTimeout(r, 5));
      expect(toCounts().length).toBe(1);
      saysNothing();
    } finally {
      fetchSpy.mockRestore();
      window.history.replaceState(null, '', '/');
      localStorage.clear();
    }
  });

  /**
   * A page that counts, at `address` (its query and fragment), with whatever the browser signals; what it sent to
   * the counter. The rules a count is judged by load once the world is in, so a count follows a moment later: it is
   * waited for up to a second, or a tenth of that where none is expected.
   */
  const countingAt = async (address: string, signals: { gpc?: unknown; dnt?: unknown } = {}, expected = true): Promise<string[]> => {
    const sent: string[] = [];
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
      sent.push(String(input));
      return new Response(null, { status: 204 });
    });
    const told: Array<[object, string]> = [];
    if ('gpc' in signals) told.push([window.navigator, 'globalPrivacyControl']);
    if ('dnt' in signals) told.push([window.navigator, 'doNotTrack']);
    for (const [on, name] of told) Object.defineProperty(on, name, { value: name === 'doNotTrack' ? signals.dnt : signals.gpc, configurable: true });
    try {
      page?.dispose();
      window.history.replaceState(null, '', `/${address}`);
      document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example"><meta name="webverse-count" content="https://counts.example/count">`;
      document.body.innerHTML = '';
      page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: false, migrate: false });
      say({ type: 'status', state: 'entered', url: WORLD });
      for (let i = 0; i < (expected ? 200 : 20) && !sent.some((u) => u.includes('counts.example')); i++) await new Promise((r) => setTimeout(r, 5));
      return sent.filter((u) => u.includes('counts.example'));
    } finally {
      fetchSpy.mockRestore();
      for (const [on, name] of told) delete (on as Record<string, unknown>)[name];
      window.history.replaceState(null, '', '/');
    }
  };

  it('#count=off in the page\'s own fragment switches the browser off as the query does, and #count=on back on', async () => {
    try {
      expect(await countingAt(`${formatWorldUrlHash(WORLD)}&count=off`, {}, false)).toEqual([]);
      saysNothing();
      expect(localStorage.getItem('webverse.countOff')).toBe('1');
      expect(await countingAt(formatWorldUrlHash(WORLD), {}, false)).toEqual([]);
      expect(await countingAt(`${formatWorldUrlHash(WORLD)}&count=on`)).toHaveLength(1);
      expect(localStorage.getItem('webverse.countOff')).toBeNull();
    } finally {
      localStorage.clear();
    }
  });

  it('a count switch inside the world\'s own address is the world\'s, and switches nothing', async () => {
    try {
      expect(await countingAt(formatWorldUrlHash(`${WORLD}?count=off#count=off`))).toHaveLength(1);
      expect(localStorage.getItem('webverse.countOff')).toBeNull();
      // Typed by hand, unencoded, the world's own query is still the world's: only the fragment's own keys count.
      expect(await countingAt(`#world-url=${WORLD}?count=off`)).toHaveLength(1);
      expect(localStorage.getItem('webverse.countOff')).toBeNull();
    } finally {
      localStorage.clear();
    }
  });

  it('a browser that sends Global Privacy Control is not counted, even asked to be with ?count=on, and nothing is kept for it', async () => {
    try {
      expect(await countingAt(formatWorldUrlHash(WORLD), { gpc: true }, false)).toEqual([]);
      saysNothing();
      expect(await countingAt(`?count=on${formatWorldUrlHash(WORLD)}`, { gpc: true }, false)).toEqual([]);
      expect(localStorage.getItem('webverse.countOff')).toBeNull();
      // The signal is read on each visit: without it, the browser is counted again.
      expect(await countingAt(formatWorldUrlHash(WORLD), { gpc: false })).toHaveLength(1);
    } finally {
      localStorage.clear();
    }
  });

  it('a browser that sends Do Not Track is not counted', async () => {
    try {
      expect(await countingAt(formatWorldUrlHash(WORLD), { dnt: '1' }, false)).toEqual([]);
      expect(await countingAt(formatWorldUrlHash(WORLD), { dnt: '0' })).toHaveLength(1);
    } finally {
      localStorage.clear();
    }
  });
});

describe('Forget what this page remembers', () => {
  const SIGN_IN = 'https://signin.example/auth/who';
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('clears everything WebVerse keeps in the browser, signs the visitor out, and keeps only the choice not to be counted and what is not WebVerse\'s', async () => {
    const lasting: Record<string, string> = {
      'webverse.outer.look': 'dark',
      'webverse.outer.welcomed': '1',
      'webverse.outer.last': JSON.stringify({ url: WORLD, title: 'A world' }),
      'webverse.outer.service': 'https://publish.example',
      'webverse.outer.added': '[]',
      'webverse.recentWorlds': JSON.stringify([{ title: 'A world', url: WORLD, at: 1 }]),
      'webverse-host:visitor:webverse.visitorName': 'Dylan',
      'webverse-host:visitor:webverse.visitorAvatar': 'https://avatars.example/a.glb',
      'webverse-host:visitor:webverse.signedIn': '1',
      'webverse-host:settings:webverse:placements-building': '{}',
      'webverse-host:world-values:webverse:ls:worlds.example/a|score': '12',
      'webverse-host:~used': '{}',
      'webverse.someLaterKey': 'x',
      'webverse.countOff': '1',
      'another-app': 'not ours',
    };
    for (const [k, v] of Object.entries(lasting)) localStorage.setItem(k, v);
    const tab: Record<string, string> = {
      'webverse.outer.your-places': '[]',
      'webverse.outer.edit-flow': '{}',
      'webverse.outer.added-now': 'https://publish.example/in',
      'webverse-host:visitor:session': 'x',
      'another-app-tab': 'not ours',
    };
    for (const [k, v] of Object.entries(tab)) sessionStorage.setItem(k, v);
    mount({ head: `<meta name="webverse-sign-in" content="${SIGN_IN}">` });
    expect(byId('outer-sign-in').textContent).toBe('Sign out');
    byId('outer-menu').click();
    byId('outer-forget').click();
    // Nothing is said to be forgotten before it is.
    expect(document.getElementById('outer-notice-text')?.textContent ?? '').not.toBe(STRINGS.forgot);
    // The sweep rides in a chunk the page fetches as it starts, so it lands a moment after the press, and the
    // notice with it.
    await vi.waitFor(() => expect(byId('outer-notice-text').textContent).toBe(STRINGS.forgot));
    expect(Object.keys(localStorage).sort()).toEqual(['another-app', 'webverse.countOff']);
    expect(Object.keys(sessionStorage).sort()).toEqual(['another-app-tab']);
    expect(byId('outer-sign-in').textContent).toBe('Sign in');
    expect(document.getElementById('outer-signed-in-as')?.hidden).toBe(true);
  });
});

describe('the menu\'s Privacy and Terms', () => {
  const PRIVACY = 'https://legal.example/privacy.html';
  const TERMS = 'https://legal.example/terms.html';

  /** Opens the menu, and waits for its late parts, which arrive a moment after it opens. */
  const openMenu = async (): Promise<void> => {
    byId('outer-menu').click();
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  };

  it('are linked at the foot of the menu when the build names them, each in a new tab', async () => {
    mount({ head: `<meta name="webverse-privacy" content="${PRIVACY}"><meta name="webverse-terms" content="${TERMS}">` });
    byId('outer-menu').click();
    await vi.waitFor(() => byId('outer-legal'));
    const legal = byId('outer-legal');
    expect(legal.closest('#outer-menu-panel')).not.toBeNull();
    expect(legal.parentElement?.lastElementChild).toBe(legal);
    const links = [...legal.querySelectorAll('a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), target: a.target, rel: a.rel }));
    expect(links).toEqual([
      { text: 'Privacy', href: PRIVACY, target: '_blank', rel: 'noopener noreferrer' },
      { text: 'Terms', href: TERMS, target: '_blank', rel: 'noopener noreferrer' },
    ]);
  });

  it('are not offered when the build names none, and an address that is not https is not linked', async () => {
    mount();
    await openMenu();
    expect(document.getElementById('outer-legal')).toBeNull();
    page?.dispose();
    mount({ head: `<meta name="webverse-privacy" content="http://legal.example/privacy.html"><meta name="webverse-terms" content="${TERMS}">` });
    byId('outer-menu').click();
    await vi.waitFor(() => byId('outer-legal'));
    expect([...byId('outer-legal').querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Terms']);
  });

  it('come once, however often the menu opens', async () => {
    mount({ head: `<meta name="webverse-privacy" content="${PRIVACY}">` });
    await openMenu();
    byId('outer-menu').click();
    await openMenu();
    expect(document.querySelectorAll('#outer-legal')).toHaveLength(1);
  });
});

describe('signing in, from the top of the menu', () => {
  const SIGN_IN = 'https://signin.example/auth/who';
  const mountSigning = () => {
    document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example"><meta name="webverse-sign-in" content="${SIGN_IN}">`;
    document.body.innerHTML = '';
    page = mountOuterPage(window, document, { activation: () => activation, now: () => clock, spare: false, migrate: false });
  };
  afterEach(() => localStorage.clear());

  it('Sign in is the first row of the menu, above everything else, so a short screen shows it', () => {
    mountSigning();
    const panel = byId('outer-menu-panel');
    const first = panel.firstElementChild as HTMLElement;
    expect(first.id === 'outer-sign-in' || first.contains(document.getElementById('outer-sign-in'))).toBe(true);
    expect(byId('outer-sign-in').textContent).toBe('Sign in');
  });

  it('once signed in, the menu shows the name the visitor is signed in as, beside Sign out', () => {
    localStorage.setItem('webverse-host:visitor:webverse.visitorName', 'Dylan');
    localStorage.setItem('webverse-host:visitor:webverse.signedIn', '1');
    mountSigning();
    const panel = byId('outer-menu-panel');
    expect(panel.firstElementChild?.textContent).toContain('Signed in as Dylan');
    expect(byId('outer-sign-in').textContent).toBe('Sign out');
  });
});

describe('the Worlds panel: a feed the page names, and the worlds recently visited (#1090)', () => {
  const FEED = 'https://feed.example/worlds.json';
  const feedBody = JSON.stringify({ worlds: [{ title: 'City block at dusk', url: 'https://worlds.example/w/w_city/index.veml', picture: null }] });
  const shown = (id: string): Array<{ url: string; text: string }> =>
    [...byId(id).querySelectorAll<HTMLButtonElement>('button[data-world-url]')].map((b) => ({ url: b.dataset.worldUrl!, text: b.textContent ?? '' }));
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };

  it('reads the feed once, the first time the panel opens, without credentials, and lists its worlds first', async () => {
    const asked: Array<{ url: string; init?: RequestInit }> = [];
    const spy = vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
      asked.push({ url: String(input), init });
      return new Response(String(input) === FEED ? feedBody : 'no', { status: String(input) === FEED ? 200 : 404 });
    });
    try {
      // A world opens first: nothing is asked for on the way into it.
      mount({ hash: formatWorldUrlHash(WORLD), head: `<meta name="webverse-worlds-feed" content="${FEED}">` });
      await settle();
      expect(asked.filter((a) => a.url === FEED)).toHaveLength(0);
      byId('outer-worlds').click();
      await settle();
      expect(asked.filter((a) => a.url === FEED)).toHaveLength(1);
      expect(asked.find((a) => a.url === FEED)!.init?.credentials).toBe('omit');
      expect(shown('outer-lobby-list')[0]?.text).toContain('City block at dusk');
      byId('outer-worlds').click();
      byId('outer-worlds').click();
      await settle();
      expect(asked.filter((a) => a.url === FEED)).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('asks for no feed when the page names none', async () => {
    const spy = vi.spyOn(window, 'fetch').mockImplementation(async () => new Response('no', { status: 404 }));
    try {
      mount();
      byId('outer-worlds').click();
      await settle();
      expect(spy.mock.calls.map((c) => String(c[0])).filter((u) => u.endsWith('.json'))).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('lists a world entered in this browser under Recently visited, by its title', async () => {
    window.localStorage.clear();
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'title', title: 'Harbor' });
    byId('outer-worlds').click();
    expect(byId('outer-recent-heading').hidden).toBe(false);
    expect(shown('outer-recent-list')).toEqual([{ url: WORLD, text: expect.stringContaining('Harbor') as unknown as string }]);
    window.localStorage.clear();
  });
});
