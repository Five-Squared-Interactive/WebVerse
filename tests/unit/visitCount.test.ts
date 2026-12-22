// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Counting who opens a world in the page around StraightFour: which world, where the visitor came from, on what
 * kind of device, and whether they stayed or went into VR. Counts only: nothing names the visitor, nothing is kept
 * in the browser, and a count that fails changes nothing the visitor sees.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  STAYED_AFTER_MS,
  countAddress,
  countedWorld as countedWorldBy,
  createVisitCounter as createCounterBy,
  deferredCounter,
  deviceOf,
  linkTag,
  referrerHost as referrerHostBy,
  type VisitCounter,
  type VisitCounterOptions,
} from '../../src/outer/visitCount';
import { isPublicHost } from '../../src/outer/publicHost';
import { frameMessage, readFrameMessage } from '../../src/frame/frameMessages';
import { startWorldFrame, type FrameWindow } from '../../src/frame/frameChunk';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

// The rules a count is judged by, as the page hands them over once they are loaded.
const countedWorld = (address: string): string | null => countedWorldBy(address, isPublicHost);
const referrerHost = (referrer: string): string => referrerHostBy(referrer, isPublicHost);
const createVisitCounter = (o: Omit<VisitCounterOptions, 'isPublic'>): VisitCounter => createCounterBy({ ...o, isPublic: isPublicHost });

const metaDoc = (content: string | null) => ({
  querySelector: (selector: string) =>
    selector === 'meta[name="webverse-count"]' && content !== null ? { getAttribute: (name: string) => (name === 'content' ? content : null) } : null,
});

describe('where counts go: the page names the address, or nothing is counted', () => {
  it('reads an https address, or http on this machine, from the webverse-count meta', () => {
    expect(countAddress(metaDoc('https://counts.example/count'))).toBe('https://counts.example/count');
    expect(countAddress(metaDoc('http://localhost:8787/count'))).toBe('http://localhost:8787/count');
    expect(countAddress(metaDoc('http://127.0.0.1:8787/count'))).toBe('http://127.0.0.1:8787/count');
  });

  it('counts nothing with no meta, an empty one, or one that is not such an address', () => {
    for (const content of [null, '', '  ', 'http://counts.example/count', 'javascript:alert(1)', '/count', 'https://user:pw@counts.example/count', 'not a url']) {
      expect(countAddress(metaDoc(content)), String(content)).toBeNull();
    }
  });
});

describe('what is said about the world', () => {
  it('its address without the query or the fragment', () => {
    expect(countedWorld('https://worlds.example.com/w/abc/world.veml?v=2#at=1,2&look=0,0')).toBe('https://worlds.example.com/w/abc/world.veml');
    expect(countedWorld('https://worlds.example.com/')).toBe('https://worlds.example.com/');
  });

  it('nothing for an address that is not http(s), has a name or password in it, or is too long', () => {
    expect(countedWorld('blob:https://x.example/1')).toBeNull();
    expect(countedWorld('data:text/plain,hi')).toBeNull();
    expect(countedWorld('https://me:secret@worlds.example.com/w/1')).toBeNull();
    expect(countedWorld(`https://worlds.example.com/${'a'.repeat(600)}`)).toBeNull();
    expect(countedWorld('not an address')).toBeNull();
  });
});

