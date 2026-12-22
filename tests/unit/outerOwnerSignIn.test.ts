// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world whose store names its own pass issuer asks the page around its
 * frame to sign the visitor in, through the page as a browser drives it: a
 * frame, its start, and the one port the page gave it.
 *
 *  - the frame only asks. The page asks the visitor, in its own notice,
 *    naming the store and where they would sign in, and a window opens only
 *    on a click on the page's own button: nothing a frame sends opens one;
 *  - the page offers only for a pass issuer its own settings list, and only
 *    when the store vouches for the document the page itself fetched, after
 *    any redirect;
 *  - nothing secret is in the window's address;
 *  - the pass goes on the port of the frame that asked and nowhere else, and
 *    is made for the store that vouched;
 *  - a world closed meanwhile gets no pass, and none is made for it;
 *  - the code is fetched with the first ask, not with the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META } from '../../src/outer/outerCore';
import { heard, isStoreOrigin, MAX_ASKS_PER_FRAME, OFFER_ARMS_AFTER_MS, OWNER_STRINGS } from '../../src/outer/ownerSignIn';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { secretOf } from '../../src/host/portHost';

const WORLD = 'https://worlds.example/a/world.veml';
const OTHER = 'https://other.example/b/world.veml';
const STORE = 'https://wos.example';
const DESC = 'https://worlds.example/a/placements.json';
const PASSES = 'https://passes.example';
const ISSUER = 'https://identity.example/auth/v1';
const ASK = { type: 'sign-in', id: 7, issuer: PASSES, audience: 'bosun', resource: STORE, description: DESC };
const OFFER = OWNER_STRINGS.asks('wos.example', 'identity.example');

let page: OuterPage | undefined;
/** Every address the page asked for, and the body it sent there. */
let fetched: Array<{ url: string; body: string }> = [];
/** What the store's vouching file lists the description for. */
let documents: string[] = [WORLD];
/** Where the world's document really came from, when its address answered with a redirect. */
let landed: string | null = null;
/** Where the issuer says it signs people in. */
let authorize = `${ISSUER}/authorize`;
/** What the pass issuer answers an exchange with. */
let exchange: () => Response = () => json({ access_token: 'pay.sig' });
/** Run as the pass issuer is asked for a pass, before it answers. */
let duringExchange: (() => void) | undefined;
/** The store's vouching file, however its address was written: with a second slash, or in the clear. */
const isVouchingFile = (url: string): boolean => /^https?:\/\/wos\.example\/+\.well-known\/placement-writes\.json$/.test(url);
let listed: Array<{ issuer: string; tokenEndpoint: string }> = [];
let opened: string[] = [];
let popup: Window;

function mount(): OuterPage {
  document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example">`;
  document.body.innerHTML = '';
  window.history.replaceState(null, '', window.location.pathname + formatWorldUrlHash(WORLD));
  page = mountOuterPage(window, document, { activation: () => true, now: () => 0, spare: false, migrate: false });
  return page;
}

const theFrame = (): HTMLIFrameElement => {
  const all = [...document.querySelectorAll('iframe')].filter((f) => f.id !== 'popup');
  if (all.length !== 1) throw new Error(`expected one frame, found ${all.length}`);
  return all[0]!;
};

const post = (data: unknown, source: Window | null, origin = 'null'): void => void window.dispatchEvent(new MessageEvent('message', { data, origin, source }));

/** Start the frame as StraightFour does: `ready` with the secret; the port the page hands back, begun. */
async function start(frame: HTMLIFrameElement): Promise<{ port: MessagePort; heard: Array<Record<string, unknown>> }> {
  const sent: unknown[][] = [];
  const win = frame.contentWindow!;
  win.postMessage = ((_message: unknown, _target: string, transfer?: unknown[]) => void sent.push(transfer ?? [])) as typeof win.postMessage;
  post({ type: 'ready', secret: secretOf(new URL(frame.src).hash) }, win);
  const port = sent[0]![0] as MessagePort;
  const heard: Array<Record<string, unknown>> = [];
  port.onmessage = (m) => void heard.push(m.data as Record<string, unknown>);
  await vi.waitFor(() => expect(heard.some((d) => d.type === 'begin')).toBe(true));
  heard.length = 0;
  return { port, heard };
}

