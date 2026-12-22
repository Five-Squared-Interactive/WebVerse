// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The decisions of the page around a world frame: where a world's frame
 * lives, which messages it listens to, and when a world may move the visitor.
 */
import { describe, expect, it } from 'vitest';
import {
  FRAME_ALLOW,
  FRAME_MESSAGES_PER_SECOND,
  FRAME_SANDBOX,
  addressSpaceOf,
  createFrameChannel,
  frameAllowFor,
  decideOpen,
  parseFramesDomain,
  placeLink,
  placeWorld,
  shownTitle,
  showsLookCue,
  trueAddress,
  type FramesDomain,
  type PageAddress,
  type WorldPlace,
} from '../../src/outer/outerCore';
import { frameMessage } from '../../src/frame/frameMessages';
import { messageLimiter } from '../../src/scene/htmlMessageLimit';

const SITE: PageAddress = { protocol: 'https:', port: '', href: 'https://site.example/app.html' };
const LOCAL: PageAddress = { protocol: 'http:', port: '4173', href: 'http://localhost:4173/app.html' };
const FRAMES: FramesDomain = { host: 'frames.example', port: '', path: '/' };
const LOCAL_FRAMES: FramesDomain = { host: 'frame.localhost', port: '', path: '/' };
const WORLD = 'https://worlds.example/a/world.veml';

const placed = (input: string, page = SITE, frames = FRAMES): WorldPlace => {
  const place = placeWorld(input, page, frames);
  if ('refused' in place) throw new Error(`refused: ${place.refused}`);
  return place;
};
const refused = (input: string, page = SITE, frames = FRAMES): string => {
  const place = placeWorld(input, page, frames);
  if (!('refused' in place)) throw new Error(`placed: ${place.frameUrl}`);
  return place.refused;
};

describe('the frame an outer page gives a world', () => {
  it('is sandboxed with its own origin and pointer lock, and nothing that reaches the page around it', () => {
    expect(FRAME_SANDBOX.split(' ').sort()).toEqual(['allow-pointer-lock', 'allow-same-origin', 'allow-scripts']);
    expect(FRAME_ALLOW).toBe('fullscreen; gamepad; xr-spatial-tracking');
  });
});

describe('addressSpaceOf: whether a world’s host is on the visitor’s own machine or network', () => {
  const space = (url: string) => addressSpaceOf(new URL(url).hostname);

  it('reads this machine’s names and loopback addresses as loopback', () => {
    for (const url of [
      'https://localhost/w/index.veml',
      'https://localhost:8443/w/index.veml',
      'https://LOCALHOST./w/',
      'https://bonestar.localhost/',
      'https://127.0.0.1/',
      'https://127.4.5.6:9000/',
      'https://[::1]/',
      'https://[::ffff:127.0.0.1]/',
      // The address parser reads these forms of 127.0.0.1 as 127.0.0.1.
      'https://2130706433/',
      'https://0x7f.1/',
    ]) expect(space(url), url).toBe('loopback');
  });

  it('reads private, link-local and .local hosts as the local network', () => {
    for (const url of [
      'https://10.0.0.5/',
      'https://10.255.255.255/',
      'https://172.16.0.1/',
      'https://172.31.255.254/',
      'https://192.168.1.20:8443/',
      'https://169.254.10.10/',
      'https://printer.local/',
      'https://studio.local./',
      'https://[fc00::1]/',
      'https://[fd12:3456:789a::1]/',
      'https://[fe80::1]/',
      'https://[febf::1]/',
      'https://[::ffff:192.168.0.9]/',
    ]) expect(space(url), url).toBe('local');
  });

  it('reads every other host as public', () => {
    for (const url of [
      'https://worlds.example/',
      'https://webverse.fivesqd.com/',
      'https://8.8.8.8/',
      'https://172.15.0.1/',
      'https://172.32.0.1/',
      'https://192.169.0.1/',
      'https://11.0.0.1/',
      'https://128.0.0.1/',
      'https://169.255.0.1/',
      'https://[2001:db8::1]/',
      'https://[fec0::1]/',
      'https://[fe7f::1]/',
      'https://[::ffff:8.8.8.8]/',
      'https://[::]/',
      'https://0.0.0.0/',
      // Names that only look local.
      'https://localhost.example/',
      'https://notlocalhost/',
      'https://local/',
      'https://evil.local.example/',
      'https://10.0.0.1.example/',
      'https://intranet/',
    ]) expect(space(url), url).toBeNull();
  });
});

