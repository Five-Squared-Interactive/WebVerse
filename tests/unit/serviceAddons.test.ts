// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * What a service's file adds to the page around a world: a chip in the bar,
 * a section in the Worlds panel, links in the menu. Driven as a browser
 * drives the page, with the service answering as a hostile one might.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META } from '../../src/outer/outerCore';
import { frameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { fetchServiceText } from '../../src/outer/serviceAddons';
import { MAX_SERVICE_FILE_BYTES } from '../../src/outer/serviceFile';

/** How many times the page has started the part that draws services: the real one, counted. */
const mounted = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../src/outer/serviceAddons', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/outer/serviceAddons')>();
  return {
    ...real,
    mountAddons: (...args: Parameters<typeof real.mountAddons>) => {
      mounted.count++;
      return real.mountAddons(...args);
    },
  };
});

const ORIGIN = 'https://worlds.harbor.example';
const FILE = `${ORIGIN}/.well-known/webverse-service.json`;
const FEED = `${ORIGIN}/worlds.json`;
const HOME = 'https://www.harbor.example/';
const WORLD = `${ORIGIN}/w/w_city/index.veml`;
const ELSEWHERE = 'https://worlds.example/a/world.veml';
const SIGN_IN = `${ORIGIN}/auth/who`;
const WHOLE = {
  name: 'Harbor',
  home: HOME,
  worlds: [ORIGIN],
  worldPage: `${ORIGIN}/w/{id}`,
  feed: FEED,
  signedIn: [
    { label: 'My worlds', href: 'https://www.harbor.example/mine.html' },
    { label: 'Account', href: 'https://id.harbor.example/account.html' },
  ],
  privacy: 'https://www.harbor.example/privacy.html',
  terms: 'https://www.harbor.example/terms.html',
};
const FEED_BODY = { worlds: [{ title: 'City block at dusk', url: `${ORIGIN}/w/w_dusk/index.veml`, picture: null }] };

let page: OuterPage | undefined;
let asked: Array<{ url: string; init: RequestInit | undefined }> = [];
let warned: ReturnType<typeof vi.spyOn>;
let fetched: ReturnType<typeof vi.spyOn>;

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, ...init });

/** Answers the page's requests: `answers` by address, and nothing found anywhere else. */
function serve(answers: Record<string, () => Response | Promise<Response>>): void {
  fetched = vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    asked.push({ url, init });
    return answers[url] ? answers[url]() : new Response('no', { status: 404 });
  });
}
const service = (file: unknown = WHOLE, feed: unknown = FEED_BODY): Record<string, () => Response> => ({ [FILE]: () => json(file), [FEED]: () => json(feed) });

function mount(o: { hash?: string; head?: string } = {}): OuterPage {
  document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example">${o.head ?? ''}`;
  document.body.innerHTML = '';
  window.history.replaceState(null, '', window.location.pathname + (o.hash ?? ''));
  page = mountOuterPage(window, document, { activation: () => true, now: () => 0, spare: false, migrate: false });
  return page;
}
const NAMED = `<meta name="webverse-services" content="${FILE}">`;
const say = (message: FrameMessage): void => {
  const frame = document.querySelector('iframe');
  window.dispatchEvent(new MessageEvent('message', { data: frameMessage(message), origin: 'null', source: frame?.contentWindow ?? null }));
};
const byId = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node;
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const askedFor = (url: string) => asked.filter((a) => a.url === url);
const chip = (): HTMLAnchorElement | null => document.querySelector<HTMLAnchorElement>('#outer-service-chip:not([hidden])');
/** Opens `world` and waits for what the service adds once it is in. */
async function enter(world = WORLD, head = NAMED): Promise<void> {
  mount({ hash: formatWorldUrlHash(world), head });
  say({ type: 'status', state: 'entered', url: world });
  await vi.waitFor(() => expect(askedFor(FILE).length).toBeGreaterThan(0));
  await settle();
}
/** Every element the page has that a service's file put there. */
const added = (): Element[] => [...document.querySelectorAll('[id^="outer-service-chip"], #outer-service-links, .outer-service-worlds')];