describe('a world on the visitor’s own machine or network is counted as local, by no address', () => {
  const LOOPBACK = [
    'https://localhost:8765/webverse-v4/index.veml',
    'http://localhost/w.veml',
    'https://bonestar.localhost/index.veml',
    'http://127.0.0.1:4173/worlds/overlook/index.veml',
    'https://127.8.9.10/w.veml',
    'https://[::1]:8443/w.veml',
  ];
  const LOCAL_NETWORK = [
    'https://10.1.2.3/intranet/plans/index.veml',
    'https://172.16.5.4/w.veml',
    'https://172.31.0.9/w.veml',
    'https://192.168.1.20:8443/studio/index.veml',
    'https://169.254.1.1/w.veml',
    'https://nas.local/projects/secret-name/index.veml',
    'https://[fd12:3456::1]/w.veml',
    'https://[fe80::1]/w.veml',
  ];

  it('a world on this machine', () => {
    for (const url of LOOPBACK) expect(countedWorld(url), url).toBe('local');
  });

  it('a world on the local network', () => {
    for (const url of LOCAL_NETWORK) expect(countedWorld(url), url).toBe('local');
  });

  it('a world on a public address is still counted by its address', () => {
    for (const url of ['https://worlds.example.com/w/a/world.veml', 'https://172.32.0.1/w.veml', 'https://localhost.example.com/w.veml', 'https://nas.local.example.com/w.veml']) {
      expect(countedWorld(url), url).toBe(url);
    }
  });

  it('a private name that is not an address, or a reserved address, is counted as local too', () => {
    for (const url of [
      // One label: a name only the visitor's own network can resolve.
      'http://nas:8080/worlds/plan/index.veml',
      'https://intranet/w.veml',
      // Names under suffixes for private use, not delegated in the public DNS.
      'https://nas.lan/w.veml',
      'https://box.home.arpa/w.veml',
      'https://wiki.internal/w.veml',
      'https://portal.intranet/w.veml',
      'https://plans.corp/w.veml',
      'https://router.home/w.veml',
      'https://dev.localdomain/w.veml',
      'https://site.test/w.veml',
      'https://worlds.example/w.veml',
      'https://thing.invalid/w.veml',
      'https://hidden.onion/w.veml',
      // A tailnet's names and addresses.
      'https://studio.tail1234.ts.net/w.veml',
      'https://100.64.0.1/w.veml',
      'https://100.127.255.254/w.veml',
      // Reserved and special-purpose addresses.
      'https://0.0.0.0/w.veml',
      'https://0.1.2.3/w.veml',
      'https://192.0.2.10/w.veml',
      'https://198.18.0.1/w.veml',
      'https://224.0.0.1/w.veml',
      'https://240.0.0.1/w.veml',
      'https://[::7f00:1]/w.veml',
      'https://[::c0a8:101]/w.veml',
      'https://[::]/w.veml',
      'https://[64:ff9b::808:808]/w.veml',
      'https://[2001:db8::1]/w.veml',
      'https://[2002:c0a8:101::1]/w.veml',
      'https://[ff02::1]/w.veml',
    ]) {
      expect(countedWorld(url), url).toBe('local');
      expect(referrerHost(url), url).toBe('');
    }
  });

  it('the common private names under public domains are counted as local: a home router, and names that carry an address', () => {
    for (const url of [
      'https://fritz.box/w.veml',
      'https://nas.fritz.box/w.veml',
      'https://192.168.1.10.nip.io/w.veml',
      'https://app.10-0-0-5.nip.io/w.veml',
      'https://10.0.0.5.sslip.io/w.veml',
      'https://app-192-168-0-2.sslip.io/w.veml',
      'https://192-168-1-2.0123456789abcdef.plex.direct:32400/w.veml',
    ]) {
      expect(countedWorld(url), url).toBe('local');
      expect(referrerHost(url), url).toBe('');
    }
    // The same domains' other names, and other names under the same top-level domains, are not caught by this.
    expect(countedWorld('https://shop.box/w.veml')).toBe('https://shop.box/w.veml');
    expect(countedWorld('https://notnip.io/w.veml')).toBe('https://notnip.io/w.veml');
  });

  it('a name under a delegated public suffix, or a public address, is still counted by its address', () => {
    for (const url of [
      'https://worlds.fivesqd.com/w/a/index.veml',
      'https://example.co.uk/w.veml',
      'https://my.site.io/w.veml',
      'https://shop.xn--p1ai/w.veml',
      'https://world.museum/w.veml',
      'https://8.8.8.8/w.veml',
      'https://100.128.0.1/w.veml',
      'https://[2606:4700::1111]/w.veml',
      'https://WORLDS.FIVESQD.COM./w.veml',
    ]) {
      const u = new URL(url);
      expect(countedWorld(url), url).toBe(`${u.origin}${u.pathname}`);
    }
    expect(referrerHost('https://www.linkedin.com/feed')).toBe('www.linkedin.com');
  });

  it('opened, stayed and vr for such a world carry no part of its address in any field', () => {
    for (const url of [...LOOPBACK, ...LOCAL_NETWORK]) {
      const bodies: string[] = [];
      let stay: (() => void) | null = null;
      const counter = createVisitCounter({
        endpoint: 'https://counts.example/count',
        device: 'desktop',
        from: 'li',
        referrer: 'www.linkedin.com',
        send: (_u, body) => void bodies.push(body),
        setTimeout: (fn) => {
          stay = fn;
          return 1;
        },
        clearTimeout: () => undefined,
        hidden: () => false,
      });
      counter.entered(url);
      counter.vr();
      (stay as (() => void) | null)?.();
      const sent = bodies.map((b) => JSON.parse(b) as Record<string, unknown>);
      expect(sent.map((b) => [b.e, b.w]), url).toEqual([['opened', 'local'], ['vr', 'local'], ['stayed', 'local']]);
      const { hostname, pathname } = new URL(url);
      const host = hostname.replace(/^\[|\]$/g, '');
      for (const body of bodies) {
        expect(body, url).not.toContain(host);
        expect(body, url).not.toContain(pathname);
        expect(Object.keys(JSON.parse(body) as object).sort(), url).toEqual(['d', 'e', 'f', 'r', 'w']);
      }
    }
  });

  it('a referrer on the visitor’s own machine or network is not sent either', () => {
    for (const url of ['http://localhost:3000/notes', 'https://intranet.local/wiki/page', 'https://10.0.0.8/portal', 'https://[fd00::5]/x']) {
      expect(referrerHost(url), url).toBe('');
    }
    expect(referrerHost('https://www.linkedin.com/feed')).toBe('www.linkedin.com');
  });
});