describe('frameAllowFor: what the frame for a world is allowed of the device', () => {
  it('a world on a public address gets the frame’s usual permissions and nothing of the visitor’s network', () => {
    for (const url of [WORLD, 'https://8.8.8.8/w.veml', 'https://localhost.example/w.veml']) {
      expect(frameAllowFor(url), url).toBe(FRAME_ALLOW);
      expect(frameAllowFor(url), url).not.toMatch(/network/);
    }
  });

  it('a world on this machine is also allowed to reach this machine, and only that', () => {
    for (const url of ['https://localhost:8443/bonestar/index.veml', 'http://127.0.0.1:4173/w.veml', 'https://[::1]/w.veml']) {
      expect(frameAllowFor(url), url).toBe(`${FRAME_ALLOW}; loopback-network`);
    }
  });

  it('a world on the local network is also allowed to reach the local network, and only that', () => {
    for (const url of ['https://192.168.1.20/w.veml', 'https://studio.local/w.veml', 'https://[fd00::2]/w.veml']) {
      expect(frameAllowFor(url), url).toBe(`${FRAME_ALLOW}; local-network`);
    }
  });

  it('never grants the combined name, which would give a world both spaces at once', () => {
    for (const url of ['https://localhost/', 'https://10.0.0.1/', WORLD]) expect(frameAllowFor(url)).not.toMatch(/local-network-access/);
  });

  it('an address that does not parse gets nothing extra', () => {
    expect(frameAllowFor('not an address')).toBe(FRAME_ALLOW);
    expect(frameAllowFor('')).toBe(FRAME_ALLOW);
  });
});

describe('parseFramesDomain', () => {
  it('reads a domain, with a port or a folder when the host page names one', () => {
    expect(parseFramesDomain('frames.example')).toEqual({ host: 'frames.example', port: '', path: '/' });
    expect(parseFramesDomain(' Frames.Example ')).toEqual({ host: 'frames.example', port: '', path: '/' });
    expect(parseFramesDomain('localhost:4173')).toEqual({ host: 'localhost', port: '4173', path: '/' });
    expect(parseFramesDomain('frames.example/client')).toEqual({ host: 'frames.example', port: '', path: '/client/' });
    expect(parseFramesDomain('frames.example/client/')).toEqual({ host: 'frames.example', port: '', path: '/client/' });
  });

  it('is null for anything that is not a plain domain', () => {
    for (const content of [null, undefined, '', '   ', 'https://frames.example', '*.frames.example', 'user@frames.example', 'frames.example?x=1', 'frames.example#x', 'frames example', '127.0.0.1', '[::1]', 'frames.example:port', '.', `${'a'.repeat(250)}.example`]) {
      expect(parseFramesDomain(content), String(content)).toBeNull();
    }
  });
});