beforeEach(() => {
  asked = [];
  localStorage.clear();
  sessionStorage.clear();
  warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  page?.dispose();
  page = undefined;
  fetched?.mockRestore();
  warned.mockRestore();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('a build that names no service', () => {
  it('never fetches the part of the page that draws a service', async () => {
    serve(service());
    mounted.count = 0;
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    byId('outer-menu').click();
    byId('outer-worlds').click();
    await settle();
    expect(mounted.count).toBe(0);
    page?.dispose();
    await enter();
    expect(mounted.count).toBe(1);
  });

  it('asks for no file, and has nothing of a service in it', async () => {
    serve(service());
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    byId('outer-menu').click();
    byId('outer-worlds').click();
    await settle();
    expect(asked.map((a) => a.url).filter((u) => u.endsWith('.json'))).toEqual([]);
    expect(added()).toEqual([]);
  });
});

describe('when the file is asked for', () => {
  it('not before a world is in: nothing is asked on the way into one', async () => {
    serve(service());
    mount({ hash: formatWorldUrlHash(WORLD), head: NAMED });
    say({ type: 'status', state: 'loading', url: WORLD });
    await settle();
    expect(askedFor(FILE)).toHaveLength(0);
    expect(added()).toEqual([]);
    say({ type: 'status', state: 'entered', url: WORLD });
    await vi.waitFor(() => expect(askedFor(FILE)).toHaveLength(1));
  });

  it('once, for the visit, with no credentials, no referrer and no redirect followed', async () => {
    serve(service());
    await enter();
    byId('outer-menu').click();
    byId('outer-worlds').click();
    say({ type: 'status', state: 'entered', url: WORLD });
    await settle();
    expect(askedFor(FILE)).toHaveLength(1);
    const { init } = askedFor(FILE)[0]!;
    expect([init?.credentials, init?.redirect, init?.referrerPolicy, init?.method ?? 'GET']).toEqual(['omit', 'error', 'no-referrer', 'GET']);
    expect(init?.headers).toBeUndefined();
  });

  it('or when the menu is first opened, if that comes first', async () => {
    serve(service());
    mount({ hash: formatWorldUrlHash(WORLD), head: NAMED });
    await settle();
    expect(askedFor(FILE)).toHaveLength(0);
    byId('outer-menu').click();
    await vi.waitFor(() => expect(askedFor(FILE)).toHaveLength(1));
  });
});

describe('the chip in the bar', () => {
  it("says the world is on the service, and links to the world's page there in a new tab that knows nothing of this one", async () => {
    serve(service());
    await enter();
    const link = chip()!;
    expect(link.textContent).toBe('on Harbor');
    expect(link.closest('#outer-bar')).not.toBeNull();
    expect(link.href).toBe(`${ORIGIN}/w/w_city`);
    expect([link.target, link.rel]).toEqual(['_blank', 'noopener noreferrer']);
  });

  it('is not there for a world anywhere else, and goes when the visitor leaves for one', async () => {
    serve(service());
    await enter(ELSEWHERE);
    expect(chip()).toBeNull();
    page?.dispose();
    asked = [];
    await enter(WORLD);
    expect(chip()).not.toBeNull();
    (byId('outer-address') as HTMLInputElement).value = ELSEWHERE;
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await settle();
    expect(chip()).toBeNull();
  });

  it('goes when no world is open any more', async () => {
    serve(service());
    await enter();
    expect(chip()).not.toBeNull();
    // With no lobby, Home closes the world and opens none.
    byId('outer-home').click();
    await settle();
    expect(document.querySelector('iframe')).toBeNull();
    expect(chip()).toBeNull();
  });

  it('never for a look-alike of the service\'s host', async () => {
    serve(service());
    for (const not of ['https://worlds.harbor.example.evil.example/w/w_city/index.veml', 'https://worlds.harbor.example:8443/w/w_city/index.veml']) {
      asked = [];
      await enter(not);
      expect(chip(), not).toBeNull();
      page?.dispose();
    }
  });

  it('is of the page: nothing a world says about itself puts it there', async () => {
    serve(service());
    await enter(ELSEWHERE);
    say({ type: 'title', title: 'on Harbor' });
    say({ type: 'title', title: 'Harbor' });
    await settle();
    expect(chip()).toBeNull();
  });

  it('shows a name with markup in it as text', async () => {
    const name = '<img src=x onerror=alert(1)>';
    serve(service({ ...WHOLE, name }));
    await enter();
    expect(chip()!.textContent).toBe(`on ${name}`);
    expect(chip()!.children).toHaveLength(0);
    expect(document.querySelector('#outer-bar img')).toBeNull();
  });

  it('is not there for a file that claims only worlds on other origins', async () => {
    serve(service({ ...WHOLE, worlds: ['https://worlds.example'] }));
    await enter(ELSEWHERE);
    expect(chip()).toBeNull();
  });
});

describe('a file that cannot be trusted adds nothing, and the page says so once in its log', () => {
  const nothing = async (answer: () => Response | Promise<Response>): Promise<void> => {
    serve({ [FILE]: answer, [FEED]: () => json(FEED_BODY) });
    await enter();
    byId('outer-menu').click();
    byId('outer-worlds').click();
    await settle();
    expect(added()).toEqual([]);
    expect(askedFor(FEED)).toHaveLength(0);
    expect(warned.mock.calls.filter((c: unknown[]) => String(c[0]).includes('service'))).toHaveLength(1);
  };

  it('one that is not JSON', () => nothing(() => json('<html><script>alert(1)</script></html>')));
  it('one not served as JSON', () => nothing(() => new Response(JSON.stringify(WHOLE), { status: 200, headers: { 'content-type': 'text/html' } })));
  it('one that is too long', () => nothing(() => json({ ...WHOLE, pad: 'x'.repeat(MAX_SERVICE_FILE_BYTES) })));
  it('one that says it is too long', () => nothing(() => json(WHOLE, { headers: { 'content-type': 'application/json', 'content-length': String(MAX_SERVICE_FILE_BYTES + 1) } })));
  it('one that is not found', () => nothing(() => new Response('no', { status: 404, headers: { 'content-type': 'application/json' } })));
  it('one the browser refused to follow a redirect for', () => nothing(() => Promise.reject(new TypeError('redirect refused'))));
  it('one that came from somewhere else after all', () =>
    nothing(() => {
      const res = json(WHOLE);
      Object.defineProperty(res, 'redirected', { value: true });
      Object.defineProperty(res, 'url', { value: 'https://evil.example/s.json' });
      return res;
    }));
  it('one with no name', () => nothing(() => json({ ...WHOLE, name: undefined })));
});

describe('reading a service\'s file', () => {
  it('gives up on one that does not answer in time, and stops the request', async () => {
    let stopped = false;
    const never = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          stopped = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      })) as typeof fetch;
    expect(await fetchServiceText(never, FILE, MAX_SERVICE_FILE_BYTES, 20)).toBeNull();
    expect(stopped).toBe(true);
  });

  it('gives up on a body that never ends once it is past the cap, having read no more than a piece beyond it', async () => {
    const PIECE = 4096;
    let given = 0;
    // A body that would go on for ever, made to stop by itself at 8 MB so a reader with no cap fails here, not the machine.
    const endless = (async () => {
      const body = new ReadableStream<Uint8Array>({
        pull: (c) => {
          if (given >= 8 * 1024 * 1024) return c.close();
          given += PIECE;
          c.enqueue(new Uint8Array(PIECE).fill(32));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    expect(await fetchServiceText(endless, FILE, MAX_SERVICE_FILE_BYTES, 2000)).toBeNull();
    expect(given).toBeLessThanOrEqual(MAX_SERVICE_FILE_BYTES + 2 * PIECE);
  });

  it('gives the text of one that is as it should be', async () => {
    expect(await fetchServiceText((async () => json(WHOLE)) as typeof fetch, FILE, MAX_SERVICE_FILE_BYTES, 2000)).toBe(JSON.stringify(WHOLE));
  });
});

describe('the menu, signed in', () => {
  const signedIn = (): void => localStorage.setItem('webverse-host:visitor:webverse.signedIn', '1');
  const links = (): Array<{ text: string; href: string; rel: string; target: string }> =>
    [...document.querySelectorAll<HTMLAnchorElement>('#outer-service-links a')].map((a) => ({ text: a.textContent ?? '', href: a.href, rel: a.rel, target: a.target }));
  const WITH_SIGN_IN = `${NAMED}<meta name="webverse-sign-in" content="${SIGN_IN}">`;

  it('has the service\'s links at its top, after the visitor\'s name, each a plain link in a new tab', async () => {
    serve(service());
    signedIn();
    await enter(WORLD, WITH_SIGN_IN);
    expect(links()).toEqual([
      { text: 'My worlds', href: 'https://www.harbor.example/mine.html', rel: 'noopener noreferrer', target: '_blank' },
      { text: 'Account', href: 'https://id.harbor.example/account.html', rel: 'noopener noreferrer', target: '_blank' },
    ]);
    expect(byId('outer-service-links').previousElementSibling?.id).toBe('outer-account');
    expect(byId('outer-menu-panel').children[1]?.id).toBe('outer-service-links');
  });

  it('has none signed out', async () => {
    serve(service());
    await enter(WORLD, WITH_SIGN_IN);
    byId('outer-menu').click();
    await settle();
    expect(links()).toEqual([]);
  });

  it('loses them the moment the visitor signs out, or has the page forget', async () => {
    serve(service());
    signedIn();
    await enter(WORLD, WITH_SIGN_IN);
    expect(links()).toHaveLength(2);
    byId('outer-sign-in').click();
    await vi.waitFor(() => expect(links()).toEqual([]));
    page?.dispose();
    asked = [];
    signedIn();
    await enter(WORLD, WITH_SIGN_IN);
    expect(links()).toHaveLength(2);
    byId('outer-menu').click();
    byId('outer-forget').click();
    await vi.waitFor(() => expect(links()).toEqual([]));
  });

  it('has none when the visitor is signed in somewhere else: a file cannot put its links before another service\'s visitor', async () => {
    serve(service());
    signedIn();
    await enter(WORLD, `${NAMED}<meta name="webverse-sign-in" content="https://id.other.example/auth/who">`);
    expect(links()).toEqual([]);
  });

  it('has none when the build names no sign-in at all, whatever the browser kept', async () => {
    serve(service());
    signedIn();
    await enter(WORLD, NAMED);
    expect(links()).toEqual([]);
  });

  it('shows a label with markup in it as text, and no link that is not https', async () => {
    serve(
      service({
        ...WHOLE,
        signedIn: [
          { label: '<script>alert(1)</script>', href: 'https://www.harbor.example/a' },
          { label: 'Run', href: 'javascript:alert(1)' },
          { label: 'Data', href: 'data:text/html,<script>alert(1)</script>' },
          { label: 'Clear', href: 'http://www.harbor.example/' },
        ],
      }),
    );
    signedIn();
    await enter(WORLD, WITH_SIGN_IN);
    expect(links().map((l) => [l.text, l.href])).toEqual([['<script>alert(1)</script>', 'https://www.harbor.example/a']]);
    expect(document.querySelector('#outer-service-links script')).toBeNull();
    for (const a of document.querySelectorAll<HTMLAnchorElement>('#outer a[href]')) expect(a.protocol, a.href).toBe('https:');
  });
});

describe('the menu\'s Privacy and Terms', () => {
  const BUILT = '<meta name="webverse-privacy" content="https://legal.example/privacy.html"><meta name="webverse-terms" content="https://legal.example/terms.html">';
  const legal = (): Array<[string, string]> => [...document.querySelectorAll<HTMLAnchorElement>('#outer-legal a')].map((a) => [a.textContent ?? '', a.href]);

  it('are the service\'s when its file names them, in place of the build\'s own', async () => {
    serve(service());
    await enter(WORLD, NAMED + BUILT);
    byId('outer-menu').click();
    await vi.waitFor(() => expect(legal()).toEqual([['Privacy', WHOLE.privacy], ['Terms', WHOLE.terms]]));
    for (const a of document.querySelectorAll<HTMLAnchorElement>('#outer-legal a')) expect([a.target, a.rel]).toEqual(['_blank', 'noopener noreferrer']);
    expect(document.querySelectorAll('#outer-legal')).toHaveLength(1);
    // Opened again, the build's own do not come back over them.
    byId('outer-menu').click();
    byId('outer-menu').click();
    await settle();
    expect(legal()).toEqual([['Privacy', WHOLE.privacy], ['Terms', WHOLE.terms]]);
  });

  it('take the place of the build\'s own already in the menu when the file comes after them', async () => {
    let answer: (res: Response) => void = () => undefined;
    serve({ [FILE]: () => new Promise<Response>((r) => (answer = r)), [FEED]: () => json(FEED_BODY) });
    mount({ hash: formatWorldUrlHash(WORLD), head: NAMED + BUILT });
    byId('outer-menu').click();
    await vi.waitFor(() => expect(legal()).toEqual([['Privacy', 'https://legal.example/privacy.html'], ['Terms', 'https://legal.example/terms.html']]));
    await vi.waitFor(() => expect(askedFor(FILE)).toHaveLength(1));
    answer(json(WHOLE));
    await vi.waitFor(() => expect(legal()).toEqual([['Privacy', WHOLE.privacy], ['Terms', WHOLE.terms]]));
    expect(document.querySelectorAll('#outer-legal')).toHaveLength(1);
  });

  it('stay the build\'s own when the file names none, or cannot be read', async () => {
    serve(service({ ...WHOLE, privacy: undefined, terms: 'javascript:alert(1)' }));
    await enter(WORLD, NAMED + BUILT);
    byId('outer-menu').click();
    await vi.waitFor(() => expect(legal()).toEqual([['Privacy', 'https://legal.example/privacy.html'], ['Terms', 'https://legal.example/terms.html']]));
  });
});

describe('the Worlds panel', () => {
  const OLD_FEED = 'https://feed.example/worlds.json';
  const OLD = `<meta name="webverse-worlds-feed" content="${OLD_FEED}">`;
  const oldBody = { worlds: [{ title: 'From the old feed', url: 'https://worlds.example/w/w_old/index.veml', picture: null }] };
  const section = (): HTMLElement | null => document.querySelector<HTMLElement>('.outer-service-worlds:not([hidden])');
  const titles = (within: Element): string[] => [...within.querySelectorAll('.outer-world-title')].map((n) => n.textContent ?? '');

  it('has a section under the service\'s name with its feed, and More on it linking home', async () => {
    serve({ ...service(), [OLD_FEED]: () => json(oldBody) });
    await enter(WORLD, NAMED + OLD);
    // The feed waits for the panel: nothing is asked for a list nobody opened.
    expect(askedFor(FEED)).toHaveLength(0);
    byId('outer-worlds').click();
    await vi.waitFor(() => expect(section()).not.toBeNull());
    const part = section()!;
    expect(part.closest('#outer-lobby')).not.toBeNull();
    expect(part.querySelector('h3')?.textContent).toBe('Harbor');
    expect(titles(part)).toEqual(['City block at dusk']);
    const more = part.querySelector<HTMLAnchorElement>('a')!;
    expect([more.textContent, more.href, more.target, more.rel]).toEqual(['More on Harbor', HOME, '_blank', 'noopener noreferrer']);
    const { init } = askedFor(FEED)[0]!;
    expect([init?.credentials, init?.redirect, init?.referrerPolicy]).toEqual(['omit', 'error', 'no-referrer']);
    // The service's feed takes the place of the one the build named.
    expect(askedFor(OLD_FEED)).toHaveLength(0);
    // Before the visitor's own lists, which are as they were.
    expect(part.compareDocumentPosition(byId('outer-recent-heading')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    byId('outer-worlds').click();
    byId('outer-worlds').click();
    await settle();
    expect(askedFor(FEED)).toHaveLength(1);
    expect(document.querySelectorAll('.outer-service-worlds')).toHaveLength(1);
  });

  it('opens a world picked from the section', async () => {
    serve(service());
    await enter();
    byId('outer-worlds').click();
    await vi.waitFor(() => expect(section()).not.toBeNull());
    section()!.querySelector<HTMLButtonElement>('button[data-world-url]')!.click();
    expect(window.location.hash).toContain(encodeURIComponent(`${ORIGIN}/w/w_dusk/index.veml`).slice(0, 12));
    expect(document.querySelector('iframe')?.src).toContain('w_dusk');
  });

  it('keeps the feed the build named when the file names none', async () => {
    serve({ ...service({ ...WHOLE, feed: undefined }), [OLD_FEED]: () => json(oldBody) });
    await enter(WORLD, NAMED + OLD);
    byId('outer-worlds').click();
    await vi.waitFor(() => expect(askedFor(OLD_FEED)).toHaveLength(1));
    await vi.waitFor(() => expect(titles(byId('outer-lobby-list'))).toContain('From the old feed'));
    expect(askedFor(FEED)).toHaveLength(0);
  });

  it('keeps the feed the build named when the file cannot be read', async () => {
    serve({ [FILE]: () => json('nonsense'), [OLD_FEED]: () => json(oldBody) });
    await enter(WORLD, NAMED + OLD);
    byId('outer-worlds').click();
    await vi.waitFor(() => expect(titles(byId('outer-lobby-list'))).toContain('From the old feed'));
  });

  it('asks no feed on another origin, whatever the file says', async () => {
    const other = 'https://feeds.other.example/worlds.json';
    serve({ ...service({ ...WHOLE, feed: other }), [other]: () => json(FEED_BODY) });
    await enter();
    byId('outer-worlds').click();
    await settle();
    expect(askedFor(other)).toHaveLength(0);
  });

  it('shows a feed\'s titles as text, and no world it would not open', async () => {
    serve(
      service(WHOLE, {
        worlds: [
          { title: '<img src=x onerror=alert(1)>', url: `${ORIGIN}/w/w_a/index.veml`, picture: null },
          { title: 'Script', url: 'javascript:alert(1)', picture: null },
        ],
      }),
    );
    await enter();
    byId('outer-worlds').click();
    await vi.waitFor(() => expect(section()).not.toBeNull());
    expect(titles(section()!)).toEqual(['<img src=x onerror=alert(1)>']);
    expect(section()!.querySelector('img')).toBeNull();
  });
});