const wait = (ms = 80): Promise<void> => new Promise((r) => setTimeout(r, ms));
const notice = (): string => document.getElementById('outer-notice-text')?.textContent ?? '';
const button = (): HTMLButtonElement => document.getElementById('outer-notice-act') as HTMLButtonElement;
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}
/** The page has asked the visitor, and its button takes a click. */
async function offered(): Promise<void> {
  await vi.waitFor(() => expect(notice()).toBe(OFFER));
  await wait(OFFER_ARMS_AFTER_MS + 30);
}
/** A frame asks, the page offers, and the visitor clicks the page's button. */
async function signingIn(): Promise<{ port: MessagePort; heard: Array<Record<string, unknown>> }> {
  mount();
  const started = await start(theFrame());
  started.port.postMessage(ASK);
  await offered();
  button().click();
  expect(opened).toHaveLength(1);
  return started;
}
/** The sign-in's return page hands the code back, as signin-done.js does, from the window the page opened. */
const comeBack = (state: string | null, from: Window | null = popup, origin = window.location.origin): void => post({ type: 'sign-in:return', code: 'the-code', state, error: null }, from, origin);
const stateOf = (address: string): string | null => new URL(address).searchParams.get('state');

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  duringExchange = undefined;
  fetched = [];
  documents = [WORLD];
  landed = null;
  authorize = `${ISSUER}/authorize`;
  exchange = () => json({ access_token: 'pay.sig' });
  listed = [{ issuer: PASSES, tokenEndpoint: `${PASSES}/token` }];
  opened = [];
  const made = document.createElement('iframe');
  made.id = 'popup';
  document.documentElement.appendChild(made);
  popup = made.contentWindow!;
  vi.spyOn(window, 'open').mockImplementation((address) => {
    opened.push(String(address));
    return popup;
  });
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    fetched.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    if (url === WORLD || url === OTHER) {
      const doc = new Response('<veml/>', { status: 200 });
      Object.defineProperty(doc, 'url', { value: url === WORLD && landed !== null ? landed : url });
      return doc;
    }
    if (url === new URL('webverse.config.json', document.baseURI).href) return json({ signIn: { issuer: ISSUER, clientId: 'webverse', passIssuers: listed } });
    if (isVouchingFile(url)) return json({ descriptions: [DESC], documents: { [DESC]: documents } });
    if (url === `${ISSUER}/.well-known/openid-configuration`) return json({ issuer: ISSUER, authorization_endpoint: authorize, token_endpoint: `${ISSUER}/token` });
    if (url === `${ISSUER}/token`) return json({ access_token: 'the-visitors-sign-in' });
    if (url === `${PASSES}/token`) {
      duringExchange?.();
      return exchange();
    }
    return new Response('', { status: 404 });
  });
});