describe('placeWorld', () => {
  it('puts a world in the frame at the one frame address, with the address handed over in the fragment', () => {
    const place = placed(WORLD);
    expect(place).toEqual({
      url: WORLD,
      source: 'https://worlds.example',
      frameOrigin: 'https://frames.example',
      // `bar=1`: the page with the bar wraps this frame (its Menu has the way into the client's own settings).
      frameUrl: `https://frames.example/frame.html?bar=1#world-url=${encodeURIComponent(WORLD)}`,
    });
  });

  it('every world is framed at the same address, whatever its source; the source is told apart by the address handed over', () => {
    const sources = ['https://worlds.example/b.veml', 'https://worlds.example:8443/a.veml', 'https://sub.worlds.example/a.veml', 'https://a.b-c/w.veml', 'https://a-b.c/w.veml'];
    for (const other of sources) {
      expect(placed(other).frameOrigin).toBe(placed(WORLD).frameOrigin);
      expect(new URL(placed(other).frameUrl).hostname).toBe('frames.example');
    }
    expect(new Set(sources.map((s) => placed(s).source)).size).toBe(5);
    expect(new Set(sources.map((s) => placed(s).frameUrl)).size).toBe(5);
  });

  it("uses the outer page's scheme and port unless the frame address names a port, and its folder", () => {
    expect(placed('/fixtures/a.veml', LOCAL, LOCAL_FRAMES).frameUrl).toBe(
      `http://frame.localhost:4173/frame.html?bar=1#world-url=${encodeURIComponent('http://localhost:4173/fixtures/a.veml')}`,
    );
    expect(placed(WORLD, SITE, { host: 'frames.example', port: '8443', path: '/client/' }).frameUrl).toBe(
      `https://frames.example:8443/client/frame.html?bar=1#world-url=${encodeURIComponent(WORLD)}`,
    );
  });

  it("keeps the world's own query and fragment inside the handed-over address", () => {
    const url = 'https://worlds.example/p.veml?seed=1&x=%20#at=1,2';
    const place = placed(url);
    expect(new URLSearchParams(new URL(place.frameUrl).hash.slice(1)).get('world-url')).toBe(url);
  });

  it('opens plain http only on this machine', () => {
    expect(refused('http://worlds.example/a.veml')).toMatch(/https/);
    for (const local of ['http://localhost:8080/a.veml', 'http://127.0.0.1:4173/a.veml', 'http://dev.localhost/a.veml', 'http://[::1]:8000/a.veml']) {
      expect('refused' in placeWorld(local, LOCAL, LOCAL_FRAMES), local).toBe(false);
    }
  });

  it('refuses what is not a web address, and says so', () => {
    for (const input of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'blob:https://site.example/1', 'file:///c:/w.veml', 'about:blank', 'ftp://worlds.example/w', 'https://', 'http://[bad', `https://worlds.example/${'x'.repeat(5000)}`, 'https://user:pass@worlds.example/a.veml']) {
      expect(refused(input).length, input).toBeGreaterThan(0);
    }
  });

  it("refuses an address on the frame host: it serves the client, never a world", () => {
    expect(refused('https://frames.example/fixtures/a.veml')).toMatch(/frame/);
    expect(refused('https://frames.example:8443/a.veml')).toMatch(/frame/);
    expect(refused('http://frame.localhost:4173/fixtures/a.veml', LOCAL, LOCAL_FRAMES)).toMatch(/frame/);
    // Names under it, and the page's own, are ordinary sites.
    expect('refused' in placeWorld('https://docs.frames.example/a.veml', SITE, FRAMES)).toBe(false);
    expect('refused' in placeWorld('http://localhost:4173/a.veml', LOCAL, LOCAL_FRAMES)).toBe(false);
  });
});