describe('where the visitor came from', () => {
  it("a link's own short tag, from the page's own query before the #", () => {
    expect(linkTag('https://webverse.example/?from=li#world-url=https%3A%2F%2Fw.example%2Fa')).toBe('li');
    expect(linkTag('https://webverse.example/?from=linkedin-1#world-url=https%3A%2F%2Fw.example%2Fa')).toBe('linkedin-1');
  });

  it('never a tag from after the #, the world address included', () => {
    expect(linkTag('https://webverse.example/#world-url=https%3A%2F%2Fw.example%2Fa&from=ba1')).toBeUndefined();
    expect(linkTag('https://webverse.example/#world-url=https%3A%2F%2Fw.example%2Fa%3Ffrom%3Dba1')).toBeUndefined();
    expect(linkTag('https://webverse.example/#world-url=https://w.example/a?from=ba1')).toBeUndefined();
  });

  it('no tag when there is none or it is not a short plain name', () => {
    expect(linkTag('https://webverse.example/')).toBeUndefined();
    expect(linkTag('https://webverse.example/?from=Some%20Person')).toBeUndefined();
    expect(linkTag(`https://webverse.example/?from=${'a'.repeat(30)}`)).toBeUndefined();
  });

  it("the referring site's host and nothing more of its address", () => {
    expect(referrerHost('https://www.linkedin.com/feed/update/urn:li:activity:123/?trk=abc')).toBe('www.linkedin.com');
    expect(referrerHost('https://lnkd.in/abc')).toBe('lnkd.in');
    expect(referrerHost('')).toBe('');
    expect(referrerHost('not an address')).toBe('');
    expect(referrerHost('android-app://com.linkedin.android/')).toBe('');
  });
});