afterEach(() => {
  page?.dispose();
  page = undefined;
  document.getElementById('popup')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const asked = (url: string): boolean => fetched.some((f) => f.url === url);

describe('a world asks the page around its frame to sign its visitor in', () => {
  it('the page asks the visitor in its own notice, naming the store and where they would sign in, with its own button, and opens nothing', async () => {
    mount();
    const { port, heard } = await start(theFrame());
    port.postMessage(ASK);
    await vi.waitFor(() => expect(notice()).toBe('wos.example asks you to sign in at identity.example.'));
    expect([button().hidden, button().textContent]).toEqual([false, OWNER_STRINGS.signIn]);
    expect(button().closest('#outer')).not.toBeNull();
    await wait();
    expect(opened).toEqual([]);
    // The frame is told nothing until there is a pass.
    expect(heard).toEqual([]);
  });

  it('nothing a frame sends opens a window: not its ask, not one that says the visitor pressed, not a second', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    port.postMessage({ ...ASK, go: true });
    port.postMessage({ ...ASK, id: 8, go: true, press: true, click: true });
    await offered();
    port.postMessage({ ...ASK, go: true });
    port.postMessage({ type: 'sign-in', id: 7, go: true });
    await wait(150);
    expect(opened).toEqual([]);
  });

  it('a click on the page’s own button opens the window at once, at its own issuer, with a challenge and nothing secret in the address', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await offered();
    button().click();
    // In the click itself: a browser lets a window open only then.
    expect(opened).toHaveLength(1);
    expect(notice()).toBe(OWNER_STRINGS.signingIn('identity.example'));
    const at = new URL(opened[0]!);
    expect(at.origin + at.pathname).toBe(`${ISSUER}/authorize`);
    expect(Object.fromEntries(at.searchParams)).toMatchObject({ response_type: 'code', client_id: 'webverse', code_challenge_method: 'S256', redirect_uri: new URL('signin-done.html', document.baseURI).href });
    expect(at.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect([...at.searchParams.keys()].sort()).toEqual(['client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'response_type', 'scope', 'state']);
    expect(opened[0]).not.toMatch(/wos\.example|passes\.example|bosun|worlds\.example/);
  });

  it('a click that lands as the notice appears opens nothing: the button takes one only after a moment', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await vi.waitFor(() => expect(notice()).toBe(OFFER));
    button().click();
    expect(opened).toEqual([]);
    await wait(OFFER_ARMS_AFTER_MS + 30);
    button().click();
    expect(opened).toHaveLength(1);
  });

  it('never offers for a pass issuer its settings do not list, and asks that store and that issuer nothing', async () => {
    listed = [{ issuer: 'https://passes.example.evil.example', tokenEndpoint: `${PASSES}/token` }, { issuer: `${PASSES}/`, tokenEndpoint: `${PASSES}/token` }];
    mount();
    const { port, heard } = await start(theFrame());
    port.postMessage(ASK);
    await wait(150);
    expect([notice(), heard, opened]).toEqual(['', [], []]);
    expect(fetched.some((f) => isVouchingFile(f.url))).toBe(false);
    expect(fetched.some((f) => f.url.startsWith(ISSUER))).toBe(false);
  });

  it('never offers for a store that does not list the world this page opened, whatever the frame says of itself', async () => {
    documents = [OTHER];
    mount();
    const { port } = await start(theFrame());
    port.postMessage({ ...ASK, world: OTHER, document: OTHER });
    await wait(150);
    expect(fetched.some((f) => isVouchingFile(f.url))).toBe(true);
    expect([notice(), opened]).toEqual(['', []]);
  });

  it('goes by where the document really came from: a listed address that redirects to another document gets nothing', async () => {
    // The store lists the address the page was given, and its whole site; the document came from somewhere else.
    landed = 'https://evil.example/x/world.veml';
    documents = [WORLD, 'https://worlds.example'];
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await wait(150);
    expect(fetched.some((f) => isVouchingFile(f.url))).toBe(true);
    expect([notice(), opened]).toEqual(['', []]);
  });

  it('and a document the store lists by where it really came from is offered', async () => {
    landed = 'https://worlds.example/a/v2/world.veml';
    documents = [landed];
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await vi.waitFor(() => expect(notice()).toBe(OFFER));
  });

  it('takes a store only as an origin: an address with a path, or one not https, is no store', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage({ ...ASK, resource: `${STORE}/` });
    port.postMessage({ ...ASK, id: 8, resource: 'http://wos.example' });
    await wait(150);
    expect(notice()).toBe('');
    expect(fetched.some((f) => isVouchingFile(f.url))).toBe(false);
  });

  it('takes a store on this machine in the clear only when the page itself is on this machine', () => {
    for (const store of ['http://localhost:8787', 'http://127.0.0.1:8787']) {
      expect(isStoreOrigin(store, 'localhost')).toBe(true);
      expect(isStoreOrigin(store, '127.0.0.1')).toBe(true);
      expect(isStoreOrigin(store, 'webverse.example')).toBe(false);
      expect(isStoreOrigin(store, 'localhost.webverse.example')).toBe(false);
    }
    expect(isStoreOrigin('https://wos.example', 'webverse.example')).toBe(true);
    expect(isStoreOrigin('https://wos.example/', 'webverse.example')).toBe(false);
    expect(isStoreOrigin('http://wos.example', 'localhost')).toBe(false);
  });

  it('does not hear an ask posted at its window, by the frame or anyone', async () => {
    mount();
    const frame = theFrame();
    await start(frame);
    post(ASK, frame.contentWindow);
    post({ worldFrame: 1, ...ASK }, frame.contentWindow);
    post(ASK, window);
    await wait(150);
    expect(notice()).toBe('');
    expect(asked(new URL('webverse.config.json', document.baseURI).href)).toBe(false);
  });

  it('asks the visitor only so many times for one frame', async () => {
    mount();
    const { port } = await start(theFrame());
    for (let i = 0; i < MAX_ASKS_PER_FRAME; i++) {
      port.postMessage({ ...ASK, id: i });
      await vi.waitFor(() => expect(notice()).toBe(OFFER));
      document.getElementById('outer-notice-close')!.click();
      expect(notice()).toBe('');
    }
    port.postMessage({ ...ASK, id: 99 });
    await wait(150);
    expect(notice()).toBe('');
  });

  it('offers nothing where the issuer says it signs people in on this page’s own origin', async () => {
    authorize = `${window.location.origin}/authorize`;
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await wait(200);
    expect([notice(), opened]).toEqual(['', []]);
  });

  it('hands the pass, made for that store, to the frame that asked, as exactly a type, its id and the pass, and keeps nothing', async () => {
    const { heard } = await signingIn();
    comeBack(stateOf(opened[0]!));
    await vi.waitFor(() => expect(heard).toEqual([{ type: 'sign-in', id: 7, pass: 'pay.sig' }]));
    expect(notice()).toBe(OWNER_STRINGS.signedIn);
    const redeem = new URLSearchParams(fetched.find((f) => f.url === `${ISSUER}/token`)!.body);
    expect([redeem.get('grant_type'), redeem.get('code')]).toEqual(['authorization_code', 'the-code']);
    expect(redeem.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const traded = new URLSearchParams(fetched.find((f) => f.url === `${PASSES}/token`)!.body);
    expect([traded.get('subject_token'), traded.get('audience'), traded.get('resource')]).toEqual(['the-visitors-sign-in', 'bosun', STORE]);
    // The visitor's sign-in went to the listed pass issuer's own endpoint and nowhere else.
    expect(fetched.filter((f) => f.body.includes('the-visitors-sign-in')).map((f) => f.url)).toEqual([`${PASSES}/token`]);
    const stored = [window.localStorage, window.sessionStorage].map((s) => JSON.stringify(Object.entries(s))).join(' ');
    expect(stored).not.toMatch(/pay\.sig|the-visitors-sign-in|verifier/);
    expect(window.location.href).not.toMatch(/pay\.sig|the-code/);
  });

  it('a second click opens no second window: one offer is one sign-in', async () => {
    await signingIn();
    button().click();
    expect(opened).toHaveLength(1);
  });

  it('takes a return only from the window it opened, on its own origin: any other is not heard, and the true one still is', async () => {
    const { heard } = await signingIn();
    const state = stateOf(opened[0]!);
    comeBack(state, theFrame().contentWindow);
    comeBack(state, popup, 'https://identity.example');
    comeBack(state, null);
    await wait();
    expect(asked(`${ISSUER}/token`)).toBe(false);
    expect(heard).toEqual([]);
    comeBack(state);
    await vi.waitFor(() => expect(heard).toEqual([{ type: 'sign-in', id: 7, pass: 'pay.sig' }]));
  });

  it('a return with another state than it sent redeems nothing', async () => {
    const { heard } = await signingIn();
    comeBack('another-state');
    await vi.waitFor(() => expect(notice()).toBe(OWNER_STRINGS.unfinished));
    expect(asked(`${ISSUER}/token`)).toBe(false);
    expect(heard).toEqual([]);
  });

  it('a world closed before the visitor answered leaves no button that opens a window', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage(ASK);
    await offered();
    page!.open(OTHER);
    expect(notice()).not.toBe(OFFER);
    button().click();
    expect(opened).toEqual([]);
  });

  it('a world closed while its visitor signed in gets no pass, and none is made for it', async () => {
    const { heard } = await signingIn();
    page!.open(OTHER);
    comeBack(stateOf(opened[0]!));
    await wait(150);
    expect(heard.filter((d) => d.type === 'sign-in')).toEqual([]);
    expect(asked(`${PASSES}/token`)).toBe(false);
    // The world opened after it is told nothing either.
    const next = await start(theFrame());
    await wait();
    expect(next.heard.filter((d) => d.type === 'sign-in')).toEqual([]);
  });

  it('a world closed while its pass was being made is not said to be signed in, and the next world is told nothing', async () => {
    await signingIn();
    duringExchange = () => page!.open(OTHER);
    comeBack(stateOf(opened[0]!));
    await vi.waitFor(() => expect(asked(`${PASSES}/token`)).toBe(true));
    await wait(150);
    expect(notice()).not.toBe(OWNER_STRINGS.signedIn);
    const next = await start(theFrame());
    await wait();
    expect(next.heard.filter((d) => d.type === 'sign-in')).toEqual([]);
  });

  it('the pass issuer refusing the exchange is said, and no pass is handed over', async () => {
    exchange = () => json({ error: 'invalid_target' }, 400);
    const { heard } = await signingIn();
    comeBack(stateOf(opened[0]!));
    await vi.waitFor(() => expect(notice()).toBe(OWNER_STRINGS.notYours));
    expect(heard).toEqual([]);
  });
});

describe('the page’s button, were the page to leave it up', () => {
  // The page's notice drops a button once it is used or its world closes. The button does not rely on that.
  const offer = async (on: () => boolean): Promise<() => void> => {
    const runs: Array<() => void> = [];
    const fetchedDocument = Promise.resolve({ url: WORLD, finalUrl: WORLD, status: 200, contentType: null, text: '<veml/>' });
    heard({}, ASK, () => (on() ? fetchedDocument : null), { post: () => true }, window, (_text, _link, act) => void (act && runs.push(act.run)));
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    await wait(OFFER_ARMS_AFTER_MS + 30);
    return runs[0]!;
  };

  it('opens one window however often it is clicked', async () => {
    const click = await offer(() => true);
    click();
    click();
    expect(opened).toHaveLength(1);
  });

  it('opens none once its world is no longer the one on show', async () => {
    let on = true;
    const click = await offer(() => on);
    on = false;
    click();
    expect(opened).toEqual([]);
  });
});

describe('the page’s first paint holds no sign-in', () => {
  const dir = join(__dirname, '../../src/outer');
  const sources = readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') }));
  const own = sources.find((s) => s.name === 'ownerSignIn.ts')!.text;

  it('the code that signs in is a file of its own, named in one place, which the page fetches only when a frame asks', () => {
    const naming = sources.filter((s) => /ownerSignIn/.test(s.text) && s.name !== 'ownerSignIn.ts');
    expect(naming.map((s) => s.name)).toEqual(['outerPage.ts']);
    const page = naming[0]!.text;
    expect(page.match(/ownerSignIn/g)).toHaveLength(1);
    // Asked only for something a frame sent on its port, of the type this is.
    expect(page).toMatch(/if \(type === 'sign-in'\) void import\('\.\/ownerSignIn'\)\.then\(\(h\) => h\.heard\(frame, data, /);
    // It shares its file with nothing: what asks a host for an edit pass is fetched apart, and read for a sign-in as before.
    expect(existsSync(join(dir, 'frameAsks.ts'))).toBe(false);
    expect(page).toMatch(/import\('\.\.\/net\/editPassStart'\)/);
    expect(own).not.toMatch(/editPass/);
  });

  it('the page keeps nothing of a sign-in: the module touches neither of the browser’s stores', () => {
    expect(own).not.toMatch(/localStorage|sessionStorage|indexedDB|\.cookie|tabNotes|hostStorage|outerStore/);
    expect(own).not.toMatch(/location\.(assign|replace|href)/);
  });

  it('whether the browser saw a press is never asked: a press in a frame counts for the page too, so only the page’s own button does', () => {
    expect(own).not.toMatch(/activation|userActivation/);
    expect(sources.find((s) => s.name === 'outerPage.ts')!.text).not.toMatch(/h\.heard\(frame, data, [^;]*activation/);
  });
});