describe('createFrameChannel: which messages the outer page hears', () => {
  const frameWindow = {};
  const ORIGIN = placed(WORLD).frameOrigin;
  const ready = frameMessage({ type: 'ready' });
  const event = (over: Partial<{ source: unknown; origin: string; data: unknown }> = {}) => ({ source: frameWindow, origin: ORIGIN, data: ready, ...over });

  it('a message from the frame it made, at the origin it worked out', () => {
    expect(createFrameChannel(frameWindow, ORIGIN).receive(event(), 0)).toEqual({ type: 'ready' });
  });

  it('nothing from another window, even at the right origin', () => {
    const channel = createFrameChannel(frameWindow, ORIGIN);
    expect(channel.receive(event({ source: {} }), 0)).toBeNull();
    expect(channel.receive(event({ source: null }), 0)).toBeNull();
    expect(channel.receive(event({ source: undefined }), 0)).toBeNull();
  });

  it('nothing from the right window at another origin', () => {
    const channel = createFrameChannel(frameWindow, ORIGIN);
    for (const origin of ['https://evil.example', 'null', '', ORIGIN.replace('https:', 'http:'), `${ORIGIN}:8443`, `${ORIGIN}/`, 'https://sub.frames.example', 'https://worlds.example', '*']) {
      expect(channel.receive(event({ origin }), 0), origin).toBeNull();
    }
  });

  it('nothing at all when the frame has no window to speak from', () => {
    expect(createFrameChannel(null, ORIGIN).receive(event({ source: null }), 0)).toBeNull();
  });

  it('nothing that is not a message, without throwing', () => {
    const channel = createFrameChannel(frameWindow, ORIGIN);
    for (const data of [null, 'ready', { type: 'ready' }, { worldFrame: 1, type: 'token' }, [], 5]) {
      expect(channel.receive(event({ data }), 0)).toBeNull();
    }
  });

  it('a frame that posts faster than the limit is reported once as a flood, then never heard again', () => {
    const channel = createFrameChannel(frameWindow, ORIGIN);
    const results: unknown[] = [];
    for (let i = 0; i < FRAME_MESSAGES_PER_SECOND + 500; i += 1) results.push(channel.receive(event(), i / 100));
    expect(results.filter((r) => r === 'flood')).toHaveLength(1);
    expect(results.slice(0, FRAME_MESSAGES_PER_SECOND).every((r) => r !== null && r !== 'flood')).toBe(true);
    expect(results.slice(FRAME_MESSAGES_PER_SECOND + 1).every((r) => r === null)).toBe(true);
    // Not slowed down and let back in: cut off.
    expect(channel.receive(event(), 60_000)).toBeNull();
  });

  it('counts junk from the frame against it too, and text by its size', () => {
    const junk = createFrameChannel(frameWindow, ORIGIN, messageLimiter(3, 1000));
    for (let i = 0; i < 3; i += 1) expect(junk.receive(event({ data: 'junk' }), i)).toBeNull();
    expect(junk.receive(event(), 4)).toBe('flood');

    const wordy = createFrameChannel(frameWindow, ORIGIN, messageLimiter(100, 50));
    const title = frameMessage({ type: 'title', title: 'x'.repeat(30) });
    expect(wordy.receive(event({ data: title }), 0)).toEqual({ type: 'title', title: 'x'.repeat(30) });
    expect(wordy.receive(event({ data: title }), 1)).toBe('flood');
  });

  it("a window that has nothing to do with the frame never counts against it", () => {
    const channel = createFrameChannel(frameWindow, ORIGIN, messageLimiter(3, 1000));
    const top: { parent?: unknown } = {};
    top.parent = top;
    const sibling = { parent: top };
    for (let i = 0; i < 100; i += 1) channel.receive(event({ source: {} }), i);
    for (let i = 0; i < 100; i += 1) channel.receive(event({ source: top }), i);
    for (let i = 0; i < 100; i += 1) channel.receive(event({ source: sibling }), i);
    for (let i = 0; i < 100; i += 1) channel.receive(event({ source: null }), i);
    expect(channel.receive(event(), 200)).toEqual({ type: 'ready' });
  });

  it('a page the world put on a surface is never read, and floods no more than the frame may', () => {
    const surface = { parent: frameWindow };
    const nested = { parent: surface };
    const open = frameMessage({ type: 'open', url: 'https://other.example/b.veml', gesture: true });
    for (const source of [surface, nested]) {
      const channel = createFrameChannel(frameWindow, ORIGIN, messageLimiter(3, 1000));
      // It may name any origin it likes, the frame's included: it is not the frame's window.
      for (let i = 0; i < 3; i += 1) expect(channel.receive({ source, origin: ORIGIN, data: open }, i)).toBeNull();
      expect(channel.receive({ source, origin: ORIGIN, data: open }, 4)).toBe('flood');
      expect(channel.receive(event(), 5)).toBeNull();
    }
  });

  it("the frame's own window showing another origin's page is not read, and is still held to the limit", () => {
    const channel = createFrameChannel(frameWindow, ORIGIN, messageLimiter(3, 1000));
    for (let i = 0; i < 3; i += 1) expect(channel.receive(event({ origin: 'https://evil.example' }), i)).toBeNull();
    expect(channel.receive(event({ origin: 'https://evil.example' }), 4)).toBe('flood');
  });

  it('a source that throws when looked at is no window of the frame', () => {
    const trap = new Proxy({}, { get: () => { throw new Error('trap'); } });
    const channel = createFrameChannel(frameWindow, ORIGIN, messageLimiter(3, 1000));
    for (let i = 0; i < 10; i += 1) expect(channel.receive(event({ source: trap }), i)).toBeNull();
    expect(channel.receive(event(), 20)).toEqual({ type: 'ready' });
  });

  it('a frame that stays under the limit is heard for as long as it likes', () => {
    const channel = createFrameChannel(frameWindow, ORIGIN);
    for (let second = 0; second < 30; second += 1) {
      for (let i = 0; i < FRAME_MESSAGES_PER_SECOND; i += 1) expect(channel.receive(event(), second * 1000 + i)).toEqual({ type: 'ready' });
    }
  });
});