describe('what kind of device', () => {
  const desktopUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  it('a headset by its browser', () => {
    const quest = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0 Chrome/130.0 VR Safari/537.36';
    expect(deviceOf({ userAgent: quest, coarse: true, shortSide: 1000 })).toBe('headset');
    expect(deviceOf({ userAgent: 'Mozilla/5.0 (X11; Linux) Wolvic/1.7', coarse: true, shortSide: 800 })).toBe('headset');
  });

  it('a phone or a tablet by a coarse pointer and the screen, a desktop otherwise', () => {
    expect(deviceOf({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', coarse: true, shortSide: 390 })).toBe('phone');
    expect(deviceOf({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', coarse: true, shortSide: 820 })).toBe('tablet');
    expect(deviceOf({ userAgent: desktopUa, coarse: false, shortSide: 1080 })).toBe('desktop');
  });
});

describe('the counter', () => {
  const setup = (o: { endpoint?: string | null; hidden?: boolean } = {}) => {
    const sent: Record<string, unknown>[] = [];
    let timer: { fn: () => void; ms: number } | null = null;
    let hidden = o.hidden ?? false;
    const counter = createVisitCounter({
      endpoint: o.endpoint === undefined ? 'https://counts.example/count' : o.endpoint,
      device: 'phone',
      from: 'li',
      referrer: 'www.linkedin.com',
      send: (url, body) => {
        expect(url).toBe('https://counts.example/count');
        sent.push(JSON.parse(body) as Record<string, unknown>);
      },
      setTimeout: (fn, ms) => {
        timer = { fn, ms };
        return 1;
      },
      clearTimeout: () => {
        timer = null;
      },
      hidden: () => hidden,
    });
    return {
      counter,
      sent,
      fire: () => {
        const t = timer;
        timer = null;
        t?.fn();
      },
      armedFor: () => timer?.ms ?? null,
      hide: () => {
        hidden = true;
        counter.hidden();
      },
    };
  };
  const W = 'https://worlds.example.com/w/a/world.veml';

  it('says opened once the world is entered, with where from and on what, and nothing else', () => {
    const { counter, sent } = setup();
    counter.entered(`${W}?q=1#at=1`);
    expect(sent).toEqual([{ e: 'opened', w: W, f: 'li', r: 'www.linkedin.com', d: 'phone' }]);
  });

  it('a second word that the same world is entered (the frame says it again) is not a second open', () => {
    const { counter, sent } = setup();
    counter.entered(W);
    counter.entered(W);
    expect(sent.map((s) => s.e)).toEqual(['opened']);
  });

  it('a reload, or another world, is a new open', () => {
    const { counter, sent } = setup();
    counter.entered(W);
    counter.loading();
    counter.entered(W);
    counter.entered('https://worlds.example.com/w/b/world.veml');
    expect(sent.map((s) => [s.e, s.w])).toEqual([
      ['opened', W],
      ['opened', W],
      ['opened', 'https://worlds.example.com/w/b/world.veml'],
    ]);
  });

  it(`says stayed ${STAYED_AFTER_MS / 1000} seconds after an open, the tab still in view`, () => {
    const { counter, sent, fire, armedFor } = setup();
    counter.entered(W);
    expect(armedFor()).toBe(STAYED_AFTER_MS);
    expect(STAYED_AFTER_MS).toBe(30_000);
    fire();
    expect(sent.map((s) => s.e)).toEqual(['opened', 'stayed']);
    expect(sent[1]).toEqual({ e: 'stayed', w: W, f: 'li', r: 'www.linkedin.com', d: 'phone' });
  });

  it('no stayed when the visitor hid the tab, or left for another world, first', () => {
    const a = setup();
    a.counter.entered(W);
    a.hide();
    a.fire();
    expect(a.sent.map((s) => s.e)).toEqual(['opened']);

    const b = setup();
    b.counter.entered(W);
    b.counter.loading();
    b.fire();
    expect(b.sent.map((s) => s.e)).toEqual(['opened']);
  });

  it('no stayed when the tab is out of view as the 30 seconds end, though no word of hiding came', () => {
    const { counter, sent, fire } = setup({ hidden: true });
    counter.entered(W);
    fire();
    expect(sent.map((s) => s.e)).toEqual(['opened']);
  });

  it('says vr once per open, when the visitor enters VR in a world', () => {
    const { counter, sent } = setup();
    counter.vr();
    counter.entered(W);
    counter.vr();
    counter.vr();
    expect(sent.map((s) => s.e)).toEqual(['opened', 'vr']);
  });

  it("a world made from the visitor's own file is counted as local, never by any name", () => {
    const { counter, sent } = setup();
    counter.entered('local');
    expect(sent[0]?.w).toBe('local');
  });

  it('a world at an address that is not counted says nothing at all', () => {
    const { counter, sent } = setup();
    counter.entered('blob:https://x.example/1');
    counter.vr();
    expect(sent).toEqual([]);
  });

  it('with no address to count to, says nothing', () => {
    const { counter, sent } = setup({ endpoint: null });
    counter.entered(W);
    counter.vr();
    expect(sent).toEqual([]);
  });

  it('a send that throws changes nothing', () => {
    const counter = createVisitCounter({
      endpoint: 'https://counts.example/count',
      device: 'desktop',
      referrer: '',
      send: () => {
        throw new Error('blocked');
      },
      setTimeout: () => 1,
      clearTimeout: () => undefined,
      hidden: () => false,
    });
    expect(() => counter.entered(W)).not.toThrow();
  });

  it('with no tag and no referrer, says neither', () => {
    const sent: string[] = [];
    const counter = createVisitCounter({
      endpoint: 'https://counts.example/count',
      device: 'desktop',
      referrer: '',
      send: (_url, body) => void sent.push(body),
      setTimeout: () => 1,
      clearTimeout: () => undefined,
      hidden: () => false,
    });
    counter.entered(W);
    expect(JSON.parse(sent[0]!)).toEqual({ e: 'opened', w: W, d: 'desktop' });
  });
});

describe('deferredCounter: the rules a count needs are loaded only once a world is in', () => {
  /** A counter that records what it is told, and a loader that hands it over when released. */
  const setup = () => {
    const told: string[] = [];
    const inner: VisitCounter = {
      loading: () => void told.push('loading'),
      entered: (a) => void told.push(`entered ${a}`),
      vr: () => void told.push('vr'),
      hidden: () => void told.push('hidden'),
    };
    let loads = 0;
    let release: () => void = () => {};
    const counter = deferredCounter(() => {
      loads += 1;
      return new Promise<VisitCounter>((r) => (release = () => r(inner)));
    });
    return { counter, told, loads: () => loads, release: () => release() };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('loads nothing before the first world is in, and what is said before then is nothing to count', async () => {
    const { counter, told, loads } = setup();
    counter.loading();
    counter.vr();
    counter.hidden();
    await flush();
    expect(loads()).toBe(0);
    expect(told).toEqual([]);
  });

  it('loads once at the first world, and passes on everything said meanwhile, in order', async () => {
    const { counter, told, loads, release } = setup();
    counter.entered('https://a.example.com/w.veml');
    counter.vr();
    counter.loading();
    counter.entered('https://b.example.com/w.veml');
    expect(loads()).toBe(1);
    expect(told).toEqual([]);
    release();
    await flush();
    expect(told).toEqual(['entered https://a.example.com/w.veml', 'vr', 'loading', 'entered https://b.example.com/w.veml']);
    counter.hidden();
    expect(told.at(-1)).toBe('hidden');
    expect(loads()).toBe(1);
  });

  it('a load that fails counts nothing and changes nothing the visitor sees', async () => {
    const counter = deferredCounter(() => Promise.reject(new Error('offline')));
    counter.entered('https://a.example.com/w.veml');
    counter.vr();
    await flush();
    expect(() => counter.hidden()).not.toThrow();
  });
});

describe('the frame says when the visitor enters VR', () => {
  it('as a message with nothing in it', () => {
    expect(readFrameMessage(frameMessage({ type: 'vr' }))).toEqual({ type: 'vr' });
    expect(readFrameMessage({ ...frameMessage({ type: 'vr' }), url: 'https://elsewhere.example/' })).toEqual({ type: 'vr' });
  });

  it('when told by the VR entry', () => {
    const posted: unknown[] = [];
    const win = {
      location: { hostname: 'frames.example', origin: 'https://frames.example', href: `https://frames.example/frame.html${formatWorldUrlHash('https://worlds.example/a/world.veml')}` },
      parent: { postMessage: (raw: unknown) => void posted.push(readFrameMessage(raw)) },
    } as FrameWindow;
    const frame = startWorldFrame(win, async () => false);
    posted.length = 0;
    frame.onVr();
    expect(posted).toEqual([{ type: 'vr' }]);
  });

  it('main.ts tells the frame when VR starts presenting', () => {
    const source = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');
    expect(source).toMatch(/onPresenting: \(\) => frame\?\.onVr\(\)/);
  });

  it('the VR entry calls onPresenting when a session starts presenting', () => {
    const source = readFileSync(join(__dirname, '../../src/xr/vrEntry.ts'), 'utf8');
    expect(source).toMatch(/if \(presenting\) deps\.onPresenting\?\.\(\)/);
  });
});

describe('the page around StraightFour counts', () => {
  const source = readFileSync(join(__dirname, '../../src/outer/outerPage.ts'), 'utf8');
  it('makes its counter from the page meta, and tells it of loading, entering, VR, a file opened and the tab hidden', () => {
    expect(source).toMatch(/createVisitCounter\(/);
    expect(source).toMatch(/countAddress\(doc\)/);
    expect(source).toMatch(/counter\.loading\(\)/);
    expect(source).toMatch(/counter\.entered\(url\)/);
    expect(source).toMatch(/counter\.entered\('local'\)/);
    expect(source).toMatch(/counter\.vr\(\)/);
    expect(source).toMatch(/counter\.hidden\(\)/);
  });
});