describe('decideOpen: when a world may move the visitor', () => {
  const OTHER = 'https://other.example/b.veml';
  const ctx = { page: SITE, frames: FRAMES, activation: true as boolean | undefined, asking: false };

  it('a door the visitor used: go', () => {
    const decision = decideOpen({ url: OTHER, gesture: true }, ctx);
    expect(decision.kind).toBe('go');
    expect(decision.kind === 'go' && decision.place.source).toBe('https://other.example');
  });

  it('a request no visitor made: ask first, naming the place', () => {
    const decision = decideOpen({ url: OTHER, gesture: false }, ctx);
    expect(decision.kind).toBe('ask');
    expect(decision.kind === 'ask' && decision.place.url).toBe(OTHER);
  });

  it("a frame's word that the visitor asked is not enough when the browser saw no gesture", () => {
    expect(decideOpen({ url: OTHER, gesture: true }, { ...ctx, activation: false }).kind).toBe('ask');
    // A browser that cannot say either way: the frame's word stands.
    expect(decideOpen({ url: OTHER, gesture: true }, { ...ctx, activation: undefined }).kind).toBe('go');
    // The browser having seen a gesture does not turn a script's request into the visitor's.
    expect(decideOpen({ url: OTHER, gesture: false }, { ...ctx, activation: true }).kind).toBe('ask');
  });

  it('while one question is showing, another unasked request is dropped: the question cannot be swapped under the cursor', () => {
    expect(decideOpen({ url: OTHER, gesture: false }, { ...ctx, asking: true }).kind).toBe('ignore');
    expect(decideOpen({ url: OTHER, gesture: true }, { ...ctx, asking: true }).kind).toBe('go');
  });

  it('an address the page would not open is ignored whoever asked', () => {
    for (const url of ['javascript:alert(1)', 'http://other.example/b.veml', 'data:text/html,x', 'https://frames.example/x.veml', '']) {
      expect(decideOpen({ url, gesture: true }, ctx).kind, url).toBe('ignore');
      expect(decideOpen({ url, gesture: false }, ctx).kind, url).toBe('ignore');
    }
  });

  it('a world on the same source is placed like any other', () => {
    const decision = decideOpen({ url: 'https://worlds.example/b.veml', gesture: true }, ctx);
    expect(decision.kind === 'go' && decision.place.frameOrigin).toBe(placed(WORLD).frameOrigin);
  });
});

describe('trueAddress: where a frame may say it is', () => {
  const label = 'https://worlds.example';

  it('any address on the source the frame is for', () => {
    expect(trueAddress('https://worlds.example/b/other.veml?x=1', label)).toBe('https://worlds.example/b/other.veml?x=1');
  });

  it('no address anywhere else: a frame cannot make the bar name another site', () => {
    for (const url of ['https://bank.example/login', 'http://worlds.example/a.veml', 'https://worlds.example.evil.example/a.veml', 'javascript:alert(1)', 'not a url', '']) {
      expect(trueAddress(url, label), url).toBeNull();
    }
  });
});

describe('the cue to click the world', () => {
  const walkable = { entered: true, walked: false, touch: false, busy: false };

  it('shows in a world the visitor has arrived in and has not yet clicked into', () => {
    expect(showsLookCue(walkable)).toBe(true);
  });

  it('not before the world is there, not after the first time they walked in this frame', () => {
    expect(showsLookCue({ ...walkable, entered: false })).toBe(false);
    expect(showsLookCue({ ...walkable, walked: true })).toBe(false);
  });

  it('not while something of the page wants the pointer, and not for a thumb, which has nothing to click', () => {
    expect(showsLookCue({ ...walkable, busy: true })).toBe(false);
    expect(showsLookCue({ ...walkable, touch: true })).toBe(false);
  });

  it('not in a world that has taken the pointer, where a click looks around nothing', () => {
    expect(showsLookCue({ ...walkable, worldPointer: true })).toBe(false);
    expect(showsLookCue({ ...walkable, worldPointer: false })).toBe(true);
  });
});

describe('shownTitle', () => {
  it('is one short line of plain text', () => {
    expect(shownTitle('  Harbor\n\tTown  ')).toBe('Harbor Town');
    expect(shownTitle('a\u0000b\u202Ec\u200Bd')).toBe('abcd');
    expect(shownTitle('x'.repeat(500)).length).toBeLessThanOrEqual(80);
    expect(shownTitle('')).toBe('');
  });

  it('is not shown when it is one of the words the page says for itself, however it is spaced or cased', () => {
    const own = ['Lobby', 'On your computer', 'worlds.example'];
    expect(shownTitle('Lobby', own)).toBe('');
    expect(shownTitle('  on YOUR   computer. ', own)).toBe('');
    expect(shownTitle('The Lobby Bar', own)).toBe('The Lobby Bar');
    expect(shownTitle('Harbor Town', own)).toBe('Harbor Town');
  });
});

describe('a link to a place', () => {
  it('is this page with the place in its address, and opens that place when followed', () => {
    const link = placeLink('https://site.example/app.html?x=1#world-url=other', 'https://worlds.example/a/world.veml');
    expect(link).toBe('https://site.example/app.html?world=https%3A%2F%2Fworlds.example%2Fa%2Fworld.veml');
  });

  it('for the lobby is the page itself', () => {
    expect(placeLink('https://site.example/app.html?world=x#y', null)).toBe('https://site.example/app.html');
  });
});
