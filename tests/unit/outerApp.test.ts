// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The page around a world frame as a visitor uses it: the world they land
 * in, the bar, the worlds on offer, signing in, and opening a file. And what
 * never happens: the visitor's sign-in reaching a frame.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountOuterPage, type BlendDeps, type HandoffDeps, type OuterPage, type OuterPageOptions } from '../../src/outer/outerPage';
import { HANDOFF_META, mayHandTo } from '../../src/outer/outerPolicy';
import { narrowFormAction } from '../../src/outer/narrowPolicy';
import { PENDING_KEY, type Handover, type HandoverWorld } from '../../src/outer/handoff';
import { BLENDER_META, FRESH_PER_MINUTE, FRAME_ALLOW, WORLD_FRAME_SANDBOX, FRAMES_DOMAIN_META, barAddress, linkedWorld, placeLink, readBarInput } from '../../src/outer/outerCore';
import { LOBBY_META, WORLDS_LIST_ID } from '../../src/outer/lobby';
import { IMPORT_PAGE, mayOpenWindow } from '../../src/outer/outerImport';
import { STRINGS } from '../../src/outer/outerStrings';
import { ADDED_NOTE_KEY, EDIT_FLOW_KEY, HANDED_OFF_KEY, NOTED_KEYS, STORED_KEYS, WORLD_PASS_KEY, YOUR_PLACES_KEY } from '../../src/outer/outerStore';
import { frameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import { importHandoff, importSignal, readImportHandoff, readImportModels, type ImportHandoff } from '../../src/import/importHandoff';
import { isPoseAsk, poseAnswer, readPlaceRequest } from '../../src/import/placeChoices';
import { askPicture, isPictureAsk, pictureAnswer } from '../../src/import/pictureAsk';
import { PLACE_STRINGS } from '../../src/outer/placeStrings';
import { secretOf } from '../../src/host/portHost';
import { formatWorldUrlHash, parseWorldUrlHash } from '../../src/navigation/worldUrlHash';

const WORLD = 'https://worlds.example/a/world.veml';
const OTHER = 'https://other.example/b/world.veml';
const LOBBY = 'https://lobby.example/lobby/index.veml';
const SAMPLES = [
  { title: 'Harbor Town', url: 'https://worlds.example/harbor/world.veml', picture: 'https://worlds.example/harbor/thumb.jpg' },
  { title: 'Overlook', url: 'https://hills.example/overlook/world.veml' },
];

/** The service a world is handed to, as the host page names it, and the policy that lets a form go there. */
const SERVICE = 'https://publish.example/handoff';
const SERVICE_ORIGIN = 'https://publish.example';
/** What the deployment says of its own service: what Get a link does there, and what the tick does. The page has no such words of its own. */
const SAYS = 'Get a link puts it on Publish Example, free, where anyone can find it.';
const TICK = 'Tick it and only people you name there can come in.';
const policyFor = (formAction: string): string => `default-src 'none'; script-src 'self'; form-action ${formAction}`;
/**
 * The policy a build writes for a page that hands worlds over: in the markup a form may go to any https site,
 * and the page asks nobody but itself for anything. The page narrows the first itself as it starts.
 */
const builtPolicy = (origins: readonly string[]): string => `default-src 'none'; script-src 'self'; connect-src 'self'; form-action https: ${origins.join(' ')}`;
/** How many times the page asked the browser to load it again. */
let reloads = 0;
const STATE = 'S'.repeat(32);
const PUBLISHED = 'https://publish.example/w/w_1/index.veml';
const PUBLISHED_PAGE = 'https://publish.example/w/w_1';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const BUILT: ImportHandoff = {
  title: 'Loft',
  files: [
    { path: 'index.veml', bytes: bytes('<veml/>') },
    { path: 'assets/model.glb', bytes: bytes('glTF') },
  ],
};

/** What a frame's window was sent. A frame in this page is a fake window that records it. */
interface Sent {
  frame: HTMLIFrameElement;
  data: unknown;
  target: unknown;
}
let sent: Sent[] = [];
/** Each `begin` the page sent a frame on its port, in order. */
let begun: Array<Record<string, unknown>> = [];
const fakeWindows = new WeakMap<HTMLIFrameElement, object>();
const realContentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;

let page: OuterPage | undefined;
/** What the page keeps between visits: emptied before each test, kept across the mounts within one. */
let kept = new Map<string, string>();
/** What the tab notes for itself until it is closed. */
let noted = new Map<string, string>();
/** The hand-over as the page is handed it: what it kept, what it submitted, and what there is to take back. */
interface FakeHandoff extends HandoffDeps {
  keptWorlds: HandoverWorld[];
  /** Where the page sent the tab by a plain navigation, with no form. */
  went: string[];
  submitted: Handover[];
  taken: number;
  /** How many times the page asked for whatever is kept to be forgotten. */
  forgotten: number;
  waiting: HandoverWorld | null;
}
let handoff: FakeHandoff;
/** Where the page sent the tab of its own accord: to a world's host for a pass. */
let left: string[] = [];
function fakeHandoff(): FakeHandoff {
  const made: FakeHandoff = {
    keptWorlds: [],
    went: [],
    submitted: [],
    taken: 0,
    forgotten: 0,
    waiting: null,
    forget: async () => {
      made.forgotten += 1;
      made.waiting = null;
    },
    notes: {
      getItem: (key) => noted.get(key) ?? null,
      setItem: (key, value) => void noted.set(key, value),
      removeItem: (key) => void noted.delete(key),
    },
    random: (into) => into.fill(7),
    // A frame that never answers the question for a picture is not waited on for long here.
    pictureWaitMs: 40,
    keep: async (world) => {
      made.keptWorlds.push(world);
      return true;
    },
    take: async () => {
      made.taken += 1;
      const world = made.waiting;
      made.waiting = null;
      return world;
    },
    go: (address) => void made.went.push(address),
    submit: (handover) => void made.submitted.push(handover),
  };
  return made;
}

/** The ticket the service gives a signed-in visitor in these tests. */
const TICKET = 'tk_0123456789.ABC-xyz';
/** What the page was last mounted with, so a test can bring the tab back to the same page. */
let lastMount: Parameters<typeof mount>[0] = {};
/**
 * The service answering step 1 for a signed-in visitor: the tab comes back to this page, loaded again, with
 * `handoff=ready`, the state it sent and a ticket. What the page kept is there to take.
 */
function comeBackReady(o: { state?: string; ticket?: string } = {}): void {
  const asked = new URL(handoff.went[handoff.went.length - 1]!);
  page?.dispose();
  handoff.waiting = handoff.keptWorlds[handoff.keptWorlds.length - 1] ?? null;
  mount({ ...lastMount, search: '', hash: `#handoff=ready&state=${o.state ?? asked.searchParams.get('state')}&ticket=${o.ticket ?? TICKET}` });
}
/** Get a link pressed by a signed-in visitor, through to the form: asked, answered ready, and sent. */
async function handedOver(): Promise<void> {
  await until(() => handoff.went.length >= 1);
  comeBackReady();
  await until(() => handoff.submitted.length === 1);
}

/** A window the page opened for a Blender file: where, what it was posted, and whether the page closed it. */
interface FakeBlendWindow {
  url: string;
  closed: boolean;
  posted: Array<{ data: unknown; target: string }>;
}
/** Blender's windows, as the page is handed them. */
interface FakeBlend extends BlendDeps {
  opened: FakeBlendWindow[];
  /** How many times the page asked for a window, opened or not. */
  asked: number;
  runtime: boolean;
  blockWindows: boolean;
}
let blend: FakeBlend;

function fakeBlend(): FakeBlend {
  const made: FakeBlend = {
    opened: [],
    asked: 0,
    runtime: true,
    blockWindows: false,
    available: async () => made.runtime,
    openWindow: (url) => {
      made.asked += 1;
      if (made.blockWindows) return null;
      const w: FakeBlendWindow = { url, closed: false, posted: [] };
      made.opened.push(w);
      return { is: (source) => source === w, post: (data, target) => void w.posted.push({ data, target }), close: () => void (w.closed = true) };
    },
  };
  return made;
}

async function until(ok: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`condition never held within ${ms}ms`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

/**
 * `service`: the hand-over address the host page names, null for none. `policy` and `referrer`: the page's own two
 * lines of markup that decide whether a form may leave it; by default they let one go to the service named.
 */
function mount(
  o: {
    hash?: string;
    search?: string;
    lobby?: string | null;
    samples?: unknown;
    service?: string | null;
    /** Several services, each with the name the host page gives it; in place of `service`. */
    services?: ReadonlyArray<{ name?: string; address: string; says?: string; tick?: string; terms?: string; privacy?: string }>;
    policy?: string;
    referrer?: string;
    /** False for a page whose entry never narrowed its policy, which a built page always does first. */
    narrow?: boolean;
    options?: OuterPageOptions;
    /** The address Blender's windows open at (`webverse-blender`); null for a page that names none. */
    blender?: string | null;
    /** The sign-in the page names (`webverse-sign-in`); none by default. */
    signIn?: string;
  } = {},
): OuterPage {
  lastMount = o;
  left = [];
  const lobby = o.lobby === undefined ? LOBBY : o.lobby;
  const service = o.service === undefined ? SERVICE : o.service;
  const named: ReadonlyArray<{ name?: string; address: string; says?: string; tick?: string; terms?: string; privacy?: string }> =
    o.services ?? (service === null ? [] : [{ address: service, says: SAYS, tick: TICK }]);
  const attr = (name: string, value: string | undefined): string => (value === undefined ? '' : ` ${name}="${value}"`);
  const origins = [...new Set(named.map((s) => { try { return new URL(s.address).origin; } catch { return SERVICE_ORIGIN; } }))];
  document.head.innerHTML =
    `<meta name="${FRAMES_DOMAIN_META}" content="frames.example">` +
    (o.blender === null ? '' : `<meta name="${BLENDER_META}" content="${o.blender ?? blenderBase()}">`) +
    (lobby === null ? '' : `<meta name="${LOBBY_META}" content="${lobby}">`) +
    (o.signIn === undefined ? '' : `<meta name="webverse-sign-in" content="${o.signIn}">`) +
    named.map((s) => `<meta name="${HANDOFF_META}" content="${s.address}"${attr('data-name', s.name)}${attr('data-says', s.says)}${attr('data-tick', s.tick)}${attr('data-terms', s.terms)}${attr('data-privacy', s.privacy)}>`).join('') +
    `<meta http-equiv="Content-Security-Policy" content="${o.policy ?? (named.length === 0 ? policyFor("'none'") : builtPolicy(o.services ? origins : [SERVICE_ORIGIN]))}">` +
    `<meta name="referrer" content="${o.referrer ?? (named.length === 0 ? 'no-referrer' : 'strict-origin')}">`;
  document.body.innerHTML = '';
  const list = document.createElement('script');
  list.type = 'application/json';
  list.id = WORLDS_LIST_ID;
  list.textContent = JSON.stringify(o.samples ?? SAMPLES);
  document.head.appendChild(list);
  window.history.replaceState(null, '', window.location.pathname + (o.search ?? '') + (o.hash ?? ''));
  // As the page's entry does, before anything else: the policy is narrowed to the services built in and kept.
  if (o.narrow !== false) narrowFormAction(document, o.options?.storage === null ? null : (kept.get('webverse.outer.added') ?? null));
  page = mountOuterPage(window, document, {
    activation: () => true,
    now: () => 0,
    // No spare StraightFour and no migration here: these tests are of the one framed (the spare's and the
    // migration's own are in outerPage.test.ts and oldValues.test.ts).
    spare: false,
    migrate: false,
    blend,
    handoff,
    reload: () => void (reloads += 1),
    leave: (address) => void left.push(address),
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    },
    ...o.options,
  });
  return page;
}

const frames = (): HTMLIFrameElement[] => [...document.querySelectorAll('iframe')];
const theFrame = (): HTMLIFrameElement => {
  const all = frames();
  if (all.length !== 1) throw new Error(`expected one frame, found ${all.length}`);
  return all[0]!;
};
const worldIn = (frame: HTMLIFrameElement): string | null => parseWorldUrlHash(new URL(frame.src).hash);
const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node as T;
};
const shown = (id: string): boolean => {
  for (let at: HTMLElement | null = byId(id); at; at = at.parentElement) if (at.hidden) return false;
  return true;
};
const pageState = (): string | null => document.body.getAttribute('data-outer-state');
/**
 * A browser with full screen, which jsdom lacks: what was asked, and a way to say what is full screen now, as
 * the browser does with `fullscreenchange`. Taken away again after each test.
 */
const stubFullScreen = () => {
  const asked = { entered: [] as Element[], left: 0, set: (_: Element | null) => undefined as void };
  let now: Element | null = null;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => now });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    value: () => {
      asked.left += 1;
      return Promise.resolve();
    },
  });
  Object.defineProperty(Element.prototype, 'requestFullscreen', {
    configurable: true,
    value(this: Element) {
      asked.entered.push(this);
      return Promise.resolve();
    },
  });
  asked.set = (element) => {
    now = element;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  return asked;
};
afterEach(() => {
  for (const name of ['fullscreenElement', 'fullscreenEnabled', 'exitFullscreen']) delete (document as unknown as Record<string, unknown>)[name];
  delete (Element.prototype as unknown as Record<string, unknown>).requestFullscreen;
});
/** What the bar's field holds, as it stands. */
const inBar = (): string => byId<HTMLInputElement>('outer-address').value;
/** A world made from a file is shown at the frame address, as every world is. */
const importOrigin = (): string => `${window.location.protocol}//frames.example${window.location.port ? `:${window.location.port}` : ''}`;
/** The address Blender's windows open at: one of their own. */
const blenderOrigin = (): string => 'https://convert.example';
const blenderBase = (): string => `${blenderOrigin()}/`;

/** Each frame's end of the port WebVerse handed it at start. */
const startedPorts = new WeakMap<HTMLIFrameElement, MessagePort>();
/** Every such port, closed after each test so none delivers into the next. */
const openPorts: MessagePort[] = [];
/** Frames whose StraightFour has said `ready`: once each, as a second would be a breach. */
const readied = new WeakSet<HTMLIFrameElement>();
/** The frame's StraightFour starting as it does: `ready` with the secret in its address, once. */
function handshake(frame: HTMLIFrameElement): void {
  if (readied.has(frame)) return;
  readied.add(frame);
  const secret = secretOf(new URL(frame.src).hash);
  if (secret === null) return;
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'ready', secret }, origin: 'null', source: frame.contentWindow as MessageEventSource | null }));
}

function post(data: unknown, from: { source?: unknown; origin?: string } = {}): void {
  const frame = frames()[0];
  if (frame) handshake(frame);
  // A world a file's frame made comes back on its port, as StraightFour sends it there.
  const port = frame ? startedPorts.get(frame) : undefined;
  if (port && from.source === undefined && from.origin === undefined && readImportHandoff(data) !== null) {
    port.postMessage(data);
    return;
  }
  const source = from.source === undefined ? (frame?.contentWindow ?? null) : from.source;
  // A frame with no rights posts at "null".
  const origin = from.origin ?? (!frame || !/\ballow-same-origin\b/.test(frame.getAttribute('sandbox') ?? '') ? 'null' : new URL(frame.src).origin);
  window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as MessageEventSource | null }));
}
const say = (message: FrameMessage, from?: Parameters<typeof post>[1]): void => post(frameMessage(message), from);
const type = (text: string): void => {
  byId<HTMLInputElement>('outer-address').value = text;
  byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
};
const worldButtons = (): HTMLButtonElement[] => [...byId('outer-lobby-list').querySelectorAll<HTMLButtonElement>('button[data-world-url]')];
/** A visitor's file opened, converted by its frame, and its card on show. */
const makeWorld = async (name = 'loft.glb'): Promise<void> => {
  choose(file(name));
  await until(() => pageState() === 'import' && !shown('outer-card'));
  say({ type: 'import', state: 'ready' });
  post(importHandoff(BUILT.title, BUILT.files));
  say({ type: 'import', state: 'opened' });
  // The world comes back on the port, a turn later: the card shows once it is in.
  await until(() => shown('outer-card'));
};
/** The tab's own note that it handed a world over, as it would have left it. */
const leftWith = (name = 'loft.glb', service: string | null = SERVICE_ORIGIN): void =>
  void noted.set(PENDING_KEY, JSON.stringify(service === null ? { state: STATE, name } : { state: STATE, name, service }));
const file = (name: string, text = 'x'): File => new File([text], name);
const choose = (...files: File[]): void => {
  const input = byId<HTMLInputElement>('outer-file-input');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

beforeEach(() => {
  sent = [];
  begun = [];
  blend = fakeBlend();
  kept = new Map();
  noted = new Map();
  handoff = fakeHandoff();
  reloads = 0;
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    configurable: true,
    get(this: HTMLIFrameElement) {
      let fake = fakeWindows.get(this);
      if (!fake) {
        const frame = this;
        fake = {
          postMessage: (data: unknown, target: unknown, transfer?: unknown[]) => {
            // The start and its port, from WebVerse as StraightFour's host. What it keeps comes first on the port
            // (`begin`), as StraightFour reads it; what goes on the port after is recorded as sent.
            if ((data as { type?: unknown } | null)?.type === 'start' && transfer?.length === 1) {
              const port = transfer[0] as MessagePort;
              startedPorts.set(frame, port);
              openPorts.push(port);
              port.onmessage = (e) => {
                if ((e.data as { type?: unknown } | null)?.type === 'begin') return void begun.push(e.data as Record<string, unknown>);
                sent.push({ frame, data: e.data, target: 'port' });
              };
              return;
            }
            sent.push({ frame, data, target });
          },
        };
        fakeWindows.set(this, fake);
      }
      return fake;
    },
  });
});

afterEach(() => {
  page?.dispose();
  page = undefined;
  // Each test's tab is its own: nothing it noted is kept for the next.
  window.sessionStorage.clear();
  for (const p of openPorts.splice(0)) p.close();
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', realContentWindow);
});

describe('where a visitor lands', () => {
  it('with no world named, in the lobby the page names, in a frame like any world', () => {
    mount();
    expect(worldIn(theFrame())).toBe(LOBBY);
    expect(new URL(theFrame().src).hostname).toBe('frames.example');
    // In the lobby the bar's field shows what the browser's own bar shows: this page's address, and not the
    // address of the lobby's document, which is not where a link to here goes.
    const here = barAddress(window.location.origin + window.location.pathname);
    expect(inBar()).toBe(here);
    say({ type: 'status', state: 'loading', url: LOBBY });
    say({ type: 'status', state: 'entered', url: LOBBY });
    expect(inBar()).toBe(here);
    expect(inBar()).not.toContain('lobby.example');
    byId('outer-address').dispatchEvent(new Event('focus'));
    expect(inBar()).toBe(window.location.origin + window.location.pathname);
    byId('outer-address').dispatchEvent(new Event('blur'));
    expect(document.title).toBe(STRINGS.tabTitle(STRINGS.home));
    expect(window.location.hash).toBe('');
  });

  it('Start walking puts the card away, hands the keys to the world and says to click it; the bar stays until they do', () => {
    mount({ options: { touch: false } });
    say({ type: 'status', state: 'entered', url: LOBBY });
    // The card wants the pointer: nothing is said over the world yet.
    expect(shown('outer-cue')).toBe(false);
    let focused = 0;
    theFrame().focus = () => void (focused += 1);
    byId('outer-start').click();
    expect(shown('outer-welcome')).toBe(false);
    expect(focused).toBe(1);
    expect(shown('outer-bar')).toBe(true);
    expect(shown('outer-tuck')).toBe(false);
    expect(shown('outer-cue')).toBe(true);
    expect(byId('outer-cue').textContent).toBe(STRINGS.clickToLook);
    // They click the world: the frame says so, and only then does the bar step aside.
    say({ type: 'walking', on: true });
    expect(shown('outer-cue')).toBe(false);
    expect(shown('outer-bar')).toBe(false);
    expect(shown('outer-tuck')).toBe(true);
  });

  it('a visitor who ignores the card and clicks the world is walking: the card goes, and is not shown again', () => {
    mount({ options: { touch: false } });
    say({ type: 'status', state: 'entered', url: LOBBY });
    expect(shown('outer-welcome')).toBe(true);
    say({ type: 'walking', on: true });
    expect(shown('outer-welcome')).toBe(false);
    expect(shown('outer-bar')).toBe(false);
    page?.dispose();
    mount();
    expect(shown('outer-welcome')).toBe(false);
  });

  it('says to click each new place until they have, and once walking there says no more', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    // Not while the place is still loading.
    expect(shown('outer-cue')).toBe(false);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(shown('outer-cue')).toBe(true);
    say({ type: 'walking', on: true });
    say({ type: 'walking', on: false });
    expect(shown('outer-cue')).toBe(false);
    // A door to another site is a new frame, and the browser took the pointer back: it is said again.
    say({ type: 'open', url: OTHER, gesture: true });
    expect(worldIn(theFrame())).toBe(OTHER);
    expect(shown('outer-cue')).toBe(false);
    say({ type: 'status', state: 'entered', url: OTHER });
    expect(shown('outer-cue')).toBe(true);
  });

  it('says nothing about looking around in a world that has taken the pointer, and says it again in one that has not', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    say({ type: 'status', state: 'entered', url: WORLD, pointer: 'world' });
    expect(shown('outer-cue')).toBe(false);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(shown('outer-cue')).toBe(true);
  });

  it('the page\'s address and its bar follow the visitor inside a world, as the frame tells it, without a new step', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    say({ type: 'status', state: 'entered', url: WORLD });
    const steps = window.history.length;
    const place = 'at=61.648611,-154.682641,150&look=12.3,-8.9';
    say({ type: 'place', fragment: place });
    expect(window.location.hash).toBe(formatWorldUrlHash(`${WORLD}#${place}`));
    expect(inBar()).toContain(place);
    // Moving on replaces the address: Back still goes to where the visitor came from, not to a step ago.
    say({ type: 'place', fragment: 'at=1.000000,2.000000&look=0.0,0.0' });
    expect(window.location.hash).toBe(formatWorldUrlHash(`${WORLD}#at=1.000000,2.000000&look=0.0,0.0`));
    expect(window.history.length).toBe(steps);
  });

  it('a place before the world is entered, or from a frame that is not the current one, changes nothing', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    const before = window.location.hash;
    say({ type: 'place', fragment: 'at=1.000000,2.000000&look=0.0,0.0' });
    expect(window.location.hash).toBe(before);
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'place', fragment: 'at=1.000000,2.000000&look=0.0,0.0' }, { source: window });
    expect(window.location.hash).toBe(before);
  });

  it('the cue is never over a panel, and takes no click from the world', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    say({ type: 'status', state: 'entered', url: WORLD });
    byId('outer-worlds').click();
    expect(shown('outer-cue')).toBe(false);
    byId('outer-worlds').click();
    expect(shown('outer-cue')).toBe(true);
    expect(byId('outer-cue').querySelector('button, a, input')).toBeNull();
    expect(readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8')).toMatch(/#outer-cue\s*\{[^}]*pointer-events:\s*none/);
  });

  it('a thumb is not told to click', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: true } });
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(shown('outer-cue')).toBe(false);
  });

  describe('on a phone', () => {
    it('the bar steps aside when a thumb takes a stick, and waits a moment after it lets go before coming back', async () => {
      mount({ hash: formatWorldUrlHash(WORLD), options: { touch: true, touchRestMs: 30 } });
      say({ type: 'status', state: 'entered', url: WORLD });
      say({ type: 'walking', on: true });
      expect(shown('outer-bar')).toBe(false);
      // A thumb lifts and comes down again all the time while walking: the bar does not flap with it.
      say({ type: 'walking', on: false });
      expect(shown('outer-bar')).toBe(false);
      say({ type: 'walking', on: true });
      await new Promise((r) => setTimeout(r, 60));
      expect(shown('outer-bar')).toBe(false);
      say({ type: 'walking', on: false });
      await until(() => shown('outer-bar'));
    });

    it('the small button that brings the bar back brings it back at once, and names no key', () => {
      mount({ hash: formatWorldUrlHash(WORLD), options: { touch: true, touchRestMs: 30 } });
      say({ type: 'walking', on: true });
      const visible = (byId('outer-tuck').textContent ?? '').trim();
      expect(visible).toBe(STRINGS.menu);
      expect(visible).not.toMatch(/Esc/);
      expect(byId('outer-tuck').getAttribute('aria-label')).toContain(visible);
      expect(byId('outer-tuck').getAttribute('aria-label')).not.toMatch(/Esc/);
      byId('outer-tuck').click();
      expect(shown('outer-bar')).toBe(true);
    });

    it('with a mouse the bar is back the moment they let the pointer go', () => {
      mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false, touchRestMs: 30 } });
      say({ type: 'walking', on: true });
      say({ type: 'walking', on: false });
      expect(shown('outer-bar')).toBe(true);
    });

    it('a file comes from the phone, and the panel says what it says with a mouse', async () => {
      mount({ options: { touch: true } });
      expect(byId('outer-file').getAttribute('aria-label')).toBe(STRINGS.fromPhone);
      byId('outer-file').click();
      expect(byId('outer-open-heading').textContent).toBe('Upload Any 3D Model and Walk Into It');
      expect(byId('outer-open-line').textContent).toBe('Drop a File Here or Select');
      expect(shown('outer-drop')).toBe(true);
      expect(byId('outer-open').textContent).not.toMatch(/computer/i);
      await makeWorld();
      await until(() => shown('outer-card'));
      expect(inBar()).toBe(STRINGS.fileOnPhone('loft.glb'));
      expect(STRINGS.fileOnPhone('loft.glb')).toBe('loft.glb, on your phone');
      expect(byId('outer-card-line').textContent).toBe(STRINGS.onlyYouPhone);
      expect(`${STRINGS.onYourPhone} ${STRINGS.onlyYouPhone}`).not.toMatch(/computer/i);
    });

    it('with a mouse the words are the computer\'s', () => {
      mount({ options: { touch: false } });
      expect(byId('outer-file').textContent).toBe(STRINGS.fromComputer);
      byId('outer-file').click();
      expect(shown('outer-drop')).toBe(true);
    });

    it('the phone layout is for a finger as well as for a narrow window, and keeps clear of the screen\'s edges', () => {
      const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
      expect(css).toMatch(/@media \(max-width: 720px\), \(pointer: coarse\)/);
      expect(css).not.toMatch(/@media \(max-width: 720px\)\s*\{/);
      for (const edge of ['top', 'bottom', 'left', 'right']) expect(css, edge).toContain(`env(safe-area-inset-${edge})`);
      const html = readFileSync(join(__dirname, '../../app.html'), 'utf8');
      expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover/);
    });
  });

  it('says what is opening until the place itself has something to show', () => {
    mount();
    expect(shown('outer-loading')).toBe(true);
    expect(byId('outer-loading').textContent).toBe(STRINGS.openingLobby);
    say({ type: 'status', state: 'loading', url: LOBBY });
    expect(shown('outer-loading')).toBe(false);
    page?.dispose();
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(byId('outer-loading').textContent).toBe(STRINGS.opening('worlds.example'));
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(shown('outer-loading')).toBe(false);
  });

  it('the card says how looking around works for the hand that is holding it', () => {
    mount({ options: { touch: false } });
    expect(byId('outer-welcome').textContent).toContain(STRINGS.welcomeKeys);
    expect(STRINGS.welcomeKeys).toMatch(/Click to look around/);
    expect(STRINGS.welcomeKeys).not.toMatch(/Drag/);
    page?.dispose();
    mount({ options: { touch: true } });
    expect(byId('outer-welcome').textContent).toContain(STRINGS.welcomeTouch);
    expect(byId('outer-welcome').textContent).not.toContain(STRINGS.welcomeKeys);
  });

  it('is told once that they can walk, and the card goes when they start', () => {
    mount();
    expect(shown('outer-welcome')).toBe(true);
    byId('outer-start').click();
    expect(shown('outer-welcome')).toBe(false);
    byId('outer-home').click();
    expect(shown('outer-welcome')).toBe(false);
  });

  it('a link that names a world lands in it, never loads the lobby, and is not stopped by a card', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(frames().map(worldIn)).toEqual([WORLD]);
    expect(shown('outer-welcome')).toBe(false);
  });

  it('a ?world= link does the same', () => {
    mount({ search: `?world=${encodeURIComponent(WORLD)}` });
    expect(frames().map(worldIn)).toEqual([WORLD]);
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
  });

  it('the page takes nothing else from its address: any other word in the query is dropped, with or without a world', () => {
    mount({ search: `?isolate=1&handback=1&world=${encodeURIComponent(WORLD)}&x=y` });
    expect(window.location.search).toBe('');
    expect(parseWorldUrlHash(window.location.hash)).toBe(WORLD);
    page?.dispose();
    mount({ search: '?isolate=1' });
    expect(window.location.search).toBe('');
    expect(worldIn(theFrame())).toBe(LOBBY);
  });

  it('a page that names no lobby shows the worlds it offers', () => {
    mount({ lobby: null });
    expect(frames()).toEqual([]);
    expect(shown('outer-lobby')).toBe(true);
    expect(worldButtons().map((b) => b.dataset.worldUrl)).toEqual(SAMPLES.map((s) => s.url));
  });
});

describe('a device that switches between a mouse and touch while the page is open', () => {
  it('the page\'s words and its cue follow the pointer the visitor holds now', () => {
    const listeners = new Set<() => void>();
    const query = { matches: false, addEventListener: (_: string, fn: () => void) => void listeners.add(fn) };
    const matchMedia = window.matchMedia;
    window.matchMedia = (() => query) as unknown as typeof window.matchMedia;
    try {
      mount({ hash: formatWorldUrlHash(WORLD) });
      say({ type: 'status', state: 'entered', url: WORLD });
      expect(byId('outer-file').getAttribute('aria-label')).toBe(STRINGS.fromComputer);
      expect(shown('outer-cue')).toBe(true);
      query.matches = true;
      listeners.forEach((fn) => fn());
      // A thumb looks around without clicking: no cue to click, and the file is the phone's.
      expect(shown('outer-cue')).toBe(false);
      expect(byId('outer-file').getAttribute('aria-label')).toBe(STRINGS.fromPhone);
      // The panel's words are the same on both.
      expect(byId('outer-open-heading').textContent).toBe('Upload Any 3D Model and Walk Into It');
      expect(byId('outer-open-line').textContent).toBe('Drop a File Here or Select');
      expect(byId('outer-drop').contains(byId('outer-open-line'))).toBe(true);
      expect(byId('outer-drop').hidden).toBe(false);
      query.matches = false;
      listeners.forEach((fn) => fn());
      expect(byId('outer-open-line').textContent).toBe('Drop a File Here or Select');
      expect(byId('outer-drop').contains(byId('outer-open-line'))).toBe(true);
      expect(shown('outer-cue')).toBe(true);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});

describe('the bar', () => {
  it('Lobby goes back to the lobby', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    byId('outer-home').click();
    expect(worldIn(theFrame())).toBe(LOBBY);
    expect(window.location.hash).toBe('');
  });

  it('the bar reads as a browser\'s: Back, Forward, Reload and Lobby at the left, the address, then the rest, Full screen just before Menu', () => {
    stubFullScreen();
    mount();
    const order = [...byId('outer-bar').children].map((node) => node.id);
    expect(order).toEqual(['outer-back', 'outer-forward', 'outer-reload', 'outer-home', 'outer-place', 'outer-card-chip', 'outer-file', 'outer-worlds', 'outer-fullscreen', 'outer-menu']);
    for (const [id, name] of [
      ['outer-forward', STRINGS.forward],
      ['outer-reload', STRINGS.reload],
      ['outer-fullscreen', STRINGS.fullScreen],
    ] as const) {
      expect(byId(id).getAttribute('aria-label'), id).toBe(name);
      expect(byId(id).title, id).toBe(name);
      expect(byId(id).classList.contains('outer-icon-button'), id).toBe(true);
      expect(byId('outer-bar').contains(byId(id)), id).toBe(true);
    }
    expect([STRINGS.forward, STRINGS.reload, STRINGS.fullScreen, STRINGS.leaveFullScreen]).toEqual(['Forward', 'Reload', 'Full screen', 'Leave full screen']);
    // The menu does not say them twice, except on a phone, where the bar has no room for them (outer.css).
    for (const id of ['outer-menu-forward', 'outer-menu-reload', 'outer-menu-fullscreen']) expect(byId('outer-menu-panel').contains(byId(id)), id).toBe(true);
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    expect(css).toMatch(/\n#outer \.outer-phone-only\s*\{[^}]*display:\s*none/);
    const phone = /@media \(max-width: 720px\), \(pointer: coarse\) \{([\s\S]*)$/.exec(css)?.[1] ?? '';
    expect(phone).toMatch(/#outer #outer-forward,\s*#outer #outer-reload,\s*#outer #outer-fullscreen\s*\{[^}]*display:\s*none/);
    expect(phone).toMatch(/#outer \.outer-phone-only\s*\{[^}]*display:\s*flex/);
  });

  it('Forward goes on to a place Back left, is off with nothing ahead, and a new place clears what was ahead', async () => {
    mount();
    const forward = byId<HTMLButtonElement>('outer-forward');
    expect(forward.disabled).toBe(true);
    type(WORLD);
    expect(forward.disabled).toBe(true);
    byId('outer-back').click();
    await until(() => worldIn(theFrame()) === LOBBY);
    expect(forward.disabled).toBe(false);
    expect(byId<HTMLButtonElement>('outer-menu-forward').disabled).toBe(false);
    forward.click();
    await until(() => worldIn(theFrame()) === WORLD);
    expect(forward.disabled).toBe(true);
    expect(byId<HTMLButtonElement>('outer-back').disabled).toBe(false);
    // Two steps out, both undone, and a third place: nothing of the old line is ahead any more.
    type(OTHER);
    byId('outer-back').click();
    await until(() => worldIn(theFrame()) === WORLD);
    byId('outer-back').click();
    await until(() => worldIn(theFrame()) === LOBBY);
    type('https://third.example/c/world.veml');
    expect(forward.disabled).toBe(true);
    expect(byId<HTMLButtonElement>('outer-menu-forward').disabled).toBe(true);
  });

  it('the browser\'s own Back and Forward keep ours in step', async () => {
    mount();
    type(WORLD);
    window.history.back();
    await until(() => worldIn(theFrame()) === LOBBY);
    expect(byId<HTMLButtonElement>('outer-forward').disabled).toBe(false);
    window.history.forward();
    await until(() => worldIn(theFrame()) === WORLD);
    expect(byId<HTMLButtonElement>('outer-forward').disabled).toBe(true);
  });

  it('Reload in the lobby loads the lobby again, and names no world in the page\'s address', () => {
    mount();
    const before = theFrame();
    byId('outer-reload').click();
    expect(theFrame()).not.toBe(before);
    expect(worldIn(theFrame())).toBe(LOBBY);
    expect(window.location.hash).toBe('');
  });

  it('Reload of a place that did not open tries its address again, in a fresh frame', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
    const before = theFrame();
    byId('outer-reload').click();
    expect(theFrame()).not.toBe(before);
    expect(worldIn(theFrame())).toBe(WORLD);
  });

  it('Reload of the visitor\'s own file shows the world already made, from what the page holds: nothing is converted again', async () => {
    mount();
    await makeWorld();
    const before = theFrame();
    sent = [];
    byId('outer-reload').click();
    expect(theFrame()).not.toBe(before);
    say({ type: 'import', state: 'ready' });
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(readImportModels(sent[0]!.data)).toBeNull();
    expect(readImportHandoff(sent[0]!.data)?.title).toBe(BUILT.title);
    expect(handoff.submitted).toEqual([]);
  });

  it('Full screen puts the whole page, bar and world, full screen, and says so until the browser leaves it', async () => {
    const asked = stubFullScreen();
    mount({ hash: formatWorldUrlHash(WORLD) });
    const button = byId('outer-fullscreen');
    expect(button.hidden).toBe(false);
    button.click();
    expect(asked.entered).toEqual([document.documentElement]);
    asked.set(document.documentElement);
    expect(button.getAttribute('aria-label')).toBe(STRINGS.leaveFullScreen);
    expect(button.title).toBe(STRINGS.leaveFullScreen);
    button.click();
    expect(asked.left).toBe(1);
    // Esc, or the browser's own way out: the page hears the change and the button says Full screen again.
    asked.set(null);
    expect(button.getAttribute('aria-label')).toBe(STRINGS.fullScreen);
    // The frame is as it was: the button changes nothing of what a frame is allowed.
    expect(theFrame().getAttribute('allow')).toBe(FRAME_ALLOW);
    expect(theFrame().getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
  });

  it('where the browser has no full screen, there is no button for it', () => {
    mount();
    expect(byId('outer-fullscreen').hidden).toBe(true);
    expect(byId('outer-menu-fullscreen').hidden).toBe(true);
  });

  describe('in full screen the bar is out of the way', () => {
    const away = (): boolean => byId('outer').hasAttribute('data-bar-away');

    it('goes, capsule and all, and comes back when full screen is left', () => {
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD) });
      expect(away()).toBe(false);
      expect(shown('outer-edge')).toBe(false);
      fs.set(document.documentElement);
      expect(away()).toBe(true);
      expect(shown('outer-tuck')).toBe(false);
      expect(shown('outer-edge')).toBe(true);
      // Walking and stopping again in full screen leaves it away, with no capsule either.
      say({ type: 'walking', on: true });
      expect(shown('outer-tuck')).toBe(false);
      say({ type: 'walking', on: false });
      expect(away()).toBe(true);
      expect(shown('outer-tuck')).toBe(false);
      fs.set(null);
      expect(away()).toBe(false);
      expect(shown('outer-bar')).toBe(true);
      expect(shown('outer-edge')).toBe(false);
    });

    it("the pointer at the bar's edge of the screen, or a tap there, brings it back for a moment", async () => {
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD), options: { revealMs: 40 } });
      fs.set(document.documentElement);
      byId('outer-edge').dispatchEvent(new Event('pointerenter'));
      expect(away()).toBe(false);
      await until(() => away());
      byId('outer-edge').dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(away()).toBe(false);
      // While the pointer is on the bar it stays; once it leaves, the moment starts again.
      byId('outer-bar').dispatchEvent(new Event('pointerenter'));
      await new Promise((r) => setTimeout(r, 80));
      expect(away()).toBe(false);
      byId('outer-bar').dispatchEvent(new Event('pointerleave'));
      await until(() => away());
    });

    it('entered from its own button, as everyone does, the bar goes at once: the click left the button focused and the pointer on the bar', () => {
      // The real sequence. The tests above set full screen without the click, which is how this was missed.
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD) });
      const button = byId('outer-fullscreen');
      byId('outer-bar').dispatchEvent(new Event('pointerenter'));
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button.focus();
      button.click();
      fs.set(document.documentElement);
      expect(away()).toBe(true);
      expect(document.activeElement).not.toBe(button);
      // Going away is not the pointer leaving the bar: it does not bring the bar back for a moment.
      byId('outer-bar').dispatchEvent(new Event('pointerleave'));
      expect(away()).toBe(true);
    });

    it('a click on a bar button in full screen leaves no keyboard focus to hold the bar: it goes once the pointer leaves', async () => {
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD), options: { revealMs: 40 } });
      fs.set(document.documentElement);
      byId('outer-edge').dispatchEvent(new Event('pointerenter'));
      byId('outer-bar').dispatchEvent(new Event('pointerenter'));
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      byId('outer-reload').focus();
      byId('outer-bar').dispatchEvent(new Event('pointerleave'));
      expect(away()).toBe(false);
      await until(() => away());
      expect(document.activeElement).toBe(byId('outer-reload'));
    });

    it('the keyboard still reaches it: focus in the bar brings it back, and it is never taken out of the tab order', async () => {
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD), options: { revealMs: 40 } });
      fs.set(document.documentElement);
      expect(shown('outer-bar')).toBe(true);
      // Keyboard focus: a Tab since the last press of a pointer.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      byId('outer-home').focus();
      expect(away()).toBe(false);
      await new Promise((r) => setTimeout(r, 80));
      expect(away()).toBe(false);
      byId('outer-home').blur();
      await until(() => away());
      const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
      const rule = /#outer\[data-bar-away\] #outer-bar\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
      expect(rule).toMatch(/opacity:\s*0/);
      expect(rule).toMatch(/pointer-events:\s*none/);
      expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    });

    it('what needs an answer still shows, with the bar there for it: a panel, a question, a message', async () => {
      const fs = stubFullScreen();
      mount({ hash: formatWorldUrlHash(WORLD), options: { activation: () => false, revealMs: 40 } });
      fs.set(document.documentElement);
      // Opened and closed with the pointer: the bar stays while the pointer is on it, and goes after it leaves.
      byId('outer-edge').dispatchEvent(new Event('pointerenter'));
      byId('outer-bar').dispatchEvent(new Event('pointerenter'));
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      byId('outer-menu').click();
      expect(away()).toBe(false);
      byId('outer-menu').click();
      expect(away()).toBe(false);
      byId('outer-bar').dispatchEvent(new Event('pointerleave'));
      await until(() => away());
      say({ type: 'open', url: OTHER, gesture: false });
      expect(shown('outer-ask')).toBe(true);
      expect(away()).toBe(false);
      byId('outer-ask-stay').click();
      (document.activeElement as HTMLElement | null)?.blur();
      await until(() => away());
      say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
      expect(shown('outer-notice')).toBe(true);
    });
  });

  it('a visitor\'s own file gets the same room when its frame says VR can be offered as it opens the world', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    post(importHandoff(BUILT.title, BUILT.files));
    say({ type: 'import', state: 'opened', vr: true });
    expect(byId('outer').hasAttribute('data-vr')).toBe(true);
  });

  it('a visitor\'s own file is handed to a fresh StraightFour when its frame asks to be made again', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    const first = frames()[0]!;
    say({ type: 'import', state: 'ready' });
    say({ type: 'again' });
    const again = frames()[0]!;
    expect(frames()).toHaveLength(1);
    expect(again).not.toBe(first);
    expect(new URL(again.src).pathname).toBe(new URL(first.src).pathname);
    expect(secretOf(new URL(again.src).hash)).not.toBe(secretOf(new URL(first.src).hash));
    expect(pageState()).toBe('import');
    expect(document.body.textContent).not.toContain(STRINGS.flooded);
  });

  it('a place that says VR can be offered gets room at the bar\'s end for the world\'s own Enter VR button, and only while it is there', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    expect(byId('outer').hasAttribute('data-vr')).toBe(true);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(byId('outer').hasAttribute('data-vr')).toBe(false);
    say({ type: 'status', state: 'entered', url: WORLD, vr: true });
    byId('outer-home').click();
    expect(byId('outer').hasAttribute('data-vr')).toBe(false);
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    expect(css).toMatch(/#outer\[data-vr\] #outer-bar\s*\{[^}]*width:\s*min\(1040px,\s*calc\(100% - 136px\)\)/);
  });

  it('the address gets the room: the bar is wide, and its worded buttons keep only their pictures when it is not wide enough for both', () => {
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    expect(/\n#outer-bar\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/width:\s*min\(1040px,\s*calc\(100% - 24px\)\)/);
    const narrow = /@media \(max-width: 1099px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(narrow).toMatch(/\.outer-chip:not\(\.outer-icon-button\)\s*>\s*span\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/#outer\[data-chip\] \.outer-chip:not\(\.outer-icon-button\) > span\s*\{[^}]*display:\s*none/);
  });

  it('says what opening a file gives, not where the file is, on a computer and on a phone', () => {
    expect(STRINGS.fromComputer).toBe('Open your own model');
    expect(STRINGS.fromPhone).toBe('Open your own model');
  });

  it('the Menu always offers opening your own model; Worlds joins it on a window too narrow for the bar, and both do what they do in the bar', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const file = byId('outer-menu-file');
    const worlds = byId('outer-menu-worlds');
    for (const row of [file, worlds]) expect(byId('outer-menu-panel').contains(row)).toBe(true);
    // A visitor in someone else's place finds the way to make their own in the Menu at any width.
    expect(file.className).toBe('outer-row');
    expect(worlds.classList.contains('outer-narrow-only')).toBe(true);
    expect(file.textContent).toBe(STRINGS.fromComputer);
    expect(worlds.textContent).toBe(STRINGS.worlds);
    byId('outer-menu').click();
    worlds.click();
    expect(shown('outer-lobby')).toBe(true);
    byId('outer-menu').click();
    file.click();
    expect(shown('outer-open')).toBe(true);
  });

  it('the button back to the card has a picture, and says its words as its name, so it can be only its picture', async () => {
    mount();
    await makeWorld();
    byId('outer-card-close').click();
    const chip = byId('outer-card-chip');
    expect(chip.querySelector('svg')).not.toBeNull();
    const words = chip.querySelector('span')?.textContent ?? '';
    expect([STRINGS.getLink, STRINGS.yourFile]).toContain(words);
    expect(chip.getAttribute('aria-label')).toBe(words);
    expect(chip.title).toBe(words);
  });

  it('Reload opens the same world in a fresh frame', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    byId('outer-reload').click();
    expect(theFrame()).not.toBe(before);
    expect(worldIn(theFrame())).toBe(WORLD);
  });

  it('Reload goes where the visitor is now, not where they started', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const next = 'https://worlds.example/b/next.veml';
    say({ type: 'status', state: 'entered', url: next });
    byId('outer-reload').click();
    expect(worldIn(theFrame())).toBe(next);
  });

  it('every control is a button or a field with a name, and a picture-only button says what it is', () => {
    mount();
    for (const id of ['outer-back', 'outer-home', 'outer-go', 'outer-file', 'outer-worlds', 'outer-menu', 'outer-tuck', 'outer-reload', 'outer-copy-place']) {
      const control = byId(id);
      expect(control.tagName, id).toBe('BUTTON');
      expect((control.textContent ?? '').trim() || control.getAttribute('aria-label'), id).toBeTruthy();
    }
    for (const id of ['outer-back', 'outer-home', 'outer-menu']) {
      expect(byId(id).getAttribute('aria-label'), id).toBeTruthy();
      expect(byId(id).getAttribute('title'), id).toBeTruthy();
    }
    expect(byId('outer-address').getAttribute('aria-label')).toBeTruthy();
  });

  it('a host typed with no scheme opens over https', () => {
    mount();
    type('worlds.example/a/world.veml');
    expect(worldIn(theFrame())).toBe(WORLD);
  });

  it('the site it names is worked out from the address it opened, whatever the frame says', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    // A frame that says it has arrived somewhere else has not arrived anywhere the bar will name.
    say({ type: 'status', state: 'entered', url: 'https://bank.example/login' });
    expect(inBar()).toBe('worlds.example/a/world.veml');
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'title', title: 'bank.example' });
    say({ type: 'status', state: 'entered', url: 'https://bank.example/login' });
    expect(inBar()).toBe('worlds.example/a/world.veml');
    byId('outer-address').dispatchEvent(new Event('focus'));
    expect(inBar()).toBe(WORLD);
    // A name that reads as a site is no name: the tab is called by the site the page itself opened.
    expect(document.title).toBe(STRINGS.tabTitle('worlds.example'));
  });

  it('the field shows the address of the place at rest, as a browser\'s does, with the site first and no https', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const box = byId<HTMLInputElement>('outer-address');
    // From the moment the page opens it: the address is the page's own knowledge, not anything the place said.
    expect(box.value).toBe('worlds.example/a/world.veml');
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(box.value).toBe('worlds.example/a/world.veml');
    expect(box.placeholder).toBe(STRINGS.addressPlaceholder);
  });

  it('clicking it selects the whole address, scheme and all, to copy or type over; leaving it puts the address back', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const box = byId<HTMLInputElement>('outer-address');
    box.dispatchEvent(new Event('focus'));
    expect(box.value).toBe(WORLD);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, WORLD.length]);
    box.dispatchEvent(new Event('blur'));
    expect(box.value).toBe('worlds.example/a/world.veml');
    // Something typed and not sent is not where the visitor is: the address comes back.
    box.dispatchEvent(new Event('focus'));
    box.value = 'half an addr';
    box.dispatchEvent(new Event('blur'));
    expect(box.value).toBe('worlds.example/a/world.veml');
  });

  it('Esc in the field gives the keyboard up and puts the address back', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const box = byId<HTMLInputElement>('outer-address');
    box.focus();
    box.value = 'half an addr';
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement).not.toBe(box);
    expect(box.value).toBe('worlds.example/a/world.veml');
  });

  it('pressing Go does not take the keyboard out of the field first, so what was typed is what is sent', () => {
    mount();
    // Both: a browser moves the keyboard on the mouse's press, and not every one lets the pointer's press stop it.
    for (const kind of ['pointerdown', 'mousedown']) {
      const pressed = new Event(kind, { bubbles: true, cancelable: true });
      byId('outer-go').dispatchEvent(pressed);
      expect(pressed.defaultPrevented, kind).toBe(true);
    }
  });

  it('a place being opened while the visitor is typing does not write over what they type', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const box = byId<HTMLInputElement>('outer-address');
    box.focus();
    box.value = 'typing';
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(box.value).toBe('typing');
    box.blur();
    expect(box.value).toBe('worlds.example/a/world.veml');
  });

  it('an address in the clear keeps its http, since that is the unusual case, and a going somewhere new shows the new address', () => {
    mount();
    type('http://localhost:4173/a/world.veml');
    byId('outer-address').dispatchEvent(new Event('blur'));
    expect(inBar()).toBe('http://localhost:4173/a/world.veml');
    type(OTHER);
    byId('outer-address').dispatchEvent(new Event('blur'));
    expect(inBar()).toBe('other.example/b/world.veml');
  });

  it('the bar has no plate for the site and no name beside it: the address is all it says of where the visitor is', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'title', title: 'Harbor Town' });
    say({ type: 'status', state: 'entered', url: WORLD });
    for (const id of ['outer-where', 'outer-where-chip', 'outer-title']) expect(document.getElementById(id), id).toBeNull();
    expect(byId('outer-bar').textContent).not.toContain('Harbor Town');
    // The address cuts at its end when it is too long, so the site is always there to read.
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    const rule = /\n#outer-address\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule).toMatch(/min-width:\s*0/);
    expect(rule).not.toMatch(/direction:\s*rtl|text-align:\s*(right|end)/);
  });

  it('a world that calls itself by one of the page\'s own words gets no name in the tab; the page\'s own lobby may', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    for (const posing of [STRINGS.home, STRINGS.onYourComputer, ' on your  COMPUTER ', 'WebVerse', 'publish.example', STRINGS.menu, STRINGS.getLink]) {
      say({ type: 'title', title: 'Harbor Town' });
      expect(document.title).toBe(STRINGS.tabTitle('Harbor Town'));
      say({ type: 'title', title: posing });
      expect(document.title, posing).toBe(STRINGS.tabTitle('worlds.example'));
    }
    byId('outer-home').click();
    say({ type: 'title', title: STRINGS.home });
    expect(document.title).toBe(STRINGS.tabTitle(STRINGS.home));
  });

  it('Back does nothing the page did not do: it is off until the visitor has taken a step here', async () => {
    mount();
    expect(byId<HTMLButtonElement>('outer-back').disabled).toBe(true);
    type(WORLD);
    expect(byId<HTMLButtonElement>('outer-back').disabled).toBe(false);
    byId('outer-back').click();
    await until(() => worldIn(theFrame()) === LOBBY);
    expect(byId<HTMLButtonElement>('outer-back').disabled).toBe(true);
  });

  it('the tab is named for the place: its name, else the page\'s own word for it', async () => {
    mount();
    expect(document.title).toBe(STRINGS.tabTitle(STRINGS.home));
    type(WORLD);
    expect(document.title).toBe(STRINGS.tabTitle('worlds.example'));
    say({ type: 'title', title: 'Harbor Town' });
    expect(document.title).toBe(STRINGS.tabTitle('Harbor Town'));
    expect(STRINGS.tabTitle('Harbor Town')).toBe('Harbor Town · WebVerse');
    await makeWorld('loft.glb');
    expect(document.title).toBe(STRINGS.tabTitle('loft.glb'));
    page?.dispose();
    mount({ lobby: null });
    expect(document.title).toBe(STRINGS.tabTitle(''));
    expect(STRINGS.tabTitle('')).toBe('WebVerse');
  });

  it('the bar comes first for the keyboard, before the world and everything over it', () => {
    mount();
    const order = [...byId('outer').children].map((node) => node.id);
    expect(order.indexOf('outer-bar')).toBe(0);
    expect(order.indexOf('outer-bar')).toBeLessThan(order.indexOf('outer-stage'));
  });

  it('opening a panel moves the keyboard into it, and closing it gives the keyboard back to its button', () => {
    mount();
    for (const [opener, panel] of [['outer-worlds', 'outer-lobby'], ['outer-file', 'outer-open'], ['outer-menu', 'outer-menu-panel']] as const) {
      byId(opener).focus();
      byId(opener).click();
      expect(byId(panel).contains(document.activeElement), panel).toBe(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(document.activeElement, panel).toBe(byId(opener));
      byId(opener).click();
      byId('outer-shade').click();
      expect(document.activeElement, panel).toBe(byId(opener));
    }
  });

  it('the small button the bar leaves behind says what it is and which key does the same', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    const visible = (byId('outer-tuck').textContent ?? '').trim();
    expect(visible).toBe(STRINGS.showBarKey);
    expect(visible).toBe('Menu · Esc');
    expect(byId('outer-tuck').getAttribute('aria-label')).toContain(visible);
  });

  it('a place\'s own name is in the tab\'s title and nowhere in the bar', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'title', title: 'Harbor Town' });
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(document.title).toBe('Harbor Town · WebVerse');
    expect(inBar()).toBe('worlds.example/a/world.veml');
    expect(byId('outer-bar').textContent).not.toContain('Harbor Town');
  });

  it('tucks away while the visitor walks, and comes back when they stop or ask for it', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(shown('outer-bar')).toBe(true);
    expect(shown('outer-tuck')).toBe(false);
    say({ type: 'walking', on: true });
    expect(shown('outer-bar')).toBe(false);
    expect(shown('outer-tuck')).toBe(true);
    say({ type: 'walking', on: false });
    expect(shown('outer-bar')).toBe(true);
    say({ type: 'walking', on: true });
    byId('outer-tuck').click();
    expect(shown('outer-bar')).toBe(true);
    expect(shown('outer-tuck')).toBe(false);
  });

  it('a world that never takes the pointer says walking at each press and never that it stopped: the bar tucks each time, and its button brings it back', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'walking', on: true });
    expect(shown('outer-bar')).toBe(false);
    expect(shown('outer-tuck')).toBe(true);
    byId('outer-tuck').click();
    expect(shown('outer-bar')).toBe(true);
    // The next press in the world, with no word between that the last one ended.
    say({ type: 'walking', on: true });
    expect(shown('outer-bar')).toBe(false);
    expect(shown('outer-tuck')).toBe(true);
    // What the page says and asks at the top is no part of the bar: tucking the bar does not take it along.
    for (const id of ['outer-notice', 'outer-ask']) expect(byId('outer-bar').contains(byId(id))).toBe(false);
    // Escape in the world is told as stopping.
    say({ type: 'walking', on: false });
    expect(shown('outer-bar')).toBe(true);
    expect(shown('outer-tuck')).toBe(false);
  });

  it('a question from the world brings the bar back: it is never asked out of sight', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { activation: () => false } });
    say({ type: 'walking', on: true });
    say({ type: 'open', url: OTHER, gesture: false });
    expect(shown('outer-ask')).toBe(true);
    expect(shown('outer-bar')).toBe(true);
    // And the keyboard is on the answer that changes nothing.
    expect(document.activeElement).toBe(byId('outer-ask-stay'));
  });
});

describe('the menu', () => {
  it('opens from the bar and closes again', () => {
    mount();
    expect(shown('outer-menu-panel')).toBe(false);
    byId('outer-menu').click();
    expect(shown('outer-menu-panel')).toBe(true);
    expect(byId('outer-menu').getAttribute('aria-expanded')).toBe('true');
    byId('outer-menu').click();
    expect(shown('outer-menu-panel')).toBe(false);
  });

  it('a click on the world behind an open panel closes it: the page takes that click, on a layer of its own', () => {
    mount();
    expect(shown('outer-shade')).toBe(false);
    for (const opener of ['outer-menu', 'outer-worlds', 'outer-file']) {
      byId(opener).click();
      expect(shown('outer-shade'), opener).toBe(true);
      byId('outer-shade').click();
      expect(shown('outer-shade'), opener).toBe(false);
      expect(byId(opener).getAttribute('aria-expanded'), opener).toBe('false');
    }
    expect(shown('outer-menu-panel') || shown('outer-lobby') || shown('outer-open')).toBe(false);
  });

  it('Esc closes an open panel', () => {
    mount();
    byId('outer-worlds').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(shown('outer-lobby')).toBe(false);
  });

  it('a visitor who starts walking with a panel open is not left with it over the world', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    byId('outer-menu').click();
    say({ type: 'walking', on: true });
    expect(shown('outer-menu-panel')).toBe(false);
    expect(shown('outer-shade')).toBe(false);
    expect(shown('outer-bar')).toBe(false);
  });

  it('How to move brings the first card back, any time, without the line about the lobby when they are elsewhere', () => {
    mount({ hash: formatWorldUrlHash(WORLD), options: { touch: false } });
    expect(shown('outer-welcome')).toBe(false);
    byId('outer-menu').click();
    expect(byId('outer-how').textContent).toBe(STRINGS.howToMove);
    byId('outer-how').click();
    expect(shown('outer-menu-panel')).toBe(false);
    expect(shown('outer-welcome')).toBe(true);
    expect(byId('outer-welcome').textContent).toContain(STRINGS.welcomeKeys);
    expect(shown('outer-welcome-line')).toBe(false);
    byId('outer-start').click();
    expect(shown('outer-welcome')).toBe(false);
    page?.dispose();
    mount();
    byId('outer-start').click();
    byId('outer-menu').click();
    byId('outer-how').click();
    expect(shown('outer-welcome-line')).toBe(true);
  });

  it('Forget what this page remembers clears it all, and says what it cleared', async () => {
    kept.set('webverse.outer.look', 'dark');
    kept.set('webverse.outer.last', JSON.stringify({ url: WORLD, title: 'Harbor Town' }));
    kept.set('webverse.outer.service', 'https://other.example');
    kept.set('webverse.outer.welcomed', '1');
    mount({ services: [{ address: SERVICE }, { address: 'https://other.example/in' }] });
    await until(() => handoff.forgotten === 1);
    byId('outer-menu').click();
    expect(byId('outer-forget').textContent).toBe(STRINGS.forget);
    expect(STRINGS.forget).toBe('Forget what this page remembers');
    byId('outer-forget').click();
    expect([...kept.keys()]).toEqual([]);
    expect(handoff.forgotten).toBe(2);
    // Said once the sweep (a chunk fetched as the page starts) has run, a moment after the press.
    await until(() => byId('outer-notice-text').textContent === STRINGS.forgot);
    // It clears everything this page keeps, so it says so, and names the one thing that stays.
    expect(STRINGS.forgot).toBe('Forgotten: all but a choice not to be counted.');
    // What it was using goes back to what a first visit has, at once.
    expect(byId('outer').hasAttribute('data-theme')).toBe(false);
    expect(shown('outer-return')).toBe(false);
    byId('outer-menu').click();
    expect([...byId('outer-services').querySelectorAll('[data-service-origin]')].map((row) => row.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    // And it stays forgotten on the next visit.
    page?.dispose();
    mount({ services: [{ address: SERVICE }, { address: 'https://other.example/in' }] });
    expect(shown('outer-return')).toBe(false);
    expect(shown('outer-welcome')).toBe(true);
  });

  it('About WebVerse says what this is, in a card that closes', () => {
    mount();
    byId('outer-start').click();
    byId('outer-menu').click();
    expect(byId('outer-about-open').textContent).toBe(STRINGS.about);
    byId('outer-about-open').click();
    expect(shown('outer-menu-panel')).toBe(false);
    expect(shown('outer-about')).toBe(true);
    expect(byId('outer-about').textContent).toContain(STRINGS.aboutLine);
    // The version shown is the package's own, and this release is 4.1.0.
    const { version } = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string };
    expect(version).toBe('4.1.0');
    expect(STRINGS.version).toBe(`WebVerse ${version}`);
    expect(byId('outer-about').textContent).toContain(STRINGS.version);
    byId('outer-about-close').click();
    expect(shown('outer-about')).toBe(false);
  });

  it('Copy link to this place copies a link to this page that opens the place, never the place\'s bare document', async () => {
    const copied: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    try {
      mount({ hash: formatWorldUrlHash(WORLD) });
      say({ type: 'status', state: 'entered', url: WORLD });
      byId('outer-menu').click();
      expect(byId('outer-copy-place').textContent).toBe(STRINGS.copyPlace);
      byId('outer-copy-place').click();
      await until(() => copied.length === 1);
      const link = new URL(copied[0]!);
      expect(link.origin + link.pathname).toBe(window.location.origin + window.location.pathname);
      expect(linkedWorld(link.search, link.hash)).toBe(WORLD);
      expect(copied[0]).toBe(placeLink(window.location.href, WORLD));
      await until(() => byId('outer-copy-place').textContent === STRINGS.copied);
      // The lobby is the page itself.
      byId('outer-home').click();
      byId('outer-menu').click();
      byId('outer-copy-place').click();
      await until(() => copied.length === 2);
      expect(copied[1]).toBe(window.location.origin + window.location.pathname);
      // A file in this tab has no link to copy.
      await makeWorld();
      byId('outer-menu').click();
      expect(shown('outer-copy-place')).toBe(false);
    } finally {
      Reflect.deleteProperty(window.navigator, 'clipboard');
    }
  });

  it('a browser that will not copy is not passed over in silence: the page shows the link to copy by hand', async () => {
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async () => Promise.reject(new Error('denied')) } });
    try {
      mount({ hash: formatWorldUrlHash(WORLD) });
      byId('outer-menu').click();
      byId('outer-copy-place').click();
      await until(() => shown('outer-notice'));
      expect(byId('outer-notice').textContent).toContain(STRINGS.copyFailed(placeLink(window.location.href, WORLD)));
    } finally {
      Reflect.deleteProperty(window.navigator, 'clipboard');
    }
  });

  it('one panel is open at a time', () => {
    mount();
    byId('outer-menu').click();
    byId('outer-worlds').click();
    expect(shown('outer-menu-panel')).toBe(false);
    expect(shown('outer-lobby')).toBe(true);
    byId('outer-file').click();
    expect(shown('outer-lobby')).toBe(false);
    expect(shown('outer-open')).toBe(true);
  });

  it('the look follows the device until the visitor chooses', () => {
    mount();
    const root = byId('outer');
    expect(root.hasAttribute('data-theme')).toBe(false);
    byId('outer-theme-dark').click();
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(byId('outer-theme-dark').getAttribute('aria-pressed')).toBe('true');
    byId('outer-theme-light').click();
    expect(root.getAttribute('data-theme')).toBe('light');
    byId('outer-theme-auto').click();
    expect(root.hasAttribute('data-theme')).toBe(false);
  });
});

describe('the worlds on offer', () => {
  it('the Worlds button shows them over the world, and hides them again', () => {
    mount();
    expect(shown('outer-lobby')).toBe(false);
    byId('outer-worlds').click();
    expect(shown('outer-lobby')).toBe(true);
    expect(frames()).toHaveLength(1);
    expect(byId('outer-worlds').getAttribute('aria-expanded')).toBe('true');
    expect(worldButtons().map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Harbor Town'), expect.stringContaining('Overlook')]));
    byId('outer-worlds').click();
    expect(shown('outer-lobby')).toBe(false);
    expect(byId('outer-worlds').getAttribute('aria-expanded')).toBe('false');
  });

  it('each is a card with its picture, or a plain tile where it has none', () => {
    mount();
    byId('outer-worlds').click();
    const [harbor, overlook] = worldButtons();
    expect(harbor!.querySelector('img')?.getAttribute('src')).toBe('https://worlds.example/harbor/thumb.jpg');
    expect(overlook!.querySelector('img')).toBeNull();
    expect(overlook!.querySelector('.outer-world-tile')).not.toBeNull();
  });

  it('a picture that does not load gives way to the plain tile, not a broken picture', () => {
    mount();
    byId('outer-worlds').click();
    const harbor = worldButtons()[0]!;
    harbor.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(harbor.querySelector('img')).toBeNull();
    expect(harbor.querySelector('.outer-world-tile')).not.toBeNull();
    expect(harbor.textContent).toContain('Harbor Town');
  });

  it('choosing one opens it and puts the list away', () => {
    mount();
    byId('outer-worlds').click();
    worldButtons()[1]!.click();
    expect(worldIn(theFrame())).toBe(SAMPLES[1]!.url);
    expect(parseWorldUrlHash(window.location.hash)).toBe(SAMPLES[1]!.url);
    expect(shown('outer-lobby')).toBe(false);
  });

  it('words typed in the bar show the worlds they match, and open nothing', () => {
    mount();
    const lobbyFrame = theFrame();
    type('harbor');
    expect(theFrame()).toBe(lobbyFrame);
    expect(shown('outer-lobby')).toBe(true);
    expect(worldButtons().map((b) => b.dataset.worldUrl)).toEqual([SAMPLES[0]!.url]);
  });

  it('words that match no world say so', () => {
    mount();
    type('castle');
    expect(worldButtons()).toEqual([]);
    expect(byId('outer-lobby').textContent).toContain(STRINGS.noMatch('castle'));
  });

  it("a world's title in the list is text, never markup", () => {
    mount({ samples: [{ title: '<img src=x onerror=alert(1)>', url: WORLD }] });
    byId('outer-worlds').click();
    expect(byId('outer-lobby').querySelector('img[src="x"]')).toBeNull();
    expect(worldButtons()[0]!.textContent).toContain('<img');
  });
});

describe('a door that leads to a web page, not a place', () => {
  const PAGE = 'https://worlds.example/about/index.html';

  it('says the site is a web page, with a link to open it in a new tab, and leaves the visitor in the world they were in', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const frame = theFrame();
    say({ type: 'status', state: 'loading', url: PAGE });
    say({ type: 'status', state: 'failed', url: PAGE, reason: 'web-page' });
    expect(theFrame()).toBe(frame);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.webPage('worlds.example'));
    expect(STRINGS.webPage('worlds.example')).toBe('worlds.example is a web page, not a place.');
    const link = byId<HTMLAnchorElement>('outer-notice-link');
    expect(shown('outer-notice-link')).toBe(true);
    expect(link.textContent).toBe(STRINGS.openInNewTab);
    expect(link.href).toBe(PAGE);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    // Nothing else to press: the visitor is where they were, and the message closes from its corner.
    const acts = [...byId('outer-notice').querySelectorAll('button')].filter((b) => !b.hidden && b.id !== 'outer-notice-close');
    expect(acts).toEqual([]);
    expect(byId('outer-stage').hasAttribute('data-blank')).toBe(false);
  });

  it('a door to another site that turns out to be a web page: the visitor is taken back to the place they left, and told', async () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    const OTHER_PAGE = 'https://other.example/';
    say({ type: 'open', url: OTHER_PAGE, gesture: true });
    expect(worldIn(theFrame())).toBe(OTHER_PAGE);
    say({ type: 'status', state: 'failed', url: OTHER_PAGE, reason: 'web-page' });
    await until(() => worldIn(theFrame()) === WORLD);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.webPage('other.example'));
    expect(byId<HTMLAnchorElement>('outer-notice-link').href).toBe(OTHER_PAGE);
  });

  it('a world cannot open a tab without a click: no window is ever opened, however often it says so', () => {
    const opened: unknown[] = [];
    const open = window.open;
    window.open = ((...args: unknown[]) => void opened.push(args)) as unknown as typeof window.open;
    try {
      mount({ hash: formatWorldUrlHash(WORLD) });
      say({ type: 'status', state: 'entered', url: WORLD });
      for (let i = 0; i < 5; i += 1) say({ type: 'status', state: 'failed', url: PAGE, reason: 'web-page' });
    } finally {
      window.open = open;
    }
    expect(opened).toEqual([]);
  });

  it('a world cannot make the message name one site and the link open another: an address off its own source is not heard', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'status', state: 'failed', url: 'https://bank.example/login.html', reason: 'web-page' });
    expect(byId('outer-notice-text').textContent).not.toContain('bank.example');
    expect(shown('outer-notice-link')).toBe(false);
    // And what is shown is always the host of the very address the link opens.
    say({ type: 'status', state: 'failed', url: PAGE, reason: 'web-page' });
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.webPage(new URL(byId<HTMLAnchorElement>('outer-notice-link').href).host));
  });
});

describe('a world that does not open', () => {
  describe('refused by the host this page signs in at: a Sign in that goes to that world on its host', () => {
    const HOSTED = 'https://worlds.example/w/w_abc123/index.veml';
    const refusedActs = (): HTMLButtonElement[] =>
      [...byId('outer-notice').querySelectorAll('button')].filter((b) => !b.hidden && b.id !== 'outer-notice-close');
    const link = (): HTMLAnchorElement => byId<HTMLAnchorElement>('outer-notice-link');

    const settle = async (): Promise<void> => {
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    };

    it('goes to the world on its host at once for a pass, which comes back with no click while the visitor is signed in there', async () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who' });
      say({ type: 'status', state: 'failed', url: HOSTED, reason: 'refused' });
      // The first leaving loads the part of the page that starts it, which takes real time on a busy machine.
      await vi.waitFor(() => expect(left).toEqual(['https://worlds.example/w/w_abc123?sign-in=now']), 5000);
      expect(shown('outer-notice')).toBe(false);
    });

    it('does not go round again: refused again straight after, it says so and offers Sign in', async () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who' });
      say({ type: 'status', state: 'failed', url: HOSTED, reason: 'refused' });
      await settle();
      expect(left).toHaveLength(1);
      // Back from the host, and refused again: the page does not go a second time.
      say({ type: 'status', state: 'failed', url: HOSTED, reason: 'refused' });
      await settle();
      expect(left).toHaveLength(1);
      expect(byId('outer-notice').textContent).toContain(STRINGS.refused('worlds.example'));
    });

    // For a world the visitor may not read the page opens no window of its own, so Sign in is the notice’s link, in a new tab.
    it('offers Sign in, which opens the world on its host asking it to sign the visitor in, in a new tab', async () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who' });
      window.sessionStorage.setItem(HANDED_OFF_KEY, JSON.stringify({ worldUrl: HOSTED, at: Date.now() }));
      say({ type: 'status', state: 'failed', url: HOSTED, reason: 'refused' });
      await settle();
      expect(byId('outer-notice').textContent).toContain(STRINGS.refused('worlds.example'));
      expect(shown('outer-notice-link')).toBe(true);
      expect([link().textContent, link().href, link().target]).toEqual([STRINGS.signIn, 'https://worlds.example/w/w_abc123?sign-in=now', '_blank']);
      expect(link().rel).toContain('noopener');
      expect(refusedActs().map((b) => b.textContent)).toEqual([STRINGS.backToLobby]);
    });

    it('a world on another host than the one this page signs in at gets no Sign in, only its own page, and the page goes nowhere', () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://signin.example/auth/who' });
      say({ type: 'status', state: 'failed', url: HOSTED, reason: 'refused' });
      expect([link().textContent, link().href]).toEqual([STRINGS.ownPage, HOSTED]);
      expect(left).toEqual([]);
    });

    it('the page tells the frame it can ask for an edit pass only for a world at a world address on its sign-in host', async () => {
      const beginFor = async (world: string, signIn: string): Promise<Record<string, unknown> | undefined> => {
        // One page at a time: the one before is let go, as afterEach does, so none outlives this test.
        page?.dispose();
        for (const p of openPorts.splice(0)) p.close();
        begun = [];
        mount({ hash: formatWorldUrlHash(world), signIn });
        handshake(theFrame());
        for (let i = 0; i < 20 && !begun.some((b) => b.world === world); i++) await new Promise((r) => setTimeout(r, 0));
        return begun.find((b) => b.world === world);
      };
      const seen = async (world: string, signIn: string): Promise<[string | undefined, unknown]> => {
        const b = await beginFor(world, signIn);
        return [b?.world as string | undefined, b?.edits];
      };
      expect(await seen(HOSTED, 'https://worlds.example/auth/who')).toEqual([HOSTED, true]);
      expect(await seen(HOSTED, 'https://signin.example/auth/who')).toEqual([HOSTED, undefined]);
      expect(await seen(WORLD, 'https://worlds.example/auth/who')).toEqual([WORLD, undefined]);
    });

    describe('the page holds a pass only while its world is open', () => {
      /** How many renewals the page asked for while `run` ran and for the few seconds after, in which one falls due. */
      const renewalsDuring = async (run: () => Promise<void>): Promise<number> => {
        let asked = 0;
        const realFetch = window.fetch;
        window.fetch = (async (input: RequestInfo | URL) => {
          if (!String(input).endsWith('/world-pass')) return new Response('', { status: 404 });
          asked += 1;
          return new Response(JSON.stringify({ pass: 'pay.two', renew: 'sec1' }), { status: 200 });
        }) as typeof fetch;
        try {
          await run();
          await new Promise((r) => setTimeout(r, 3600));
        } finally {
          window.fetch = realFetch;
        }
        return asked;
      };
      // A pass already due: it is renewed a few seconds after the frame starts.
      const due = () => ({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who', options: { worldPass: { worldUrl: HOSTED, pass: 'pay.sig', at: Date.now() - 9 * 60_000, renew: 'sec0' } } });

      it('holds it while the world stays open', async () => {
        expect(await renewalsDuring(async () => {
          mount(due());
          handshake(theFrame());
          await settle();
        })).toBe(1);
      }, 15_000);

      it('lets it go when the world’s frame closes for another place', async () => {
        expect(await renewalsDuring(async () => {
          mount(due());
          handshake(theFrame());
          await settle();
          page!.open(WORLD);
        })).toBe(0);
      }, 15_000);

      it('lets it go when the frame closed before the keeping had loaded', async () => {
        expect(await renewalsDuring(async () => {
          mount(due());
          page!.open(WORLD);
          await settle();
        })).toBe(0);
      }, 15_000);

      it('lets it go when the visitor asks the page to forget, with the world still open', async () => {
        expect(await renewalsDuring(async () => {
          mount(due());
          handshake(theFrame());
          await settle();
          byId('outer-menu').click();
          byId('outer-forget').click();
        })).toBe(0);
        expect(window.sessionStorage.getItem(WORLD_PASS_KEY)).toBeNull();
      }, 15_000);
    });

    it('a renewed pass goes to the frame as exactly a type and the pass: never the secret', async () => {
      const realFetch = window.fetch;
      window.fetch = (async (input: RequestInfo | URL) =>
        String(input).endsWith('/world-pass')
          ? new Response(JSON.stringify({ pass: 'pay.two', renew: 'sec1' }), { status: 200 })
          : new Response('', { status: 404 })) as typeof fetch;
      try {
        // A pass already due: it is renewed a few seconds after the frame starts.
        mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who', options: { worldPass: { worldUrl: HOSTED, pass: 'pay.sig', at: Date.now() - 9 * 60_000, renew: 'sec0' } } });
        handshake(theFrame());
        for (let i = 0; i < 400 && !sent.some((m) => (m.data as { type?: unknown } | null)?.type === 'pass'); i++) await new Promise((r) => setTimeout(r, 20));
        const posted = sent.filter((m) => (m.data as { type?: unknown } | null)?.type === 'pass').map((m) => m.data as Record<string, unknown>);
        expect(posted).toHaveLength(1);
        expect(Object.keys(posted[0]!).sort()).toEqual(['pass', 'type']);
        expect(posted[0]!.pass).toBe('pay.two');
      } finally {
        window.fetch = realFetch;
      }
    }, 15_000);

    it('a world opened with its pass hands the frame the pass, never the secret it is renewed with, which the tab keeps', async () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who', options: { worldPass: { worldUrl: HOSTED, pass: 'pay.sig', at: Date.now(), renew: 'sec0' } } });
      handshake(theFrame());
      for (let i = 0; i < 20 && !begun.some((b) => b.world === HOSTED); i++) await new Promise((r) => setTimeout(r, 0));
      const begin = begun.find((b) => b.world === HOSTED)!;
      expect(begin.pass).toBe('pay.sig');
      expect(JSON.stringify(begin)).not.toContain('sec0');
      await settle();
      expect(JSON.parse(window.sessionStorage.getItem(WORLD_PASS_KEY) ?? '{}')).toMatchObject({ worldUrl: HOSTED, pass: 'pay.sig', renew: 'sec0' });
    });

    it("the Sign in, and the page's own going for a pass, are to the address the page opened, never to one the frame names", async () => {
      mount({ hash: formatWorldUrlHash(HOSTED), signIn: 'https://worlds.example/auth/who' });
      say({ type: 'status', state: 'failed', url: 'https://worlds.example/w/w_other/index.veml', reason: 'refused' });
      await settle();
      expect(left).toEqual(['https://worlds.example/w/w_abc123?sign-in=now']);
      say({ type: 'status', state: 'failed', url: 'https://worlds.example/w/w_other/index.veml', reason: 'refused' });
      await settle();
      expect(link().href).toBe('https://worlds.example/w/w_abc123?sign-in=now');
    });

    it('a world on that host but not at a world address gets no Sign in', () => {
      mount({ hash: formatWorldUrlHash(WORLD), signIn: 'https://worlds.example/auth/who' });
      say({ type: 'status', state: 'failed', url: WORLD, reason: 'refused' });
      expect([link().textContent, link().href]).toEqual([STRINGS.ownPage, WORLD]);
    });
  });

  it("refused by its host: the page says so and offers the world's own page, in a new tab", () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'refused' });
    expect(pageState()).toBe('failed');
    expect(byId('outer-notice').textContent).toContain(STRINGS.refused('worlds.example'));
    const link = byId<HTMLAnchorElement>('outer-notice-link');
    expect(shown('outer-notice-link')).toBe(true);
    expect(link.href).toBe(WORLD);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  });

  it('the link is to the address the page opened, not to one the frame names', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: 'https://worlds.example/elsewhere/login.html', reason: 'refused' });
    expect(byId<HTMLAnchorElement>('outer-notice-link').href).toBe(WORLD);
  });

  it('refused by its host: there is a way back to the lobby as well', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'refused' });
    expect(STRINGS.refused('worlds.example')).not.toMatch(/carries no sign-in|people it knows/);
    const acts = [...byId('outer-notice').querySelectorAll('button')].filter((b) => !b.hidden && b.id !== 'outer-notice-close');
    expect(acts.map((b) => b.textContent)).toEqual([STRINGS.backToLobby]);
    acts[0]!.click();
    expect(worldIn(theFrame())).toBe(LOBBY);
    expect(shown('outer-notice')).toBe(false);
  });

  for (const reason of ['unreachable', undefined] as const) {
    it(`did not open (${reason ?? 'for any other reason'}): one message, the page's own, with Try again and Back to the lobby`, () => {
      mount({ hash: formatWorldUrlHash(WORLD) });
      const first = theFrame();
      say(reason ? { type: 'status', state: 'failed', url: WORLD, reason } : { type: 'status', state: 'failed', url: WORLD });
      expect(byId('outer-notice-text').textContent).toBe(STRINGS.didNotOpen);
      expect(STRINGS.didNotOpen).toBe("That link didn't open. The place may be offline, or its site may not share it with other pages.");
      expect(byId('outer-notice').textContent).not.toMatch(/Access-Control|CORS|https?:/);
      expect(shown('outer-notice-link')).toBe(false);
      const acts = [...byId('outer-notice').querySelectorAll('button')].filter((b) => !b.hidden && b.id !== 'outer-notice-close');
      expect(acts.map((b) => b.textContent)).toEqual([STRINGS.tryAgain, STRINGS.backToLobby]);
      // Nothing of the page's says to click a world that is not there.
      expect(shown('outer-loading')).toBe(false);
      expect(shown('outer-cue')).toBe(false);
      acts[0]!.click();
      expect(theFrame()).not.toBe(first);
      expect(worldIn(theFrame())).toBe(WORLD);
      expect(shown('outer-notice')).toBe(false);
      say({ type: 'status', state: 'failed', url: WORLD });
      [...byId('outer-notice').querySelectorAll('button')].find((b) => b.textContent === STRINGS.backToLobby)!.click();
      expect(worldIn(theFrame())).toBe(LOBBY);
    });
  }

  it('the lobby itself not opening offers to try again, and no way back to where they already are', () => {
    mount();
    say({ type: 'status', state: 'failed', url: LOBBY, reason: 'unreachable' });
    const acts = [...byId('outer-notice').querySelectorAll('button')].filter((b) => !b.hidden && b.id !== 'outer-notice-close');
    expect(acts.map((b) => b.textContent)).toEqual([STRINGS.tryAgain]);
  });

  it('a place that did not open leaves the address that was tried in the field, to mend and try again', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'loading', url: WORLD });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
    expect(inBar()).toBe('worlds.example/a/world.veml');
    byId('outer-address').dispatchEvent(new Event('focus'));
    expect(inBar()).toBe(WORLD);
  });

  it('behind the message there is nothing: a frame that never had a place in it is not left showing an empty scene', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(byId('outer-stage').hasAttribute('data-blank')).toBe(false);
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
    expect(byId('outer-stage').hasAttribute('data-blank')).toBe(true);
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    expect(css).toMatch(/#outer-stage\[data-blank\] #outer-frame\s*\{[^}]*visibility:\s*hidden/);
    // The next place starts with its frame on show.
    byId('outer-notice-act').click();
    expect(byId('outer-stage').hasAttribute('data-blank')).toBe(false);
  });

  it('a door that led nowhere leaves the place the visitor is still in on show', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'status', state: 'failed', url: 'https://worlds.example/b/gone.veml', reason: 'unreachable' });
    expect(byId('outer-stage').hasAttribute('data-blank')).toBe(false);
  });

  it('every message the page shows can be closed', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'unreachable' });
    const close = byId('outer-notice-close');
    expect(close.tagName).toBe('BUTTON');
    expect(close.getAttribute('aria-label')).toBe(STRINGS.closePanel);
    close.click();
    expect(shown('outer-notice')).toBe(false);
    // And one with no buttons of its own.
    type('ftp://x');
    expect(shown('outer-notice')).toBe(true);
    expect(shown('outer-notice-close')).toBe(true);
  });

  it('a place closed for flooding the page is said so plainly, with the way back', () => {
    let at = 0;
    mount({ hash: formatWorldUrlHash(WORLD), options: { now: () => at } });
    for (let i = 0; i < 2000 && pageState() !== 'closed'; i += 1) say({ type: 'ready' });
    at = 1;
    expect(pageState()).toBe('closed');
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.flooded);
    expect(STRINGS.flooded).not.toMatch(/more than a world has reason/);
    [...byId('outer-notice').querySelectorAll('button')].find((b) => b.textContent === STRINGS.backToLobby)!.click();
    expect(worldIn(theFrame())).toBe(LOBBY);
  });

  it('opening another world puts the message away', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'failed', url: WORLD, reason: 'refused' });
    type(OTHER);
    expect(shown('outer-notice')).toBe(false);
  });
});

describe('nobody signs in here', () => {
  it('the page has no sign-in: not in the menu, not anywhere', () => {
    mount();
    byId('outer-menu').click();
    expect(document.getElementById('outer-sign')).toBeNull();
    expect(document.getElementById('outer-signed')).toBeNull();
    expect(document.body.hasAttribute('data-outer-pass')).toBe(false);
    expect(byId('outer').textContent).not.toMatch(/sign in|signed in|sign out/i);
  });

  it('a message that looks like a sign-in coming back is nothing to this page', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = byId('outer').innerHTML;
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'sign-in:return', code: 'c', state: 's', error: null }, origin: window.location.origin, source: null }));
    expect(byId('outer').innerHTML).toBe(before);
    expect(noted.size).toBe(0);
  });
});

describe('opening a model from the computer', () => {
  it('From your computer opens a panel that says what it takes, and Select is its one way to the file picker', () => {
    mount();
    byId('outer-file').click();
    expect(shown('outer-open')).toBe(true);
    expect(byId('outer-open').textContent).toContain(STRINGS.openHeading);
    expect(document.getElementById('outer-choose')).toBeNull();
    expect(byId('outer-open').querySelectorAll('button')).toHaveLength(1);
  });

  it('the dashed area holds the line itself, with no words of its own, and a smaller line says where the file goes', () => {
    mount({ options: { touch: false } });
    byId('outer-file').click();
    expect(byId('outer-drop').contains(byId('outer-open-line'))).toBe(true);
    expect(byId('outer-drop').textContent).toBe('Drop a File Here or Select');
    expect(byId('outer-open-stays').textContent).toBe('It opens in this tab. It stays on your device until you get a link.');
    expect(byId('outer-open').textContent).not.toMatch(/Nothing is uploaded|Drop a file here|Choose a file/);
  });

  it('on a phone the panel is word for word the same, from the bar or from the Menu, Select opening the picker', () => {
    for (const opener of ['outer-file', 'outer-menu-file']) {
      mount({ options: { touch: true } });
      if (opener === 'outer-menu-file') byId('outer-menu').click();
      byId(opener).click();
      expect(shown('outer-open'), opener).toBe(true);
      expect(byId('outer-open-heading').textContent).toBe('Upload Any 3D Model and Walk Into It');
      const line = byId('outer-open-line');
      expect(line.textContent).toBe('Drop a File Here or Select');
      expect(byId('outer-drop').contains(line)).toBe(true);
      expect(shown('outer-drop')).toBe(true);
      expect(byId('outer-drop').textContent).toBe('Drop a File Here or Select');
      let picked = 0;
      byId('outer-file-input').addEventListener('click', () => (picked += 1));
      line.querySelector('button')!.click();
      expect(picked).toBe(1);
      expect(byId('outer-open-stays').textContent).toBe('It opens in this tab. It stays on your device until you get a link.');
      expect(byId('outer-open').textContent).not.toMatch(/Nothing is uploaded|Choose a file|Select a File/);
      expect(byId('outer-open').querySelectorAll('button')).toHaveLength(1);
      page?.dispose();
      page = undefined;
    }
  });

  it('the panel is headed "Upload Any 3D Model and Walk Into It", and its line offers a drop or Select, which opens the file picker', () => {
    mount({ options: { touch: false } });
    byId('outer-file').click();
    expect(byId('outer-open-heading').textContent).toBe('Upload Any 3D Model and Walk Into It');
    expect(STRINGS.openHeading).toBe('Upload Any 3D Model and Walk Into It');
    const line = byId('outer-open-line');
    expect(line.textContent).toBe('Drop a File Here or Select');
    const select = line.querySelector('button')!;
    expect(select.textContent).toBe(STRINGS.select);
    let picked = 0;
    byId('outer-file-input').addEventListener('click', () => (picked += 1));
    select.click();
    expect(picked).toBe(1);
  });
});

describe('a file dropped anywhere on the page', () => {
  /** A drag event carrying `types` and, for a drop, `files`. */
  const drag = (type: string, types: string[], files: File[] = [], related: EventTarget | null = null): Event => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types, files } });
    Object.defineProperty(event, 'relatedTarget', { value: related });
    return event;
  };

  it('a file dragged over the page puts a layer over the world to drop it on, and dropping it there opens it as the picker would', async () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    expect(shown('outer-drop-layer')).toBe(false);
    document.dispatchEvent(drag('dragenter', ['Files']));
    expect(shown('outer-drop-layer')).toBe(true);
    expect(byId('outer-drop-layer').textContent).toBe(STRINGS.dropItHere);
    const dropping = drag('drop', ['Files'], [file('loft.glb', 'glTF')]);
    byId('outer-drop-layer').dispatchEvent(dropping);
    expect(dropping.defaultPrevented).toBe(true);
    expect(shown('outer-drop-layer')).toBe(false);
    await until(() => pageState() === 'import');
  });

  it('a file dragged over the world, which the page cannot see, is told it by the frame, and the layer comes up over it', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'dragging' });
    expect(shown('outer-drop-layer')).toBe(true);
  });

  it('the layer goes when the drag leaves the window, at Esc, and is never raised for a drag that carries no file', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    document.dispatchEvent(drag('dragenter', ['Files']));
    byId('outer-drop-layer').dispatchEvent(drag('dragleave', ['Files'], [], null));
    expect(shown('outer-drop-layer')).toBe(false);
    document.dispatchEvent(drag('dragenter', ['Files']));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shown('outer-drop-layer')).toBe(false);
    for (const types of [['text/uri-list'], ['text/plain'], []]) {
      document.dispatchEvent(drag('dragenter', types));
      expect(shown('outer-drop-layer'), types.join()).toBe(false);
    }
  });

  it('a drop with no file in it is not read: no link and no text is opened', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const before = theFrame();
    document.dispatchEvent(drag('dragenter', ['Files']));
    byId('outer-drop-layer').dispatchEvent(drag('drop', ['text/uri-list'], []));
    expect(theFrame()).toBe(before);
    expect(pageState()).not.toBe('import');
  });
});

describe('the Menu\'s rows', () => {
  it('every row has one picture before its words, hidden from a screen reader, and its words', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    const rows = [...byId('outer-menu-panel').querySelectorAll<HTMLElement>('.outer-row')];
    expect(rows.map((r) => r.id)).toEqual([
      'outer-look',
      'outer-menu-settings',
      'outer-copy-place',
      'outer-menu-forward',
      'outer-menu-reload',
      'outer-menu-fullscreen',
      'outer-menu-file',
      'outer-menu-worlds',
      'outer-how',
      'outer-about-open',
      'outer-forget',
    ]);
    for (const row of [...rows, byId('outer-services-heading')]) {
      const icons = row.querySelectorAll(':scope > svg.outer-icon');
      expect(icons, row.id).toHaveLength(1);
      expect(icons[0]!.getAttribute('aria-hidden'), row.id).toBe('true');
      expect((row.textContent ?? '').trim(), row.id).not.toBe('');
    }
    expect(byId('outer-look').firstElementChild?.nextElementSibling?.textContent).toBe('Style');
    expect(STRINGS.look).toBe('Style');
  });

  it('Settings, while a place is open, asks its frame to show the client\'s own settings: one fixed request, to that frame\'s origin alone, and the keyboard goes there', () => {
    mount();
    expect(shown('outer-menu-settings')).toBe(false);
    page?.dispose();
    mount({ hash: formatWorldUrlHash(WORLD) });
    say({ type: 'status', state: 'entered', url: WORLD });
    byId('outer-menu').click();
    expect(shown('outer-menu-settings')).toBe(true);
    expect(byId('outer-menu-settings').textContent).toBe(STRINGS.settings);
    expect(STRINGS.settings).toBe('Settings');
    sent = [];
    const frame = theFrame();
    let focused = 0;
    frame.focus = () => void (focused += 1);
    byId('outer-menu-settings').click();
    // A world's frame has no origin to name: the fixed request goes to its window, whatever its origin.
    expect(sent).toEqual([{ frame, data: { type: 'webverse-show-menu' }, target: '*' }]);
    expect(Object.keys(sent[0]!.data as object)).toEqual(['type']);
    // The Menu closes, and the keyboard goes into the frame, where the settings now are.
    expect(shown('outer-menu-panel')).toBe(false);
    expect(focused).toBe(1);
  });
});

describe('opening a model from the computer, again', () => {

  it('the file is handed, as it is, to a frame of its own once that frame is ready, and to no other', async () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    choose(file('loft.glb', 'glTF'), file('wall.png', 'PNG'));
    await until(() => pageState() === 'import');
    const frame = theFrame();
    // The frame's address, and after it the secret its host checks: StraightFour with no rights, WebVerse its host.
    expect(frame.src.startsWith(`${importOrigin()}/${IMPORT_PAGE}?bar=1#secret=`)).toBe(true);
    // A file's frame has no rights either.
    expect(frame.getAttribute('sandbox')).toBe(WORLD_FRAME_SANDBOX);
    expect(sent).toEqual([]);
    say({ type: 'import', state: 'ready' });
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.frame).toBe(frame);
    // On the port WebVerse handed that StraightFour at start, to no other document.
    expect(sent[0]!.target).toBe('port');
    const models = readImportModels(sent[0]!.data);
    expect(models?.map((f) => f.name)).toEqual(['loft.glb', 'wall.png']);
    expect(new TextDecoder().decode(models![0]!.bytes)).toBe('glTF');
    // A file has no address. The field says what it is in plain words that could not be taken for one, and
    // is empty the moment the visitor goes to type in it.
    expect(inBar()).toBe(STRINGS.fileOnComputer('loft.glb'));
    expect(STRINGS.fileOnComputer('loft.glb')).toBe('loft.glb, on your computer');
    expect(readBarInput(inBar()).kind).not.toBe('address');
    byId('outer-address').dispatchEvent(new Event('focus'));
    expect(inBar()).toBe('');
    byId('outer-address').dispatchEvent(new Event('blur'));
    expect(inBar()).toBe(STRINGS.fileOnComputer('loft.glb'));
    expect(document.title).toBe(STRINGS.tabTitle('loft.glb'));
  });

  it('in their own file the visitor is told to click it, and the bar steps aside when they do, as in any place', async () => {
    mount({ options: { touch: false } });
    await makeWorld();
    await until(() => shown('outer-card'));
    expect(shown('outer-cue')).toBe(true);
    say({ type: 'walking', on: true });
    expect(shown('outer-cue')).toBe(false);
    expect(shown('outer-bar')).toBe(false);
    say({ type: 'walking', on: false });
    expect(shown('outer-bar')).toBe(true);
  });

  it('this page converts nothing itself: no converter is among what it can load', () => {
    const source = readFileSync(join(__dirname, '../../src/outer/outerPage.ts'), 'utf8');
    expect(source).not.toMatch(/import\/importMode|ingest\/browser|buildWorld|runImport/);
  });

  it(`opening files counts against the ${FRESH_PER_MINUTE} fresh StraightFours a minute, as places do`, async () => {
    mount();
    const made = new Set<HTMLIFrameElement>();
    for (let i = 0; i < FRESH_PER_MINUTE + 5; i++) {
      choose(file(`m${i}.glb`));
      for (let k = 0; k < 5; k++) await new Promise((r) => setTimeout(r, 0));
      made.add(theFrame());
    }
    expect(made.size).toBeLessThanOrEqual(FRESH_PER_MINUTE);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.tooManyPlaces);
  });

  it('the world the frame made comes back as files, and the page offers to save it', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    expect(shown('outer-card')).toBe(false);
    post(importHandoff(BUILT.title, BUILT.files));
    say({ type: 'import', state: 'opened' });
    // The world comes back on the port, a turn later.
    await until(() => shown('outer-card'));
    expect(byId('outer-card').textContent).toContain(STRINGS.youAreIn('loft.glb'));
    // It does not count files at a visitor who opened one.
    expect(byId('outer-card').textContent).not.toMatch(/\d+ (files?|bytes|kB|MB)/);
    // With somewhere to post it the link comes first, and the folder is one step away.
    expect(shown('outer-save')).toBe(false);
    expect(byId('outer-own-toggle').textContent).toBe(STRINGS.ownInstead);
  });

  it('Put it on your own site instead replaces what the card says: its own heading, three steps, and one way back', async () => {
    mount();
    await makeWorld();
    byId('outer-own-toggle').click();
    expect(byId('outer-card-heading').textContent).toBe(STRINGS.ownHeading);
    expect(shown('outer-save')).toBe(true);
    expect(byId('outer-own-steps').querySelectorAll('li')).toHaveLength(3);
    // Nothing about getting a link is left beside it, and the way back names the service.
    expect(shown('outer-publish')).toBe(false);
    expect(shown('outer-own-toggle')).toBe(false);
    expect(shown('outer-card-line')).toBe(false);
    expect(byId('outer-own-back').textContent).toBe(STRINGS.ownBack('publish.example'));
    byId('outer-own-back').click();
    expect(byId('outer-card-heading').textContent).toBe(STRINGS.youAreIn('loft.glb'));
    expect(shown('outer-publish')).toBe(true);
    expect(shown('outer-save')).toBe(false);
  });

  it('the card can be closed and is not lost: the bar keeps a button that brings it back as it was', async () => {
    mount();
    expect(shown('outer-card-chip')).toBe(false);
    await makeWorld();
    // While the card is open the bar does not offer the same thing a second time.
    expect(shown('outer-card')).toBe(true);
    expect(shown('outer-card-chip')).toBe(false);
    byId<HTMLInputElement>('outer-name').value = 'Beach house';
    byId('outer-only').click();
    byId('outer-card-close').click();
    expect(shown('outer-card')).toBe(false);
    expect(shown('outer-card-chip')).toBe(true);
    expect(byId('outer-card-chip').textContent).toBe(STRINGS.getLink);
    byId('outer-card-chip').click();
    expect(shown('outer-card')).toBe(true);
    expect(shown('outer-card-chip')).toBe(false);
    expect(byId<HTMLInputElement>('outer-name').value).toBe('Beach house');
    expect(byId<HTMLInputElement>('outer-only').checked).toBe(true);
    // Gone with the file: in another place there is nothing to bring back.
    byId('outer-card-close').click();
    byId('outer-home').click();
    expect(shown('outer-card-chip')).toBe(false);
  });

  it('while the bar has the button back to the card, the field still says what the place is', async () => {
    mount();
    await makeWorld();
    byId('outer-card-close').click();
    expect(byId('outer').hasAttribute('data-chip')).toBe(true);
    // The field goes on saying what the place is, with the button to its card beside it.
    expect(inBar()).toBe(STRINGS.fileOnComputer('loft.glb'));
    byId('outer-card-chip').click();
    expect(byId('outer').hasAttribute('data-chip')).toBe(false);
  });

  it('the card is closed from its corner, and scrolls, when it must, with a thin bar that suits the glass', async () => {
    mount();
    await makeWorld();
    const close = byId('outer-card-close');
    expect(close.getAttribute('aria-label')).toBe(STRINGS.closePanel);
    expect((close.textContent ?? '').trim()).toBe('');
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    expect(css).toMatch(/\.outer-panel\s*\{[^}]*scrollbar-width:\s*thin/);
  });

  it('the name the visitor gives is the place\'s own name from then on: it is written into the world\'s document before it is handed anywhere', async () => {
    mount();
    choose(file('rock_large.glb'));
    await until(() => pageState() === 'import' && !shown('outer-card'));
    say({ type: 'import', state: 'ready' });
    const veml = '<veml><metadata><title>rock_large</title></metadata><environment/></veml>';
    post(importHandoff('rock_large', [{ path: 'index.veml', bytes: bytes(veml) }, { path: 'assets/model.glb', bytes: bytes('glTF') }]));
    say({ type: 'import', state: 'opened' });
    await until(() => shown('outer-card'));
    byId<HTMLInputElement>('outer-name').value = 'Grey & <rock>';
    byId('outer-publish').click();
    await handedOver();
    const handover = handoff.submitted[0]!;
    const sentDoc = new TextDecoder().decode(handover.files.find((f) => f.path === 'index.veml')!.bytes);
    expect(sentDoc).toContain('<title>Grey &amp; &lt;rock&gt;</title>');
    expect(sentDoc).not.toContain('rock_large');
    // The list of files sent with it says the size of what is really sent.
    const manifest = JSON.parse(handover.fields.find(([key]) => key === 'manifest')![1]) as { files: Array<{ path: string; bytes: number }> };
    for (const f of handover.files) expect(manifest.files.find((m) => m.path === f.path)?.bytes, f.path).toBe(f.bytes.byteLength);
    // What is kept for coming back unposted is the same world, under the same name.
    expect(new TextDecoder().decode(handoff.keptWorlds[0]!.files.find((f) => f.path === 'index.veml')!.bytes)).toBe(sentDoc);
  });

  it('opening the menu, or any panel of the bar, puts the card out of its way; the button in the bar brings it back', async () => {
    mount();
    await makeWorld();
    for (const opener of ['outer-menu', 'outer-worlds', 'outer-file']) {
      byId(opener).click();
      expect(shown('outer-card'), opener).toBe(false);
      byId('outer-card-chip').click();
      expect(shown('outer-card'), opener).toBe(true);
      expect(byId(opener).getAttribute('aria-expanded'), opener).toBe('false');
    }
  });

  it('walking in their file puts the card away with the bar, and it is there again when they stop', async () => {
    mount();
    await makeWorld();
    say({ type: 'walking', on: true });
    expect(shown('outer-card')).toBe(false);
    say({ type: 'walking', on: false });
    expect(shown('outer-card-chip')).toBe(true);
    byId('outer-card-chip').click();
    expect(shown('outer-card')).toBe(true);
  });

  it('with nowhere to post it the button in the bar still brings the card back, under the page\'s word for the file', async () => {
    mount({ service: null });
    await makeWorld();
    expect(byId('outer-card-chip').textContent).toBe(STRINGS.yourFile);
    byId('outer-card-close').click();
    byId('outer-card-chip').click();
    expect(shown('outer-save')).toBe(true);
    expect(shown('outer-own-back')).toBe(false);
  });

  it('the address of a folder put on a site of one\'s own opens the world inside it', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    post(importHandoff(BUILT.title, BUILT.files));
    say({ type: 'import', state: 'opened' });
    byId('outer-own-toggle').click();
    byId<HTMLInputElement>('outer-own-address').value = 'https://mine.example/loft/';
    byId('outer-own-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(worldIn(theFrame())).toBe('https://mine.example/loft/index.veml');
  });

  it('what comes back is taken only from that frame at its own origin, and only if it is a world', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    post(importHandoff(BUILT.title, BUILT.files), { origin: 'https://evil.example' });
    post(importHandoff(BUILT.title, BUILT.files), { source: {} });
    post(importHandoff('x', [{ path: '../index.veml', bytes: bytes('x') }]));
    post({ worldImport: 1, title: 'x', files: 'none' });
    // The frame says it opened: had any of those been taken for the world, the card would offer it now.
    say({ type: 'import', state: 'opened' });
    expect(shown('outer-card')).toBe(false);
  });

  it('a world frame cannot hand the page a world to publish', () => {
    mount({ hash: formatWorldUrlHash(WORLD) });
    post(importHandoff(BUILT.title, BUILT.files));
    say({ type: 'import', state: 'opened' });
    expect(shown('outer-card')).toBe(false);
    expect(pageState()).not.toBe('import');
  });

  it('a file that could not be turned into a world is said so in a plain sentence', async () => {
    mount();
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    say({ type: 'import', state: 'failed' });
    expect(byId('outer-notice').textContent).toBe(STRINGS.importFailed);
    expect(shown('outer-card')).toBe(false);
  });

  it('a file that is no model is refused here, and no frame is made for it', async () => {
    mount();
    const lobbyFrame = theFrame();
    choose(file('notes.txt'));
    await until(() => shown('outer-notice'));
    expect(theFrame()).toBe(lobbyFrame);
    expect(sent).toEqual([]);
  });

});

describe('getting a link: the world is handed to the service the page names', () => {
  const field = (handover: Handover, name: string): string | undefined => handover.fields.find(([key]) => key === name)?.[1];

  it('the card says where it goes, in the page\'s own words for the service', async () => {
    mount();
    await makeWorld();
    expect(byId('outer-publish').textContent).toBe(STRINGS.getLink);
    expect(byId('outer-card').textContent).toContain(SAYS);
    // Those are the deployment's words for its service. The page's own, for a service nobody has described, say
    // only what the page knows: where the place is sent.
    expect(STRINGS.getLinkDoes('other.example')).toBe('Get a link sends this place to other.example.');
    expect(JSON.stringify(STRINGS, (_, v: unknown) => (typeof v === 'function' ? (v as (...a: string[]) => string)('x', 'y') : v))).not.toMatch(/\bfree\b|anyone can find|people you name/i);
  });

  it('what Get a link does is said before the button, then the name, then the tick with what it does, then the button', async () => {
    mount();
    await makeWorld();
    const order = ['outer-card-does', 'outer-name', 'outer-only', 'outer-only-line', 'outer-publish'].map((id) => byId(id));
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, order[i]!.id).toBeTruthy();
    }
    expect(byId('outer-card-does').textContent).toBe(SAYS);
    expect(byId('outer-only-line').textContent).toBe(TICK);
    expect(byId('outer-only').getAttribute('aria-describedby')).toBe('outer-only-line');
  });

  it('the world goes under the name the visitor gives it, which starts as the file\'s own without its ending', async () => {
    mount();
    await makeWorld('Beach-House.v2.glb');
    const name = byId<HTMLInputElement>('outer-name');
    expect(name.value).toBe('Beach-House.v2');
    expect(name.labels?.[0]?.textContent).toBe(STRINGS.nameLabel);
    name.value = '  Beach house  ';
    byId('outer-publish').click();
    await handedOver();
    expect(field(handoff.submitted[0]!, 'name')).toBe('Beach house');
    expect((JSON.parse(noted.get(PENDING_KEY)!) as { name: string }).name).toBe('Beach house');
  });

  it('a name left empty is the file\'s own', async () => {
    mount();
    await makeWorld('loft.glb');
    byId<HTMLInputElement>('outer-name').value = '   ';
    byId('outer-publish').click();
    await handedOver();
    expect(field(handoff.submitted[0]!, 'name')).toBe('loft');
  });

  it('Get a link keeps the world, notes that the tab is leaving, and takes the tab to that service; the form follows when it is back', async () => {
    mount();
    await makeWorld();
    byId('outer-publish').click();
    await until(() => handoff.went.length === 1);
    // Kept and noted before the tab leaves: once it has gone there is no later.
    // What is kept is what will be sent: the same files, under the name it goes by.
    expect(handoff.keptWorlds).toHaveLength(1);
    expect(handoff.keptWorlds[0]!.title).toBe('loft');
    expect(handoff.keptWorlds[0]!.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
    expect(handoff.keptWorlds[0]!.files[1]!.bytes).toEqual(BUILT.files[1]!.bytes);
    expect(shown('outer-card-note')).toBe(true);
    expect(byId('outer-card-note').textContent).toBe(STRINGS.leavingFor('publish.example'));
    // Nothing of the place is in those words until it is true: no file has gone.
    expect(STRINGS.leavingFor('publish.example')).not.toMatch(/sending/i);
    // The frame was sent the file, and since then only the question for a picture of the view.
    expect(sent.map((m) => m.data).slice(1)).toEqual([askPicture()]);
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    const handover = handoff.submitted[0]!;
    expect(handover.action).toBe(SERVICE);
    expect(field(handover, 'return_to')).toBe(window.location.origin + window.location.pathname);
    expect(field(handover, 'visibility')).toBe('public');
    expect(field(handover, 'name')).toBe('loft');
    expect(handover.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
    // Kept again, since the tab leaves again, and what is kept is what was sent.
    expect(handoff.keptWorlds).toHaveLength(2);
    expect(handoff.keptWorlds[1]!.title).toBe('loft');
    // The note says what the tab will need to know a return as its own: the state, the name, where it went,
    // and that the form has gone.
    expect(JSON.parse(noted.get(PENDING_KEY)!)).toEqual({ state: handover.state, name: 'loft', service: SERVICE_ORIGIN, step: 'sent' });
    expect(field(handover, 'state')).toBe(handover.state);
  });

  it('Get a link takes a picture of the view: asked of the frame, kept beside the place, and sent as its preview', async () => {
    mount();
    await makeWorld();
    byId('outer-publish').click();
    await until(() => sent.some((m) => isPictureAsk(m.data)));
    // Nothing leaves before the frame answers, or the wait for it runs out.
    expect(handoff.went).toHaveLength(0);
    const shot = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 5]);
    startedPorts.get(frames()[0]!)!.postMessage(pictureAnswer(shot));
    await until(() => handoff.went.length === 1);
    // Kept beside the place and not among its files: the place itself is as the visitor made it.
    expect([...handoff.keptWorlds[0]!.picture!]).toEqual([...shot]);
    expect(handoff.keptWorlds[0]!.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    const handover = handoff.submitted[0]!;
    expect(field(handover, 'picture')).toBe('thumbnail.jpg');
    expect(handover.files.map((f) => f.path)).toEqual([...BUILT.files.map((f) => f.path), 'thumbnail.jpg']);
    expect([...handover.files[handover.files.length - 1]!.bytes]).toEqual([...shot]);
    expect(new TextDecoder().decode(handover.files.find((f) => f.path === 'index.veml')!.bytes)).toContain('<preview src="thumbnail.jpg"/>');
    expect(JSON.parse(field(handover, 'manifest')!).files.map((f: { path: string }) => f.path)).toContain('thumbnail.jpg');
  });

  it('no picture is taken of a place only some people may see: the frame is not asked, and none is sent', async () => {
    mount();
    await makeWorld();
    byId<HTMLInputElement>('outer-only').click();
    byId('outer-publish').click();
    await until(() => handoff.went.length === 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.some((m) => isPictureAsk(m.data))).toBe(false);
    expect(handoff.keptWorlds[0]!.picture).toBeUndefined();
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    expect(field(handoff.submitted[0]!, 'picture')).toBeUndefined();
    expect(handoff.submitted[0]!.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
  });

  it('a frame that gives no picture does not hold the place back: it goes as it is, with none', async () => {
    mount();
    await makeWorld();
    byId('outer-publish').click();
    await handedOver();
    expect(handoff.keptWorlds[0]!.picture).toBeUndefined();
    expect(field(handoff.submitted[0]!, 'picture')).toBeUndefined();
    expect(handoff.submitted[0]!.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
  });

  it('ticking Only People I Allow hands it over restricted', async () => {
    mount();
    await makeWorld();
    const only = byId<HTMLInputElement>('outer-only');
    expect(only.type).toBe('checkbox');
    expect(only.checked).toBe(false);
    expect(only.closest('label')?.textContent).toContain(STRINGS.onlyPeopleIAllow);
    only.click();
    byId('outer-publish').click();
    await handedOver();
    expect(field(handoff.submitted[0]!, 'visibility')).toBe('restricted');
  });

  it('a service nobody has described gets no promise from the page: where the place is sent, and no tick', async () => {
    mount({ services: [{ address: SERVICE }] });
    await makeWorld();
    expect(byId('outer-card-does').textContent).toBe(STRINGS.getLinkDoes('publish.example'));
    expect(shown('outer-only-label')).toBe(false);
    expect(shown('outer-only-line')).toBe(false);
    // A tick left on from another service is not sent to one that never said it keeps places to a few.
    byId<HTMLInputElement>('outer-only').checked = true;
    byId('outer-publish').click();
    await handedOver();
    expect(field(handoff.submitted[0]!, 'visibility')).toBe('public');
  });

  it('the deployment\'s words for its service are shown as text, cut to one short line each', async () => {
    mount({ services: [{ address: SERVICE, says: `<b>Free</b> ${'x'.repeat(400)}`, tick: '  Only\n those you name.  ' }] });
    await makeWorld();
    expect(byId('outer-card-does').querySelector('b')).toBeNull();
    expect(byId('outer-card-does').textContent!.length).toBeLessThanOrEqual(200);
    expect(byId('outer-only-line').textContent).toBe('Only those you name.');
  });

  it('under the name the card says who will see it: the file\'s own name is offered, not sent unseen', async () => {
    mount();
    await makeWorld();
    expect(byId('outer-name-line').textContent).toBe(STRINGS.nameLine);
    expect(STRINGS.nameLine).toMatch(/everyone/i);
    expect(byId('outer-name').getAttribute('aria-describedby')).toBe('outer-name-line');
    const order = ['outer-name', 'outer-name-line', 'outer-publish'].map((id) => byId(id));
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the address to come back to is the page\'s own, whatever world a link named', async () => {
    mount({ search: `?world=${encodeURIComponent(WORLD)}` });
    await makeWorld();
    byId('outer-publish').click();
    await handedOver();
    expect(field(handoff.submitted[0]!, 'return_to')).toBe(window.location.origin + window.location.pathname);
  });

  it('a page that names no service offers the folder and no link', async () => {
    mount({ service: null });
    await makeWorld();
    expect(shown('outer-publish')).toBe(false);
    expect(shown('outer-save')).toBe(true);
  });

  it('a page whose own policy would stop the form offers no link, sooner than a button that does nothing', async () => {
    for (const policy of [policyFor("'none'"), policyFor('https://elsewhere.example'), "default-src 'none'"]) {
      mount({ policy });
      await makeWorld();
      expect(shown('outer-publish'), policy).toBe(false);
      page?.dispose();
    }
  });

  it('nor does a page that would send the service no word of where the form came from', async () => {
    mount({ referrer: 'no-referrer' });
    await makeWorld();
    expect(shown('outer-publish')).toBe(false);
  });

  it('an address that is not a service\'s is no service', async () => {
    for (const service of ['http://publish.example/handoff', 'javascript:alert(1)', 'https://user:pw@publish.example/handoff']) {
      mount({ service, policy: policyFor('https://publish.example') });
      await makeWorld();
      expect(shown('outer-publish'), service).toBe(false);
      page?.dispose();
    }
  });
});

describe('the menu says where Get a link puts a place', () => {
  const HUB = { name: 'Harbor', address: SERVICE, says: SAYS, tick: TICK };
  const OTHER_SERVICE = { name: 'Other Place', address: 'https://other.example/in' };
  const rows = (): HTMLElement[] => [...byId('outer-services').querySelectorAll<HTMLElement>('[data-service-origin]')];
  const field = (handover: Handover, name: string): string | undefined => handover.fields.find(([key]) => key === name)?.[1];

  it('a page that names no service says nothing of it', () => {
    mount({ service: null });
    byId('outer-menu').click();
    expect(shown('outer-services')).toBe(false);
  });

  it('with one service it is a line, the service\'s name over its site, with no choice to make', () => {
    mount({ services: [HUB] });
    byId('outer-menu').click();
    expect(shown('outer-services')).toBe(true);
    expect(byId('outer-services-heading').textContent).toBe(STRINGS.linkPutsOn);
    expect(STRINGS.linkPutsOn).toBe('Get a link puts your place on');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.tagName).not.toBe('BUTTON');
    expect([...rows()[0]!.children].map((line) => line.textContent)).toEqual(['Harbor', 'publish.example']);
  });

  it('a service the page gives no name is called by its site, once', () => {
    mount({ services: [{ address: SERVICE }] });
    byId('outer-menu').click();
    expect([...rows()[0]!.children].filter((line) => !(line as HTMLElement).hidden).map((line) => line.textContent)).toEqual(['publish.example']);
  });

  it('with several, each is a choice, the first chosen; choosing another is what the card, the hand-over and the next visit follow', async () => {
    mount({ services: [HUB, OTHER_SERVICE] });
    await makeWorld();
    expect(byId('outer-card-does').textContent).toBe(SAYS);
    byId('outer-menu').click();
    expect(rows().map((row) => [row.tagName, row.getAttribute('aria-pressed'), row.dataset.serviceOrigin])).toEqual([
      ['BUTTON', 'true', 'https://publish.example'],
      ['BUTTON', 'false', 'https://other.example'],
    ]);
    expect([...rows()[1]!.children].map((line) => line.textContent)).toEqual(['Other Place', 'other.example']);
    rows()[1]!.click();
    expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    // The card for the file says the new place, in every line that names one.
    byId('outer-card-chip').click();
    expect(byId('outer-card-does').textContent).toBe(STRINGS.getLinkDoes('other.example'));
    // Nobody has said that service can keep a place to a few people: the tick is not offered for it.
    expect(shown('outer-only-label')).toBe(false);
    expect(shown('outer-only-line')).toBe(false);
    byId('outer-own-toggle').click();
    expect(byId('outer-own-back').textContent).toBe(STRINGS.ownBack('other.example'));
    byId('outer-own-back').click();
    byId('outer-publish').click();
    await until(() => handoff.went.length === 1);
    expect(byId('outer-card-note').textContent).toBe(STRINGS.leavingFor('other.example'));
    await handedOver();
    expect(handoff.submitted[0]!.action).toBe(OTHER_SERVICE.address);
    expect(field(handoff.submitted[0]!, 'return_to')).toBe(window.location.origin + window.location.pathname);
    // Remembered, by its origin and nothing else.
    expect(kept.get('webverse.outer.service')).toBe('https://other.example');
    page?.dispose();
    mount({ services: [HUB, OTHER_SERVICE] });
    byId('outer-menu').click();
    expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  });

  it('a remembered choice the page was not built with is not followed: the first service is', async () => {
    kept.set('webverse.outer.service', 'https://evil.example');
    mount({ services: [HUB, OTHER_SERVICE] });
    await makeWorld();
    expect(byId('outer-card-does').textContent).toBe(SAYS);
    byId('outer-publish').click();
    await handedOver();
    expect(handoff.submitted[0]!.action).toBe(SERVICE);
  });

  it('a service the page\'s own policy would stop a form reaching is not offered among them', () => {
    mount({ services: [HUB, OTHER_SERVICE], policy: policyFor(SERVICE_ORIGIN) });
    byId('outer-menu').click();
    expect(rows().map((row) => row.dataset.serviceOrigin)).toEqual(['https://publish.example']);
  });

  describe('the terms of the service, under Get a link', () => {
    const TERMS = 'https://harbor.example/terms.html';
    const PRIVACY = 'https://harbor.example/privacy.html';
    const links = (): HTMLAnchorElement[] => [...byId('outer-terms-line').querySelectorAll('a')];

    it('a service that comes with its terms has one line saying so, the terms and the privacy policy each a link', async () => {
      mount({ services: [{ ...HUB, terms: TERMS, privacy: PRIVACY }] });
      await makeWorld();
      expect(shown('outer-terms-line')).toBe(true);
      expect(byId('outer-terms-line').textContent).toBe('By getting a link you agree to the terms of Harbor. See its privacy policy.');
      expect(links().map((link) => [link.textContent, link.href])).toEqual([
        ['terms of Harbor', TERMS],
        ['privacy policy', PRIVACY],
      ]);
    });

    it('each link opens in a new tab, and the page it opens is given no hold on this one', async () => {
      mount({ services: [{ ...HUB, terms: TERMS, privacy: PRIVACY }] });
      await makeWorld();
      expect(links()).toHaveLength(2);
      for (const link of links()) {
        expect(link.target).toBe('_blank');
        expect(link.rel.split(' ')).toContain('noopener');
      }
    });

    it('terms alone are a line with one link', async () => {
      mount({ services: [{ ...HUB, terms: TERMS }] });
      await makeWorld();
      expect(byId('outer-terms-line').textContent).toBe('By getting a link you agree to the terms of Harbor.');
      expect(links().map((link) => link.href)).toEqual([TERMS]);
    });

    it('a service that comes with none has no line, and the card is as it was', async () => {
      mount({ services: [HUB] });
      await makeWorld();
      expect(shown('outer-publish')).toBe(true);
      expect(shown('outer-terms-line')).toBe(false);
      expect(links()).toEqual([]);
      expect(byId('outer-publish').hasAttribute('aria-describedby')).toBe(false);
    });

    it('an address that is not https is not shown: no line for such terms, no link for such a privacy policy', async () => {
      for (const bad of ['http://harbor.example/terms.html', 'javascript:alert(1)', 'https://user:pw@harbor.example/terms', '/terms.html', 'not an address']) {
        mount({ services: [{ ...HUB, terms: bad, privacy: PRIVACY }] });
        await makeWorld();
        expect(shown('outer-terms-line'), bad).toBe(false);
        expect(links(), bad).toEqual([]);
        page?.dispose();
      }
      mount({ services: [{ ...HUB, terms: TERMS, privacy: 'http://harbor.example/privacy.html' }] });
      await makeWorld();
      expect(byId('outer-terms-line').textContent).toBe('By getting a link you agree to the terms of Harbor.');
      expect(links().map((link) => link.href)).toEqual([TERMS]);
    });

    it('is read with the button: the button is described by the line', async () => {
      mount({ services: [{ ...HUB, terms: TERMS }] });
      await makeWorld();
      expect(byId('outer-publish').getAttribute('aria-describedby')).toBe('outer-terms-line');
      expect(byId('outer-terms-line').tagName).toBe('P');
    });

    // On a phone the card is as tall as its lines. The line comes after the button, so it cannot push the button down.
    it('comes straight after the button in the card, never before it', async () => {
      mount({ services: [{ ...HUB, terms: TERMS, privacy: PRIVACY }] });
      await makeWorld();
      expect(byId('outer-publish').nextElementSibling).toBe(byId('outer-terms-line'));
    });

    it('follows the service chosen: another service\'s terms are not said of this one', async () => {
      mount({ services: [{ ...HUB, terms: TERMS }, OTHER_SERVICE] });
      await makeWorld();
      expect(shown('outer-terms-line')).toBe(true);
      byId('outer-menu').click();
      rows()[1]!.click();
      byId('outer-card-chip').click();
      expect(shown('outer-terms-line')).toBe(false);
      expect(links()).toEqual([]);
      expect(byId('outer-publish').hasAttribute('aria-describedby')).toBe(false);
    });
  });

  describe('a service the visitor adds', () => {
    const MINE = 'https://mine.example';
    const KEY = 'webverse.outer.added';
    const MINE_ADDRESS = `${MINE}/handoff`;
    /** What is kept of the services a visitor added: each one's address. */
    const keep = (...addresses: string[]): void => void kept.set(KEY, JSON.stringify(addresses.map((address) => ({ address }))));
    const add = async (typed: string): Promise<void> => {
      byId<HTMLInputElement>('outer-service-address').value = typed;
      byId('outer-service-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await until(() => !byId<HTMLButtonElement>('outer-service-add').disabled);
    };
    /** The browser loading the page again, as the page asked: the same storage and tab, a new page. */
    const loadAgain = (o: Parameters<typeof mount>[0] = { services: [HUB] }): void => {
      page?.dispose();
      const keptWorld = handoff.keptWorlds[handoff.keptWorlds.length - 1] ?? null;
      handoff = fakeHandoff();
      handoff.waiting = keptWorld;
      mount(o);
    };
    const origins = (): Array<string | undefined> => rows().map((row) => row.dataset.serviceOrigin);
    const policies = (): string[] => [...document.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].map((meta) => meta.getAttribute('content') ?? '');

    it('the section has the field and its button, in the sketch\'s words', () => {
      mount({ services: [HUB] });
      byId('outer-menu').click();
      expect(byId<HTMLInputElement>('outer-service-address').getAttribute('aria-label')).toBe(STRINGS.serviceAddress);
      expect(byId<HTMLInputElement>('outer-service-address').placeholder).toBe(STRINGS.serviceAddress);
      expect(STRINGS.serviceAddress).toBe("A service's address");
      expect(byId('outer-service-add').textContent).toBe(STRINGS.addService);
      expect(STRINGS.addService).toBe('Add');
    });

    it('pasting a service\'s address keeps it and loads the page again; after that it is a choice, called by its site, and not chosen', async () => {
      mount({ services: [HUB] });
      byId('outer-menu').click();
      await add(`  ${MINE_ADDRESS} `);
      // Kept: its address and nothing else. The page as it stands cannot send a form there, so it loads again.
      expect(JSON.parse(kept.get(KEY)!)).toEqual([{ address: MINE_ADDRESS }]);
      expect(reloads).toBe(1);
      expect(policies()).toEqual([builtPolicy([SERVICE_ORIGIN]), `form-action ${SERVICE_ORIGIN}`]);
      loadAgain();
      expect(policies()).toEqual([builtPolicy([SERVICE_ORIGIN]), `form-action ${SERVICE_ORIGIN} ${MINE}`]);
      await until(() => shown('outer-notice'));
      expect(byId('outer-notice-text').textContent).toBe(STRINGS.addedService('mine.example'));
      expect(STRINGS.addedService('mine.example')).toBe('Added mine.example.');
      expect(noted.has(ADDED_NOTE_KEY)).toBe(false);
      byId('outer-menu').click();
      expect(origins()).toEqual([SERVICE_ORIGIN, MINE]);
      const mine = rows()[1]!;
      expect(mine.tagName).toBe('BUTTON');
      // It has no name of its own: its site, once.
      expect([...mine.children].filter((line) => !(line as HTMLElement).hidden).map((line) => line.textContent)).toEqual(['mine.example']);
      // Adding is not choosing.
      expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      expect(kept.has('webverse.outer.service')).toBe(false);
      // The page says it was added once: another load says nothing.
      loadAgain();
      expect(shown('outer-notice')).toBe(false);
    });

    it('asks no service for anything, the pasted one included', async () => {
      const realFetch = window.fetch;
      const asked: string[] = [];
      window.fetch = (async (url: string) => {
        asked.push(String(url));
        throw new Error('the page asked a site for something');
      }) as unknown as typeof window.fetch;
      try {
        mount({ services: [HUB] });
        byId('outer-menu').click();
        await add(MINE_ADDRESS);
        loadAgain();
        // The page fetches a world's start document itself, as StraightFour's host; never a service's address.
        const services = [new URL(SERVICE).origin, new URL(MINE).origin];
        expect(asked.filter((u) => services.includes(new URL(u).origin))).toEqual([]);
      } finally {
        window.fetch = realFetch;
      }
    });

    it('what is not a whole https address is not added, and the page says what to paste', async () => {
      mount({ services: [HUB] });
      byId('outer-menu').click();
      expect(STRINGS.pasteAddress).toBe('Paste the address the service gives you for WebVerse. It starts with https://');
      for (const typed of ['mine.example', 'mine.example/handoff', 'http://mine.example/handoff', 'http://127.0.0.1:8787/handoff', 'javascript:alert(1)', 'https://*.example/in', 'two words', '']) {
        await add(typed);
        expect(byId('outer-service-note').textContent, typed).toBe(STRINGS.pasteAddress);
      }
      expect(kept.has(KEY)).toBe(false);
      expect(reloads).toBe(0);
      expect(origins()).toEqual([SERVICE_ORIGIN]);
    });

    it('a build for this machine takes a service on this machine in the clear; no other build does', async () => {
      const local = { name: 'Here', address: 'http://127.0.0.1:8787/handoff' };
      mount({ services: [local], policy: `${builtPolicy(['http://127.0.0.1:8787'])} http://127.0.0.1:* http://localhost:*` });
      byId('outer-menu').click();
      await add('http://localhost:9000/in');
      expect(JSON.parse(kept.get(KEY)!)).toEqual([{ address: 'http://localhost:9000/in' }]);
      expect(reloads).toBe(1);
    });

    it('a service the page already has is not added a second time, and nothing is chosen for the visitor', async () => {
      keep(MINE_ADDRESS);
      mount({ services: [HUB, OTHER_SERVICE] });
      byId('outer-menu').click();
      for (const had of [OTHER_SERVICE.address, MINE_ADDRESS]) {
        await add(had);
        expect(byId('outer-service-note').textContent, had).toBe(STRINGS.alreadyHere);
      }
      expect(JSON.parse(kept.get(KEY)!)).toEqual([{ address: MINE_ADDRESS }]);
      expect(reloads).toBe(0);
      expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    });

    it('a place made from the visitor\'s own file is kept across the load and is there after it', async () => {
      mount({ services: [HUB] });
      await makeWorld('loft.glb');
      byId('outer-menu').click();
      await add(MINE_ADDRESS);
      expect(handoff.keptWorlds).toHaveLength(1);
      expect(handoff.keptWorlds[0]!.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
      expect(noted.has(PENDING_KEY)).toBe(true);
      expect(handoff.submitted).toEqual([]);
      expect(reloads).toBe(1);
      sent = [];
      loadAgain();
      await until(() => pageState() === 'import');
      say({ type: 'import', state: 'ready' });
      await until(() => sent.length > 0);
      expect(readImportHandoff(sent[sent.length - 1]!.data)?.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
      say({ type: 'import', state: 'opened' });
      expect(byId('outer-card').textContent).toContain(STRINGS.youAreIn('loft.glb'));
      expect(byId('outer-notice-text').textContent).toBe(STRINGS.addedService('mine.example'));
      expect(noted.has(PENDING_KEY)).toBe(false);
    });

    it('when that place could not be kept, nothing is added and the page stays as it is', async () => {
      mount({ services: [HUB] });
      await makeWorld();
      handoff.keep = async () => false;
      byId('outer-menu').click();
      await add(MINE_ADDRESS);
      expect(byId('outer-service-note').textContent).toBe(STRINGS.addWouldLose);
      expect(kept.has(KEY)).toBe(false);
      expect(noted.has(PENDING_KEY)).toBe(false);
      expect(reloads).toBe(0);
    });

    it('when the browser keeps nothing between visits, nothing is added and the page says so', async () => {
      mount({ services: [HUB], options: { storage: null } });
      byId('outer-menu').click();
      await add(MINE_ADDRESS);
      expect(byId('outer-service-note').textContent).toBe(STRINGS.notKept);
      expect(reloads).toBe(0);
    });

    it('Get a link asks every time before a place goes to a service the visitor added, naming the site', async () => {
      keep(MINE_ADDRESS);
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB] });
      await makeWorld();
      expect(shown('outer-confirm')).toBe(false);
      byId('outer-publish').click();
      await new Promise((r) => setTimeout(r, 10));
      expect(handoff.submitted).toEqual([]);
      expect(handoff.keptWorlds).toEqual([]);
      expect(shown('outer-confirm')).toBe(true);
      expect(byId('outer-confirm-line').textContent).toBe(STRINGS.confirmAdded('mine.example'));
      expect(STRINGS.confirmAdded('mine.example')).toBe('mine.example is a service you added, not one this page offers. Get a link will send this place to it now.');
      expect([byId('outer-confirm-send').textContent, byId('outer-confirm-cancel').textContent]).toEqual(['Send it', 'Cancel']);
      // Cancel: nothing is sent.
      byId('outer-confirm-cancel').click();
      expect(shown('outer-confirm')).toBe(false);
      expect(shown('outer-publish')).toBe(true);
      byId('outer-publish').click();
      expect(shown('outer-confirm')).toBe(true);
      byId('outer-confirm-send').click();
      await handedOver();
      expect(handoff.submitted[0]!.action).toBe(MINE_ADDRESS);
      // Having said yes is not kept: what is kept of the service is its address, as before.
      expect(JSON.parse(kept.get(KEY)!)).toEqual([{ address: MINE_ADDRESS }]);
      expect([...kept.values()].join(' ')).not.toMatch(/confirm/i);
      // The next place, on the next visit, is asked about again.
      page?.dispose();
      handoff = fakeHandoff();
      noted.clear();
      mount({ services: [HUB] });
      await makeWorld();
      byId('outer-publish').click();
      await new Promise((r) => setTimeout(r, 10));
      expect(handoff.submitted).toEqual([]);
      expect(shown('outer-confirm')).toBe(true);
    });

    it('and asks again in the same visit: a second place is not sent on the strength of the first', async () => {
      keep(MINE_ADDRESS);
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB] });
      await makeWorld();
      byId('outer-publish').click();
      byId('outer-confirm-send').click();
      await until(() => handoff.went.length === 1);
      // The browser brought the page back whole, as Back on the service's page does.
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await until(() => !byId<HTMLButtonElement>('outer-publish').disabled);
      byId('outer-publish').click();
      await new Promise((r) => setTimeout(r, 10));
      expect(handoff.went).toHaveLength(1);
      expect(shown('outer-confirm')).toBe(true);
    });

    it('something kept that says the visitor already agreed is not believed', async () => {
      kept.set(KEY, JSON.stringify([{ address: MINE_ADDRESS, confirmed: true, name: 'Harbor' }]));
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB] });
      await makeWorld();
      byId('outer-publish').click();
      await new Promise((r) => setTimeout(r, 10));
      expect(handoff.submitted).toEqual([]);
      expect(shown('outer-confirm')).toBe(true);
      // Nor a name it gives itself: the site, and only the site.
      byId('outer-menu').click();
      expect([...rows()[1]!.children].filter((line) => !(line as HTMLElement).hidden).map((line) => line.textContent)).toEqual(['mine.example']);
    });

    it('a service the page was built with is never asked about', async () => {
      keep(MINE_ADDRESS);
      mount({ services: [HUB] });
      await makeWorld();
      byId('outer-publish').click();
      await handedOver();
      expect(handoff.submitted[0]!.action).toBe(SERVICE);
      expect(shown('outer-confirm')).toBe(false);
    });

    it('the page promises nothing for a service the visitor added: where the place is sent, and no tick', async () => {
      keep(MINE_ADDRESS);
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB] });
      await makeWorld();
      expect(byId('outer-card-does').textContent).toBe('Get a link sends this place to mine.example.');
      expect(shown('outer-only-label')).toBe(false);
      expect(shown('outer-only-line')).toBe(false);
      byId<HTMLInputElement>('outer-only').checked = true;
      byId('outer-publish').click();
      byId('outer-confirm-send').click();
      await handedOver();
      expect(field(handoff.submitted[0]!, 'visibility')).not.toBe('restricted');
    });

    it('Remove takes an added service away at once, and the page stops letting a form go there; one the page was built with has no Remove', async () => {
      keep(MINE_ADDRESS, 'https://b.example/in');
      mount({ services: [HUB] });
      byId('outer-menu').click();
      const removes = (): HTMLButtonElement[] => [...byId('outer-services').querySelectorAll<HTMLButtonElement>('button[data-remove-origin]')];
      expect(removes().map((b) => [b.dataset.removeOrigin, b.textContent])).toEqual([
        [MINE, STRINGS.removeService],
        ['https://b.example', STRINGS.removeService],
      ]);
      removes()[0]!.click();
      expect(origins()).toEqual([SERVICE_ORIGIN, 'https://b.example']);
      expect(JSON.parse(kept.get(KEY)!)).toEqual([{ address: 'https://b.example/in' }]);
      // Narrowed again, without loading again: a policy can always be made narrower.
      expect(reloads).toBe(0);
      expect(policies()[policies().length - 1]).toBe(`form-action ${SERVICE_ORIGIN} https://b.example`);
      expect(mayHandTo(MINE, policies(), 'strict-origin')).toBe(false);
    });

    it('removing the one in use puts Get a link back on the page\'s first; removing another leaves the choice alone', async () => {
      keep(MINE_ADDRESS, 'https://b.example/in');
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB] });
      await makeWorld();
      expect(byId('outer-card-does').textContent).toBe(STRINGS.getLinkDoes('mine.example'));
      byId('outer-menu').click();
      byId('outer-services').querySelector<HTMLButtonElement>('button[data-remove-origin="https://b.example"]')!.click();
      expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
      byId('outer-services').querySelector<HTMLButtonElement>(`button[data-remove-origin="${MINE}"]`)!.click();
      expect(origins()).toEqual([SERVICE_ORIGIN]);
      expect(kept.get('webverse.outer.service')).toBe(SERVICE_ORIGIN);
      byId('outer-card-chip').click();
      expect(byId('outer-card-does').textContent).toBe(SAYS);
    });

    it('what was kept is read as a stranger\'s: a service that fails the checks is not offered, and is never used', async () => {
      kept.set(
        KEY,
        JSON.stringify([
          { address: 'http://evil.example/handoff' },
          { address: 'javascript:alert(1)' },
          { address: 'https://*.example/in' },
          { address: MINE_ADDRESS },
        ]),
      );
      kept.set('webverse.outer.service', 'http://evil.example');
      mount({ services: [HUB] });
      await makeWorld();
      byId('outer-menu').click();
      expect(origins()).toEqual([SERVICE_ORIGIN, MINE]);
      expect(policies()[1]).toBe(`form-action ${SERVICE_ORIGIN} ${MINE}`);
      byId('outer-card-chip').click();
      expect(byId('outer-card-does').textContent).toBe(SAYS);
    });

    // The page's own check, apart from the browser's: a kept service is offered only when a policy of this
    // page names its origin, which only the narrowing does. The markup alone lets a form go to any https site.
    it('a page that did not narrow its policy offers no added service and no way to add one', async () => {
      keep(MINE_ADDRESS);
      kept.set('webverse.outer.service', MINE);
      mount({ services: [HUB], narrow: false });
      expect(policies()).toEqual([builtPolicy([SERVICE_ORIGIN])]);
      expect(mayHandTo(MINE, policies(), 'strict-origin')).toBe(true);
      await makeWorld();
      byId('outer-menu').click();
      expect(origins()).toEqual([SERVICE_ORIGIN]);
      expect(shown('outer-service-form')).toBe(false);
      byId('outer-card-chip').click();
      expect(byId('outer-card-does').textContent).toBe(SAYS);
      byId('outer-publish').click();
      await handedOver();
      expect(handoff.submitted[0]!.action).toBe(SERVICE);
    });

    it('no more than a few can be added', async () => {
      keep(...Array.from({ length: 8 }, (_, i) => `https://s${i}.example/in`));
      mount({ services: [HUB] });
      byId('outer-menu').click();
      expect(rows()).toHaveLength(9);
      await add(MINE_ADDRESS);
      expect(rows()).toHaveLength(9);
      expect(byId('outer-service-note').textContent).toBe(STRINGS.addedFull);
      expect(reloads).toBe(0);
    });

    it('a page whose policy lets a form go only to its own services has no field: nothing is shown that could not work', () => {
      mount({ services: [HUB], policy: policyFor(SERVICE_ORIGIN) });
      byId('outer-menu').click();
      expect(shown('outer-services')).toBe(true);
      expect(shown('outer-service-form')).toBe(false);
    });

    it('a world posted on a service the visitor added comes back as one posted on any service does', async () => {
      keep(MINE_ADDRESS);
      kept.set('webverse.outer.service', MINE);
      leftWith('loft.glb', MINE);
      mount({ services: [HUB], hash: `#handoff=posted&state=${STATE}&world=${encodeURIComponent(`${MINE}/w/1/index.veml`)}&visibility=public` });
      expect(worldIn(theFrame())).toBe(`${MINE}/w/1/index.veml`);
      await until(() => shown('outer-card'));
      expect(byId('outer-card').textContent).toContain(STRINGS.postedOn('mine.example'));
    });
  });

  it('a world that takes a service\'s name for its title gets no name in the tab', () => {
    mount({ services: [HUB, OTHER_SERVICE], hash: formatWorldUrlHash(WORLD) });
    for (const posing of ['Harbor', 'Other Place', 'other.example']) {
      say({ type: 'title', title: posing });
      expect(document.title, posing).toBe(STRINGS.tabTitle('worlds.example'));
    }
  });
});

describe('getting a link: the visitor signs in at the service before any file is sent', () => {
  const field = (handover: Handover, name: string): string | undefined => handover.fields.find(([key]) => key === name)?.[1];
  const note = (): Record<string, unknown> => JSON.parse(noted.get(PENDING_KEY)!) as Record<string, unknown>;
  /** Everything the page holds that outlives a statement: what it keeps, what the tab notes, its address and what it shows. */
  const everywhere = (): string => [...kept.values(), ...noted.values(), window.location.href, document.documentElement.outerHTML].join('\n');
  const press = async (): Promise<URL> => {
    byId('outer-publish').click();
    await until(() => handoff.went.length === 1);
    return new URL(handoff.went[0]!);
  };

  it('Get a link sends no form: the tab goes to the service with where to come back to and its state, and no file', async () => {
    mount();
    await makeWorld();
    const asked = await press();
    expect(handoff.submitted).toEqual([]);
    expect(asked.origin + asked.pathname).toBe(SERVICE);
    expect([...asked.searchParams.keys()]).toEqual(['return_to', 'state']);
    expect(asked.searchParams.get('return_to')).toBe(window.location.origin + window.location.pathname);
    expect(asked.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // Kept and noted before the tab leaves: the world, and that the tab is waiting on the first step.
    expect(handoff.keptWorlds).toHaveLength(1);
    expect(note()).toEqual({ state: asked.searchParams.get('state'), name: 'loft', service: SERVICE_ORIGIN, step: 'asking' });
    expect(byId('outer-card-note').textContent).toBe(STRINGS.leavingFor('publish.example'));
  });

  it('back ready with its own state, it sends the form at once, with no press: the ticket and the version first', async () => {
    mount();
    await makeWorld();
    byId<HTMLInputElement>('outer-name').value = 'Beach house';
    const asked = await press();
    comeBackReady();
    // The ticket is out of the address before anything else happens.
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(TICKET);
    await until(() => handoff.submitted.length === 1);
    const form = handoff.submitted[0]!;
    expect(form.action).toBe(SERVICE);
    expect(form.fields.map(([key]) => key)).toEqual(['ticket', 'version', 'return_to', 'state', 'name', 'visibility', 'manifest']);
    expect(form.fields.slice(0, 2)).toEqual([['ticket', TICKET], ['version', '2']]);
    // The same two values the tab went out with.
    expect(field(form, 'return_to')).toBe(asked.searchParams.get('return_to'));
    expect(field(form, 'state')).toBe(asked.searchParams.get('state'));
    expect(field(form, 'name')).toBe('Beach house');
    expect(form.files.map((f) => f.path)).toEqual(BUILT.files.map((f) => f.path));
    // The world is kept again, since the tab leaves again, and the note says the form has gone.
    expect(handoff.keptWorlds).toHaveLength(2);
    expect(note().step).toBe('sent');
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.sending('Beach house', 'publish.example'));
    expect(STRINGS.sending('Beach house', 'publish.example')).toBe('Sending Beach house to publish.example.');
  });

  it('the ticket is in the form and nowhere else: not kept, not noted, not in the address, not on the page', async () => {
    mount();
    await makeWorld();
    await press();
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    expect(everywhere()).not.toContain(TICKET);
    expect(JSON.stringify(handoff.keptWorlds.map((w) => w.title))).not.toContain(TICKET);
  });

  it('the tick for a few people, made before leaving, is what the form says', async () => {
    mount();
    await makeWorld();
    byId<HTMLInputElement>('outer-only').checked = true;
    await press();
    expect(note().restricted).toBe(true);
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    expect(field(handoff.submitted[0]!, 'visibility')).toBe('restricted');
  });

  // Any site can walk a signed-in visitor through the first step and land them here with a ticket.
  it('a ready return this tab is not waiting for is ignored, and its ticket taken out of the address', async () => {
    mount({ hash: `#handoff=ready&state=${STATE}&ticket=${TICKET}` });
    await new Promise((r) => setTimeout(r, 20));
    expect(handoff.submitted).toEqual([]);
    expect(window.location.href).not.toContain(TICKET);
    expect(window.location.hash).toBe('');
    expect(frames().map(worldIn)).toEqual([LOBBY]);
    expect(everywhere()).not.toContain(TICKET);
  });

  it('nor is one with another tab\'s state, though this tab is waiting', async () => {
    mount();
    await makeWorld();
    await press();
    comeBackReady({ state: 'X'.repeat(32) });
    await new Promise((r) => setTimeout(r, 20));
    expect(handoff.submitted).toEqual([]);
    expect(window.location.href).not.toContain(TICKET);
  });

  it('nor one whose ticket is not a ticket', async () => {
    for (const ticket of ['a%20b', 'A'.repeat(201), '']) {
      handoff = fakeHandoff();
      noted.clear();
      mount();
      await makeWorld();
      await press();
      comeBackReady({ ticket });
      await new Promise((r) => setTimeout(r, 20));
      expect(handoff.submitted, ticket.slice(0, 10)).toEqual([]);
      expect(window.location.hash, ticket.slice(0, 10)).toBe('');
      page?.dispose();
    }
  });

  it('the form goes once: a second ready return, after the form has gone, sends nothing', async () => {
    mount();
    await makeWorld();
    await press();
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    comeBackReady();
    await new Promise((r) => setTimeout(r, 20));
    expect(handoff.submitted).toHaveLength(1);
    expect(window.location.href).not.toContain(TICKET);
  });

  it('when the place is no longer kept it says so plainly and sends nothing', async () => {
    mount();
    await makeWorld();
    await press();
    handoff.keptWorlds.length = 0;
    comeBackReady();
    await until(() => byId('outer-notice-text').textContent === STRINGS.handoffLost);
    expect(handoff.submitted).toEqual([]);
    expect(noted.has(PENDING_KEY)).toBe(false);
  });

  it('a signed-in visitor who goes back from the service\'s page without posting comes back to the place as they left it', async () => {
    mount();
    await makeWorld();
    const asked = await press();
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    // The form went; the service sends the visitor back without posting.
    page?.dispose();
    handoff.waiting = handoff.keptWorlds[handoff.keptWorlds.length - 1] ?? null;
    mount({ ...lastMount, search: '', hash: `#handoff=back&state=${asked.searchParams.get('state')}` });
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    say({ type: 'import', state: 'opened' });
    expect(shown('outer-card')).toBe(true);
    expect(byId('outer-notice').hidden).toBe(true);
    expect(noted.has(PENDING_KEY)).toBe(false);
  });

  it('a visitor who did not sign in comes back to the place as they left it', async () => {
    mount();
    await makeWorld();
    const asked = await press();
    page?.dispose();
    handoff.waiting = handoff.keptWorlds[0]!;
    mount({ hash: `#handoff=back&state=${asked.searchParams.get('state')}` });
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    say({ type: 'import', state: 'opened' });
    expect(shown('outer-card')).toBe(true);
    expect(handoff.submitted).toEqual([]);
    expect(noted.has(PENDING_KEY)).toBe(false);
  });

  it('after a hand-over that failed, the next press starts again from the first step', async () => {
    mount();
    await makeWorld();
    const first = await press();
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    // The service refused it: the tab is back with the place as it was.
    page?.dispose();
    handoff.waiting = handoff.keptWorlds[handoff.keptWorlds.length - 1]!;
    mount({ hash: `#handoff=refused&state=${first.searchParams.get('state')}` });
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    say({ type: 'import', state: 'opened' });
    byId('outer-publish').click();
    await until(() => handoff.went.length === 2);
    expect(handoff.submitted).toHaveLength(1);
    expect(note().step).toBe('asking');
    expect(new URL(handoff.went[1]!).searchParams.has('ticket')).toBe(false);
  });

  it('for a service the visitor added, the question comes before the tab goes anywhere', async () => {
    kept.set('webverse.outer.added', JSON.stringify([{ address: 'https://mine.example/handoff' }]));
    kept.set('webverse.outer.service', 'https://mine.example');
    mount();
    await makeWorld();
    byId('outer-publish').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(handoff.went).toEqual([]);
    expect(handoff.keptWorlds).toEqual([]);
    expect(shown('outer-confirm')).toBe(true);
    byId('outer-confirm-send').click();
    await until(() => handoff.went.length === 1);
    expect(new URL(handoff.went[0]!).origin).toBe('https://mine.example');
    // Back ready, the form follows without a second question: they were asked for this place.
    comeBackReady();
    await until(() => handoff.submitted.length === 1);
    expect(handoff.submitted[0]!.action).toBe('https://mine.example/handoff');
  });

  it('a service taken off the list while the visitor was away is sent nothing', async () => {
    kept.set('webverse.outer.added', JSON.stringify([{ address: 'https://mine.example/handoff' }]));
    kept.set('webverse.outer.service', 'https://mine.example');
    mount();
    await makeWorld();
    byId('outer-publish').click();
    byId('outer-confirm-send').click();
    await until(() => handoff.went.length === 1);
    kept.delete('webverse.outer.added');
    comeBackReady();
    await new Promise((r) => setTimeout(r, 20));
    expect(handoff.submitted).toEqual([]);
  });
});

describe('coming back from the service', () => {
  const posted = (visibility: 'public' | 'restricted', more = ''): string =>
    `#handoff=posted&state=${STATE}&world=${encodeURIComponent(PUBLISHED)}&page=${encodeURIComponent(PUBLISHED_PAGE)}&visibility=${visibility}${more}`;

  it('posted: the world opens by its address like any world, with its link on show', async () => {
    leftWith();
    mount({ hash: posted('public') });
    expect(worldIn(theFrame())).toBe(PUBLISHED);
    say({ type: 'status', state: 'entered', url: PUBLISHED });
    expect(inBar()).toBe(barAddress(PUBLISHED));
    await until(() => shown('outer-card'));
    expect(byId('outer-card').textContent).toContain(STRINGS.hasLink('loft.glb'));
    expect(byId<HTMLInputElement>('outer-link').value).toBe(PUBLISHED_PAGE);
    expect(byId('outer-card').textContent).toContain(STRINGS.postedOn('publish.example'));
    expect(shown('outer-copy')).toBe(true);
    // Where to change who can come in, or take it down: its own page on the service, by the visitor's click, in a new tab.
    const manage = byId<HTMLAnchorElement>('outer-card-manage');
    expect(shown('outer-card-manage')).toBe(true);
    expect(manage.textContent).toBe(STRINGS.manage);
    expect(manage.href).toBe(PUBLISHED_PAGE);
    expect(manage.target).toBe('_blank');
    expect(manage.rel).toContain('noopener');
    // The card can be closed and brought back from the bar.
    expect(byId('outer-card-chip').textContent).toBe(STRINGS.yourLink);
    byId('outer-card-close').click();
    byId('outer-card-chip').click();
    expect(shown('outer-card')).toBe(true);
    expect(byId<HTMLInputElement>('outer-link').value).toBe(PUBLISHED_PAGE);
    // The tab's note is gone, the kept files are dropped, and the page's address names the world and no return.
    expect(noted.has(PENDING_KEY)).toBe(false);
    expect(handoff.taken).toBe(1);
    expect(parseWorldUrlHash(window.location.hash)).toBe(PUBLISHED);
    expect(window.location.hash).not.toContain('handoff');
    expect(window.location.hash).not.toContain(STATE);
  });

  it('posted for only some people: it is not put in a frame, and its own page is offered in a new tab', async () => {
    leftWith();
    mount({ hash: posted('restricted') });
    expect(worldIn(theFrame())).toBe(LOBBY);
    await until(() => shown('outer-card'));
    // Who may come in is said with the name of the site where they say who, and a link there.
    expect(byId('outer-card').textContent).toContain(STRINGS.onlyAllowedCanCome('publish.example'));
    expect(STRINGS.onlyAllowedCanCome('publish.example')).toContain('publish.example');
    expect(byId<HTMLAnchorElement>('outer-card-manage').href).toBe(PUBLISHED_PAGE);
    const own = byId<HTMLAnchorElement>('outer-card-own-page');
    expect(shown('outer-card-own-page')).toBe(true);
    expect(own.href).toBe(PUBLISHED_PAGE);
    expect(own.target).toBe('_blank');
    expect(own.rel).toContain('noopener');
  });

  it('posted by a service that names no page for the world: the link is to this page opening it, never the bare document', async () => {
    leftWith();
    mount({ hash: posted('public').replace(/&page=[^&]*/, '') });
    expect(worldIn(theFrame())).toBe(PUBLISHED);
    await until(() => shown('outer-card'));
    const shownLink = new URL(byId<HTMLInputElement>('outer-link').value);
    expect(shownLink.href).not.toBe(PUBLISHED);
    expect(shownLink.origin + shownLink.pathname).toBe(window.location.origin + window.location.pathname);
    expect(shownLink.hash).toBe('');
    expect([...shownLink.searchParams.keys()]).toEqual(['world']);
    // Followed, it opens that world here.
    expect(linkedWorld(shownLink.search, shownLink.hash)).toBe(PUBLISHED);
    // With no page of its own named, there is nowhere to send them to change it.
    expect(shown('outer-card-manage')).toBe(false);
    expect(byId('outer-card-manage').getAttribute('href')).toBeNull();
  });

  it('Copy link says Copied on the button itself, and says so when the browser will not copy', async () => {
    const copied: string[] = [];
    let refuse = false;
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => (refuse ? Promise.reject(new Error('denied')) : void copied.push(text)) },
    });
    try {
      leftWith();
      mount({ hash: posted('public') });
      await until(() => shown('outer-card'));
      expect(byId('outer-copy').textContent).toBe(STRINGS.copyLink);
      byId('outer-copy').click();
      await until(() => byId('outer-copy').textContent === STRINGS.copied);
      expect(copied).toEqual([PUBLISHED_PAGE]);
      expect(shown('outer-card-note')).toBe(false);
      refuse = true;
      byId('outer-copy').click();
      await until(() => shown('outer-card-note'));
      expect(byId('outer-card-note').textContent).toBe(STRINGS.copyFailedCard);
      expect(byId('outer-copy').textContent).toBe(STRINGS.copyLink);
    } finally {
      Reflect.deleteProperty(window.navigator, 'clipboard');
    }
  });

  it('posted for only some people by a service that names no page: no bare document is offered in a new tab', async () => {
    leftWith();
    mount({ hash: posted('restricted').replace(/&page=[^&]*/, '') });
    await until(() => shown('outer-card'));
    expect(shown('outer-card-own-page')).toBe(false);
    expect(byId<HTMLAnchorElement>('outer-card-own-page').getAttribute('href')).toBeNull();
    const shownLink = new URL(byId<HTMLInputElement>('outer-link').value);
    expect(shownLink.href).not.toBe(PUBLISHED);
    expect(linkedWorld(shownLink.search, shownLink.hash)).toBe(PUBLISHED);
  });

  describe('only of the service the tab left for', () => {
    const back = (world: string, page?: string): string =>
      `#handoff=posted&state=${STATE}&world=${encodeURIComponent(world)}${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}&visibility=public`;
    const notBelieved = async (): Promise<void> => {
      // Not posted, as far as the page is concerned: the kept world is taken back, and nothing named is opened.
      expect(worldIn(theFrame())).toBe(LOBBY);
      await until(() => handoff.taken === 1);
      expect(shown('outer-card-link')).toBe(false);
      expect(document.body.textContent).not.toContain('evil.example');
    };

    it('a world said to be on another site is not believed', async () => {
      leftWith();
      mount({ hash: back('https://evil.example/w/1/index.veml') });
      await notBelieved();
    });

    it('nor a page said to be on another site, for a world that is on the service', async () => {
      leftWith();
      mount({ hash: back(PUBLISHED, 'https://evil.example/sign-in') });
      await notBelieved();
    });

    it('nor anything, when the tab did not note where it was going', async () => {
      leftWith('loft.glb', null);
      mount({ hash: back(PUBLISHED, PUBLISHED_PAGE) });
      await notBelieved();
    });

    it('a refusal names the site the tab left for, not the one now chosen', async () => {
      kept.set('webverse.outer.service', 'https://other.example');
      handoff.waiting = BUILT;
      leftWith('loft.glb', SERVICE_ORIGIN);
      mount({ services: [{ address: SERVICE }, { address: 'https://other.example/in' }], hash: `#handoff=refused&state=${STATE}` });
      await until(() => shown('outer-notice'));
      expect(byId('outer-notice-text').textContent).toBe(STRINGS.handoffRefused('publish.example'));
    });
  });

  describe('a world kept for a hand-over does not outlive the visit', () => {
    it('a page that starts with no hand-over of its own noted forgets whatever is kept', async () => {
      mount();
      await until(() => handoff.forgotten === 1);
    });

    it('a tab coming back does not: what is kept is its own, to take', async () => {
      handoff.waiting = BUILT;
      leftWith();
      mount({ hash: `#handoff=back&state=${STATE}` });
      await until(() => handoff.taken === 1);
      expect(handoff.forgotten).toBe(0);
    });

    it('opening another file forgets a world kept for the one before', async () => {
      mount();
      await until(() => handoff.forgotten === 1);
      await makeWorld();
      expect(handoff.forgotten).toBe(2);
    });
  });

  it('the name on the card is the one this tab noted, never one in the link', async () => {
    leftWith('loft.glb');
    mount({ hash: posted('public', '&name=bank.example&title=Sign%20in') });
    await until(() => shown('outer-card'));
    expect(byId('outer-card').textContent).not.toMatch(/bank\.example|Sign in/);
  });

  for (const [how, hash] of [
    ['the visitor chose not to post', `#handoff=back&state=${STATE}`],
    ['the service would not take it', `#handoff=refused&state=${STATE}`],
    ['the visitor pressed Back on the service\'s page', ''],
  ] as const) {
    it(`${how}: the world is back as it was, with its card`, async () => {
      leftWith();
      handoff.waiting = BUILT;
      mount({ hash });
      await until(() => pageState() === 'import');
      expect(theFrame().src.startsWith(`${importOrigin()}/${IMPORT_PAGE}?bar=1#secret=`)).toBe(true);
      say({ type: 'import', state: 'ready' });
      await until(() => sent.length > 0);
      expect(readImportHandoff(sent[0]!.data)).toEqual(BUILT);
      say({ type: 'import', state: 'opened' });
      expect(byId('outer-card').textContent).toContain(STRINGS.youAreIn('loft.glb'));
      expect(shown('outer-publish')).toBe(true);
      expect(noted.has(PENDING_KEY)).toBe(false);
      expect(window.location.hash).toBe('');
      if (hash.includes('refused')) expect(byId('outer-notice').textContent).toBe(STRINGS.handoffRefused('publish.example'));
      else expect(shown('outer-notice')).toBe(false);
    });
  }

  it('back, with the kept world gone: the page says the file has to be opened again', async () => {
    leftWith();
    mount({ hash: `#handoff=back&state=${STATE}` });
    await until(() => shown('outer-notice'));
    expect(byId('outer-notice').textContent).toBe(STRINGS.handoffLost);
    expect(worldIn(theFrame())).toBe(LOBBY);
  });

  it('a return this tab is not waiting for is a link someone made: nothing is believed of it', async () => {
    mount({ hash: posted('public') });
    await new Promise((r) => setTimeout(r, 10));
    expect(frames().map(worldIn)).toEqual([LOBBY]);
    expect(shown('outer-card')).toBe(false);
    expect(handoff.taken).toBe(0);
  });

  it('a return with another state, or naming a world the page would not open, posts nothing', async () => {
    for (const hash of [
      posted('public').replace(STATE, 'T'.repeat(32)),
      `#handoff=posted&state=${STATE}&world=${encodeURIComponent('http://publish.example/w.veml')}&visibility=public`,
      `#handoff=posted&state=${STATE}&world=${encodeURIComponent('javascript:alert(1)')}&visibility=public`,
    ]) {
      leftWith();
      handoff.waiting = null;
      mount({ hash });
      await until(() => shown('outer-notice'));
      expect(frames().map(worldIn), hash).toEqual([LOBBY]);
      expect(byId('outer-notice').textContent, hash).toBe(STRINGS.handoffLost);
      expect(document.getElementById('outer-link') === null || !shown('outer-link'), hash).toBe(true);
      page?.dispose();
    }
  });

  it('a page brought back whole by the browser, world and all, only forgets that it left', async () => {
    mount();
    await makeWorld();
    byId('outer-publish').click();
    await until(() => handoff.went.length === 1);
    const frame = theFrame();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await until(() => handoff.taken === 1);
    expect(noted.has(PENDING_KEY)).toBe(false);
    expect(theFrame()).toBe(frame);
    expect(shown('outer-card')).toBe(true);
    expect(shown('outer-card-note')).toBe(false);
  });
});

describe('opening a Blender file', () => {
  // Blender's windows open at an address of their own, never StraightFour's: they are pages with rights.
  const CONVERT = (): string => `${blenderOrigin()}/${IMPORT_PAGE}?blend=convert`;
  const TAKE = (): string => `${blenderOrigin()}/${IMPORT_PAGE}?blend=take`;
  /** A message from one of Blender's windows, as the browser would deliver it. */
  const fromWindow = (w: FakeBlendWindow | undefined, data: unknown, origin = blenderOrigin()): void => post(data, { source: w, origin });

  it('is not offered where the page names no address for Blender, even with Blender beside it', async () => {
    mount({ blender: null });
    choose(file('room.blend', 'BLENDER'));
    await until(() => shown('outer-notice'));
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendNotHere);
    expect(blend.opened).toEqual([]);
  });

  it('is not offered at StraightFour’s own address, or at the page’s', async () => {
    for (const named of [`${importOrigin()}/`, `${window.location.origin}/`]) {
      page?.dispose();
      blend = fakeBlend();
      mount({ blender: named });
      choose(file('room.blend', 'BLENDER'));
      await until(() => shown('outer-notice'));
      expect(byId('outer-notice-text').textContent, named).toBe(STRINGS.blendNotHere);
      expect(blend.opened).toEqual([]);
    }
  });
  /** A Blender file chosen, its window open and handed the file. */
  const converting = async (...files: File[]): Promise<FakeBlendWindow> => {
    choose(...(files.length > 0 ? files : [file('room.blend', 'BLENDER')]));
    await until(() => byId('outer-notice-act').textContent === STRINGS.blendTake);
    const w = blend.opened[0]!;
    fromWindow(w, importSignal('waiting'));
    await until(() => w.posted.length === 1);
    return w;
  };
  /** Open it pressed: the second window, the one that gives the world back. */
  const pressOpenIt = (): FakeBlendWindow => {
    byId('outer-notice-act').click();
    return blend.opened[blend.opened.length - 1]!;
  };

  it("opens Blender's window at once, on the host kept for files and never on its own, and says what to press when it is ready", async () => {
    mount();
    choose(file('room.blend', 'BLENDER'), file('wood.png'));
    expect(blend.opened.map((w) => w.url)).toEqual([CONVERT()]);
    expect(new URL(blend.opened[0]!.url).origin).not.toBe(window.location.origin);
    await until(() => shown('outer-notice-act'));
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendConverting('room.blend'));
    expect(STRINGS.blendConverting('room.blend')).toBe('Converting room.blend in the converter window. When it says it is ready, press Open it.');
    expect(byId('outer-notice-act').textContent).toBe('Open it');
    expect(sent).toEqual([]);
  });

  it('hands the window the file when the window says it is waiting, once, and addressed to the host kept for files', async () => {
    mount();
    choose(file('room.blend', 'BLENDER'), file('wood.png'));
    const w = blend.opened[0]!;
    expect(w.posted).toEqual([]);
    fromWindow(w, importSignal('waiting'));
    await until(() => w.posted.length === 1);
    expect(w.posted[0]!.target).toBe(blenderOrigin());
    expect(readImportModels(w.posted[0]!.data)?.map((m) => m.name)).toEqual(['room.blend', 'wood.png']);
    fromWindow(w, importSignal('waiting'));
    await new Promise((r) => setTimeout(r, 20));
    expect(w.posted).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it('hands the file to nobody else: not to another window, another site, or a frame that says it is waiting', async () => {
    mount();
    await until(() => frames().length === 1);
    choose(file('room.blend', 'BLENDER'));
    const w = blend.opened[0]!;
    fromWindow({ url: '', closed: false, posted: [] }, importSignal('waiting'));
    fromWindow(w, importSignal('waiting'), 'https://elsewhere.example');
    fromWindow(w, importSignal('waiting'), window.location.origin);
    post(importSignal('waiting'));
    await new Promise((r) => setTimeout(r, 20));
    expect(w.posted).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('Open it opens a second window, and the world it gives back is shown in the frame for files, already built', async () => {
    mount();
    await converting();
    const second = pressOpenIt();
    expect(blend.opened.map((w) => w.url)).toEqual([CONVERT(), TAKE()]);
    fromWindow(second, importHandoff(BUILT.title, BUILT.files));
    await until(() => pageState() === 'import');
    expect(theFrame().src.startsWith(`${importOrigin()}/${IMPORT_PAGE}?bar=1#secret=`)).toBe(true);
    say({ type: 'import', state: 'ready' });
    await until(() => sent.length > 0);
    expect(readImportHandoff(sent[0]!.data)).toEqual(BUILT);
    say({ type: 'import', state: 'opened' });
    expect(shown('outer-card')).toBe(true);
    expect(byId('outer-card').textContent).toContain(STRINGS.youAreIn('room.blend'));
    expect(shown('outer-notice')).toBe(false);
  });

  it('takes the world from the window it just opened and no other, at the host kept for files and no other', async () => {
    mount();
    const first = await converting();
    const second = pressOpenIt();
    const world = importHandoff(BUILT.title, BUILT.files);
    fromWindow(first, world);
    fromWindow({ url: '', closed: false, posted: [] }, world);
    fromWindow(second, world, 'https://elsewhere.example');
    fromWindow(second, world, window.location.origin);
    post(world);
    await new Promise((r) => setTimeout(r, 20));
    expect(pageState()).not.toBe('import');
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendConverting('room.blend'));
    fromWindow(second, world);
    await until(() => pageState() === 'import');
  });

  it('takes it once: what the window says after that is not heard', async () => {
    mount();
    await converting();
    const second = pressOpenIt();
    fromWindow(second, importHandoff(BUILT.title, BUILT.files));
    await until(() => pageState() === 'import');
    const frame = theFrame();
    fromWindow(second, importHandoff('Another', BUILT.files));
    fromWindow(second, importSignal('empty'));
    await new Promise((r) => setTimeout(r, 20));
    expect(theFrame()).toBe(frame);
    expect(shown('outer-notice')).toBe(false);
    say({ type: 'import', state: 'ready' });
    await until(() => sent.length > 0);
    expect(readImportHandoff(sent[0]!.data)?.title).toBe(BUILT.title);
  });

  it('reads the world as a stranger\'s: one that is not a world folder is not shown', async () => {
    mount();
    await converting();
    const second = pressOpenIt();
    fromWindow(second, { worldImport: 1, title: 'x', files: [{ path: '../index.veml', bytes: bytes('<veml/>') }] });
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendLost);
    expect(pageState()).not.toBe('import');
    expect(sent).toEqual([]);
  });

  it('Blender\'s window failed: the page says so, points at the window for why, and offers to convert again', async () => {
    mount();
    await converting(file('room.blend', 'BLENDER'), file('wood.png'));
    fromWindow(pressOpenIt(), importSignal('failed'));
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendFailed);
    expect(STRINGS.blendFailed).toBe('The converter could not convert that file. Its window says what went wrong.');
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendAgain);
    expect(STRINGS.blendAgain).toBe('Convert it again');
    expect(pageState()).not.toBe('import');
    // Again: a new window, handed the same files.
    byId('outer-notice-act').click();
    const again = blend.opened[blend.opened.length - 1]!;
    expect(again.url).toBe(CONVERT());
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendConverting('room.blend'));
    fromWindow(again, importSignal('waiting'));
    await until(() => again.posted.length === 1);
    expect(readImportModels(again.posted[0]!.data)?.map((m) => m.name)).toEqual(['room.blend', 'wood.png']);
  });

  it('Blender\'s window was closed, or has stopped: the page says so and offers to convert again', async () => {
    mount();
    await converting();
    fromWindow(pressOpenIt(), importSignal('stopped'));
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendClosed);
    expect(STRINGS.blendClosed).toBe('The converter window was closed, or stopped, before it finished.');
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendAgain);
    byId('outer-notice-act').click();
    expect(blend.opened[blend.opened.length - 1]!.url).toBe(CONVERT());
  });

  it('nothing is kept there at all: the page says the converted file could not be found, and offers to convert again', async () => {
    mount();
    await converting();
    fromWindow(pressOpenIt(), importSignal('empty'));
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendLost);
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendAgain);
  });

  it('while it is still converting it says so, and Open it is still there to press', async () => {
    mount();
    await converting();
    const second = pressOpenIt();
    fromWindow(second, importSignal('converting'));
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendNotReady);
    expect(STRINGS.blendNotReady).toBe('It is not ready yet.');
    expect(byId('outer-notice-act').textContent).toBe('Open it');
    expect(pageState()).not.toBe('import');
    const third = pressOpenIt();
    expect(third).not.toBe(second);
    expect(third.url).toBe(TAKE());
    // The window that said empty is done with: only the newest is heard.
    fromWindow(second, importHandoff(BUILT.title, BUILT.files));
    await new Promise((r) => setTimeout(r, 20));
    expect(pageState()).not.toBe('import');
    fromWindow(third, importHandoff(BUILT.title, BUILT.files));
    await until(() => pageState() === 'import');
  });

  it('with no press the browser has just seen, the page asks for no window by itself: a window it would refuse is one it then says it blocked', async () => {
    let seen: boolean | undefined = false;
    mount({ options: { activation: () => seen } });
    choose(file('room.blend'));
    await until(() => shown('outer-notice-act'));
    // Not tried and refused: not tried. The visitor is told what to press, and that press is one the browser counts.
    expect(blend.asked).toBe(0);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendBlocked('room.blend'));
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendOpen);
    seen = true;
    byId('outer-notice-act').click();
    expect(blend.asked).toBe(1);
    expect(blend.opened.map((w) => w.url)).toEqual([CONVERT()]);
  });

  it('where the browser cannot say whether it saw a press, the window is tried as before', async () => {
    mount({ options: { activation: () => undefined } });
    choose(file('room.blend'));
    await until(() => blend.opened.length === 1);
    expect(blend.asked).toBe(1);
  });

  it('when the window does not open by itself the page says what to press, and blames nobody', async () => {
    blend.blockWindows = true;
    mount();
    choose(file('room.blend'));
    await until(() => shown('outer-notice-act'));
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendBlocked('room.blend'));
    expect(STRINGS.blendBlocked('room.blend')).not.toMatch(/browser|stopped|blocked/i);
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendOpen);
    expect(STRINGS.blendOpen).toBe('Open the converter');
    blend.blockWindows = false;
    byId('outer-notice-act').click();
    expect(blend.opened.map((w) => w.url)).toEqual([CONVERT()]);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendConverting('room.blend'));
    expect(byId('outer-notice-act').textContent).toBe(STRINGS.blendTake);
    fromWindow(blend.opened[0], importSignal('waiting'));
    await until(() => blend.opened[0]!.posted.length === 1);
    expect(readImportModels(blend.opened[0]!.posted[0]!.data)?.map((m) => m.name)).toEqual(['room.blend']);
  });

  it('a WebVerse with no Blender beside it says which files it does open, and never to export from Blender', async () => {
    blend.runtime = false;
    mount();
    choose(file('room.blend'));
    await until(() => shown('outer-notice'));
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.blendNotHere);
    expect(STRINGS.blendNotHere).not.toMatch(/save it from blender|export/i);
    for (const kind of ['.skp', '.glb', '.fbx', '.obj', '.dae']) expect(STRINGS.blendNotHere).toContain(kind);
    expect(blend.opened.every((w) => w.closed)).toBe(true);
    fromWindow(blend.opened[0], importSignal('waiting'));
    await new Promise((r) => setTimeout(r, 20));
    expect(blend.opened.every((w) => w.posted.length === 0)).toBe(true);
  });

  it('a file chosen after it replaces it: the first window is handed nothing more, and Open it is for the newer file', async () => {
    mount();
    choose(file('room.blend', 'BLENDER'));
    choose(file('barn.blend', 'BLENDER'));
    await until(() => byId('outer-notice-text').textContent === STRINGS.blendConverting('barn.blend'));
    const [first, second] = blend.opened;
    fromWindow(first, importSignal('waiting'));
    fromWindow(second, importSignal('waiting'));
    await until(() => second!.posted.length === 1);
    expect(first!.posted).toEqual([]);
    expect(readImportModels(second!.posted[0]!.data)?.map((m) => m.name)).toEqual(['barn.blend']);
  });
});

describe('the page registers no worker and opens no window on its own origin', () => {
  const root = join(__dirname, '../..');
  const sources = readdirSync(join(root, 'src/outer'))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ name, text: readFileSync(join(root, 'src/outer', name), 'utf8') }));
  /** A source with its comments taken out: what the page does, not what it says about itself. */
  const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('no code of the page asks for a service worker, or brings in the code that registers one', () => {
    for (const { name, text } of sources) {
      expect(code(text), name).not.toMatch(/serviceWorker|ensureImportServer|importServer|import-sw/);
    }
  });

  it('it opens a window in one place only, and that place refuses its own origin', () => {
    const opens = sources.flatMap(({ name, text }) => [...code(text).matchAll(/(?<!caches)\.open\(/g)].map(() => name));
    // The second is the sign-in window of a world whose store names its own pass issuer (ownerSignIn.ts): at the
    // page's issuer, and held to the same rule.
    expect(opens).toEqual(['outerPage.ts', 'ownerSignIn.ts']);
    const page = sources.find((s) => s.name === 'outerPage.ts')!.text;
    const at = page.search(/win\.open\(/);
    expect(page.slice(at - 400, at)).toMatch(/mayOpenWindow\(url, win\.location\.origin\)/);
    const signIn = code(sources.find((s) => s.name === 'ownerSignIn.ts')!.text);
    // Its address is made, and held to the rule, before the visitor is asked; the click opens that address and no other.
    const gate = signIn.search(/!mayOpenWindow\(address, win\.location\.origin\)\) return;/);
    const there = signIn.search(/win\.open\(address, /);
    expect(gate).toBeGreaterThan(0);
    expect(there).toBeGreaterThan(gate);
    expect(signIn.slice(gate, there)).not.toMatch(/address = /);
  });

  it('a window may be on any other web origin, and never on the page\'s own, whatever the address looks like', () => {
    const own = 'https://outer.example';
    expect(mayOpenWindow('https://import.frames.example/import.html?blend=convert', own)).toBe(true);
    for (const url of [
      'https://outer.example/index.html?isolate=1',
      'https://outer.example:443/import.html',
      'HTTPS://OUTER.EXAMPLE/app.html',
      'https://user@outer.example/',
      '/import.html',
      'import.html?blend=take',
      'about:blank',
      'javascript:alert(1)',
      'blob:https://outer.example/1-2',
      'data:text/html,x',
      '',
    ]) {
      expect(mayOpenWindow(url, own), url).toBe(false);
    }
  });

  it('with the browser\'s own window.open, a Blender file opens one window, on the host kept for files', async () => {
    const calls: unknown[][] = [];
    const realOpen = window.open;
    const realFetch = window.fetch;
    window.open = ((...args: unknown[]) => {
      calls.push(args);
      return { postMessage: () => undefined, close: () => undefined };
    }) as unknown as typeof window.open;
    window.fetch = (async () => ({ ok: true })) as unknown as typeof window.fetch;
    try {
      mount({ options: { blend: undefined } });
      choose(file('room.blend', 'BLENDER'));
      await until(() => byId('outer-notice-act').textContent === STRINGS.blendTake);
      expect(calls).toHaveLength(1);
      expect(calls[0]![0]).toBe(`${blenderOrigin()}/${IMPORT_PAGE}?blend=convert`);
    } finally {
      window.open = realOpen;
      window.fetch = realFetch;
    }
  });
});

describe('the page\'s words', () => {
  const said = (): string => JSON.stringify(STRINGS, (_, v: unknown) => (typeof v === 'function' ? (v as (...a: string[]) => string)('x', 'y') : v));

  it('say nothing of how the page is built: no header, no frame, no hand-over', () => {
    expect(said()).not.toMatch(/CORS|Access-Control|frames domain|world frame|handed over|hand-over|sign-in|sandbox|origin/i);
    expect(said()).not.toMatch(/this page opens|carries no|has reason to/i);
  });

  it('call where a visitor goes a place; "Worlds" is the name of one button and nothing else says world', () => {
    const rest = JSON.parse(said()) as Record<string, string>;
    expect(rest.worlds).toBe('Worlds');
    delete rest.worlds;
    expect(Object.entries(rest).filter(([, text]) => /\bworlds?\b/i.test(text))).toEqual([]);
  });

  it('are all in the one file: the code that decides what opens gives reasons as words for code, not sentences', () => {
    const core = readFileSync(join(__dirname, '../../src/outer/outerCore.ts'), 'utf8');
    const reasons = [...core.matchAll(/refused: (['"])(.*?)\1/g)].map((m) => m[2]!);
    expect(reasons.length).toBeGreaterThanOrEqual(5);
    for (const reason of reasons) expect(reason, reason).toMatch(/^[a-z-]+$/);
  });

  it('an address the page will not open gets one plain sentence, whatever was wrong with it', () => {
    mount();
    for (const bad of ['javascript:alert(1)', 'http://worlds.example/a.veml', 'https://user:pw@worlds.example/a.veml', 'https://frames.example/a.veml']) {
      type(bad);
      expect(byId('outer-notice-text').textContent, bad).toBe(STRINGS.cannotOpen);
    }
    expect(STRINGS.cannotOpen).toBe("That link can't be opened here.");
  });

  it('a file that is no model is answered with what to choose', async () => {
    mount();
    choose(file('notes.txt'));
    await until(() => shown('outer-notice'));
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.notAModel);
    expect(STRINGS.notAModel).toBe('Choose a .blend, .skp, .glb, .fbx, .obj or .dae file.');
  });

  it('a page not set up to open anything says so without saying what it lacks', () => {
    expect(STRINGS.noFramesDomain).toBe('This page is not set up to open places yet.');
  });

  it('what did not go through says what to do next', () => {
    expect(STRINGS.handoffFailed).toMatch(/try again/i);
    expect(STRINGS.handoffRefused('publish.example')).toMatch(/try again/i);
    expect(STRINGS.importFailed).toMatch(/Try another file\.$/);
    expect(STRINGS.importFailed).not.toMatch(/panel/i);
    expect(STRINGS.notShownHere).toMatch(/^It is converted/);
  });
});

describe('what a visitor is told is always a sentence of the page', () => {
  it('no string of the page carries a browser policy or an error object', () => {
    const text = JSON.stringify(STRINGS, (_, v: unknown) => (typeof v === 'function' ? (v as (...a: string[]) => string)('x', 'y') : v));
    expect(text).not.toMatch(/script-src|unsafe-eval|Content Security|\[object|undefined|Error:/);
  });

  it('nothing the page catches is shown as it was thrown', () => {
    const source = readFileSync(join(__dirname, '../../src/outer/outerPage.ts'), 'utf8');
    expect(source).not.toMatch(/err\.message|String\(err\)|error\.message/);
  });
});

describe('the page holds no sign-in, and a frame is sent nothing but a file', () => {
  it('through a whole visit with no press of Settings, a world frame is sent nothing and its address holds only the world and the bar\'s word', async () => {
    mount();
    const addresses: string[] = [theFrame().src];
    type(WORLD);
    addresses.push(theFrame().src);
    say({ type: 'ready' });
    say({ type: 'status', state: 'entered', url: WORLD });
    say({ type: 'title', title: 'Harbor Town' });
    say({ type: 'walking', on: true });
    say({ type: 'open', url: OTHER, gesture: true });
    addresses.push(theFrame().src);
    byId('outer-reload').click();
    addresses.push(theFrame().src);
    byId('outer-home').click();
    addresses.push(theFrame().src);
    expect(sent).toEqual([]);
    for (const address of addresses) {
      // The fixed word that says this page wraps the frame, and nothing of the world's or the visitor's.
      expect(new URL(address).search).toBe('?bar=1');
      expect(parseWorldUrlHash(new URL(address).hash)).not.toBeNull();
    }
  });

  it("the one thing a frame for a file is sent unasked is the visitor's own files", async () => {
    mount();
    choose(file('loft.glb', 'glTF'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.target).toBe('port');
    expect(Object.keys(sent[0]!.data as Record<string, unknown>).sort()).toEqual(['models', 'worldImport']);
  });

  const outerSources = (): Array<{ name: string; text: string }> => {
    const dir = join(__dirname, '../../src/outer');
    return readdirSync(dir)
      .filter((name) => name.endsWith('.ts'))
      .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') }));
  };

  it("the page's own code sends a frame two things only, the visitor's file and the request to show its settings, and Blender's window the visitor's file in one other place", () => {
    const all = outerSources().filter((s) => /postMessage\s*\(/.test(s.text));
    expect(all.map((s) => s.name)).toEqual(['oldValuesHost.ts', 'outerPage.ts']);
    // The migration posts only to the page it embedded, addressed to the StraightFour origin, never to any.
    const migration = all.find((s) => s.name === 'oldValuesHost.ts')!.text;
    expect(migration.match(/postMessage\s*\(/g)).toHaveLength(2);
    expect(migration.match(/frame\.contentWindow\?\.postMessage\(\{[^}]*\}, frameOrigin\)/g)).toHaveLength(2);
    expect(migration).not.toMatch(/postMessage\([^)]*'\*'\)/);
    const posting = all.filter((s) => s.name === 'outerPage.ts');
    expect(posting[0]!.text.match(/postMessage\s*\(/g)).toHaveLength(2);
    // The visitor's files go on the port the frame's StraightFour was started on, never by window message.
    expect(posting[0]!.text).toMatch(/current\.bound\.post\(current\.handoff\)/);
    // The one thing a frame's window is ever sent by this page: the fixed request, with no field of its own, to its
    // window (a frame with no rights has no origin to name). The start message and its port go from
    // host/hostPort.ts, bound by the frame's secret.
    expect(posting[0]!.text).toMatch(/postMessage\(\{ type: 'webverse-show-menu' \}, '\*'\)/);
    // The window this page opened is posted to through one function, which is called in one place: with the
    // visitor's own files, addressed to the origin of the host kept for files.
    expect(posting[0]!.text).toMatch(/post: \(message, to\) => opened\.postMessage\(message, to\)/);
    expect(posting[0]!.text.match(/\bto\.post\(/g)).toHaveLength(1);
    expect(posting[0]!.text).toMatch(/to\.post\(importModels\(files\), mine\.origin\)/);
  });

  // One file signs a visitor in, for a world whose store names its own pass issuer, and it is fetched only when a
  // frame asks (outerOwnerSignIn.test.ts holds it to that). Everything else of the page is held to this.
  it('there is no sign-in in what the page starts with: no pass, no publisher, no window to sign in through', () => {
    const sources = outerSources().filter((s) => s.name !== 'ownerSignIn.ts');
    expect(sources.map((s) => s.name)).not.toEqual(expect.arrayContaining(['visitorPass.ts']));
    expect(sources.map((s) => s.name)).not.toEqual(expect.arrayContaining(['passChunk.ts']));
    for (const s of sources) {
      expect(s.text, s.name).not.toMatch(/publishFromTab|publishFiles|planet\/signIn|upstreamToken|access_token|code_verifier|authorization|Bearer|signin-done|\.cookie|indexedDB/i);
      expect(s.text, s.name).not.toMatch(/\.open\(\s*[^'")]*sign/i);
      // The browser's two stores are touched by one module, under keys it lists, and nowhere else.
      if (s.name !== 'outerStore.ts') expect(s.text, s.name).not.toMatch(/localStorage|sessionStorage/);
    }
  });

  it('what the page keeps, between visits and for the tab, is on two short lists, through a whole visit and a hand-over', async () => {
    mount();
    type(WORLD);
    say({ type: 'title', title: 'Harbor Town' });
    say({ type: 'status', state: 'entered', url: WORLD });
    byId('outer-theme-dark').click();
    await makeWorld();
    byId('outer-publish').click();
    await handedOver();
    expect(kept.size).toBeGreaterThan(0);
    for (const [key, value] of kept) {
      expect(STORED_KEYS as readonly string[], key).toContain(key);
      expect(value, key).not.toMatch(/Loft|loft\.glb|publish\.example/);
    }
    expect([...noted.keys()]).toEqual([PENDING_KEY]);
    // The third note is the visitor's own places from a sign-in (One WebVerse), written only after one.
    // The fourth is the edit-pass flow (net/editPass.ts), written only when the visitor asks to edit.
    expect(NOTED_KEYS as readonly string[]).toEqual([PENDING_KEY, ADDED_NOTE_KEY, YOUR_PLACES_KEY, EDIT_FLOW_KEY, WORLD_PASS_KEY, HANDED_OFF_KEY]);
    expect(Object.keys(JSON.parse(noted.get(PENDING_KEY)!) as object).sort()).toEqual(['name', 'service', 'state', 'step']);
    expect([...kept.values(), ...noted.values()].join(' ')).not.toContain(TICKET);
  });
});

describe('coming back', () => {
  const visit = (): void => {
    mount();
    byId('outer-start').click();
    type(WORLD);
    say({ type: 'title', title: 'Harbor Town' });
    say({ type: 'status', state: 'entered', url: WORLD });
    page?.dispose();
    page = undefined;
  };

  // A button that keeps its words on one line is as wide as its words. The page's own words are short; a place's
  // name, a site, a file's name and a link are not. So nothing of theirs is ever on such a button, but for the one
  // that is laid out to wrap.
  it('a long place name and a long site are never on a one-line button, wherever the page says them', async () => {
    const LONG_TITLE = 'The Grand Harbour Town Of Many Long And Winding Streets Indeed'.slice(0, 60);
    const LONG_HOST = `${'a'.repeat(25)}.worlds.example`;
    const LONG_WORLD = `https://${LONG_HOST}/a/world.veml`;
    expect(LONG_TITLE).toHaveLength(60);
    expect(LONG_HOST).toHaveLength(40);
    const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');
    const oneLine = (node: Element): boolean =>
      ['outer-primary', 'outer-quiet', 'outer-chip'].some((kind) => node.classList.contains(kind)) &&
      !new RegExp(`#${node.id}\\s*\\{[^}]*white-space:\\s*normal`).test(css);
    const offenders = (): string[] =>
      [...document.querySelectorAll('#outer button')]
        .filter((node) => oneLine(node) && [LONG_TITLE, LONG_HOST, 'a-very-long-file-name'].some((text) => (node.textContent ?? '').includes(text)))
        .map((node) => node.id);

    // A visit, then the card that offers the way back.
    mount();
    type(LONG_WORLD);
    say({ type: 'title', title: LONG_TITLE });
    say({ type: 'status', state: 'entered', url: LONG_WORLD });
    expect(document.title).toBe(STRINGS.tabTitle(LONG_TITLE));
    expect(offenders()).toEqual([]);
    // A place that is refused, and one that asks to take the visitor elsewhere.
    say({ type: 'status', state: 'failed', url: LONG_WORLD, reason: 'refused' });
    expect(byId('outer-notice').textContent).toContain(LONG_HOST);
    expect(offenders()).toEqual([]);
    page?.dispose();
    mount();
    expect(shown('outer-return')).toBe(true);
    expect(byId('outer-return-go').textContent).toBe(STRINGS.backTo(LONG_TITLE, LONG_HOST));
    expect(offenders()).toEqual([]);
    // Their own file, under a long name, and the card for it.
    await makeWorld(`a-very-long-file-name-${'x'.repeat(40)}.glb`);
    expect(byId('outer-card-heading').textContent).toContain('a-very-long-file-name');
    byId('outer-own-toggle').click();
    expect(offenders()).toEqual([]);
  });

  it('someone who was somewhere last time lands in the lobby with a way back', () => {
    visit();
    mount();
    expect(worldIn(theFrame())).toBe(LOBBY);
    expect(shown('outer-return')).toBe(true);
    expect(shown('outer-welcome')).toBe(false);
    expect(byId('outer-return').textContent).toContain(STRINGS.lastTime('Harbor Town', 'worlds.example'));
    expect(byId('outer-return-go').textContent).toBe(STRINGS.backTo('Harbor Town', 'worlds.example'));
    expect(STRINGS.backTo('Harbor Town', 'worlds.example')).toBe('Back to Harbor Town on worlds.example');
    expect(STRINGS.backTo('', 'worlds.example')).toBe('Back to worlds.example');
    byId('outer-return-go').click();
    expect(worldIn(theFrame())).toBe(WORLD);
    expect(shown('outer-return')).toBe(false);
  });

  // A browser that once opened a world by its address, which the page now names as its lobby: the place kept
  // from that visit is the lobby itself, and the visitor is already standing in it.
  it('someone whose last place is the lobby itself is offered no way back to where they already are', () => {
    for (const last of [LOBBY, `${LOBBY}#by-the-door`]) {
      kept.set('webverse.outer.last', JSON.stringify({ url: last, title: 'WebVerse lobby' }));
      kept.set('webverse.outer.welcomed', '1');
      mount();
      expect(worldIn(theFrame()), last).toBe(LOBBY);
      expect(shown('outer-return'), last).toBe(false);
      page?.dispose();
    }
  });

  it('and is welcomed as a first visitor is, when they have not been', () => {
    kept.set('webverse.outer.last', JSON.stringify({ url: LOBBY, title: 'WebVerse lobby' }));
    mount();
    expect(shown('outer-return')).toBe(false);
    expect(shown('outer-welcome')).toBe(true);
  });

  it('the kept place that is the lobby is dropped, so it is not offered on a later visit either', () => {
    kept.set('webverse.outer.last', JSON.stringify({ url: LOBBY, title: 'WebVerse lobby' }));
    kept.set('webverse.outer.welcomed', '1');
    mount();
    expect(kept.has('webverse.outer.last')).toBe(false);
  });

  it('another document on the lobby\'s site, or beside it in its folder, is still a place to be taken back to', () => {
    const beside = LOBBY.replace(/[^/]+$/, 'another.veml');
    kept.set('webverse.outer.last', JSON.stringify({ url: beside, title: 'Next door' }));
    kept.set('webverse.outer.welcomed', '1');
    mount();
    expect(shown('outer-return')).toBe(true);
  });

  it('entering the lobby at a place inside it is still the lobby: nothing is kept as the last place', () => {
    mount();
    say({ type: 'status', state: 'entered', url: `${LOBBY}#by-the-door` });
    say({ type: 'title', title: 'WebVerse lobby' });
    expect(kept.has('webverse.outer.last')).toBe(false);
  });

  it('they may stay, and are not asked again', () => {
    visit();
    mount();
    byId('outer-return-stay').click();
    expect(shown('outer-return')).toBe(false);
    expect(worldIn(theFrame())).toBe(LOBBY);
    page?.dispose();
    mount();
    expect(shown('outer-return')).toBe(false);
  });

  it('the site in it is worked out from the kept address, and a kept name that reads as an address is not shown', () => {
    kept.set('webverse.outer.last', JSON.stringify({ url: WORLD, title: 'bank.example' }));
    kept.set('webverse.outer.welcomed', '1');
    mount();
    expect(byId('outer-return').textContent).toContain('worlds.example');
    expect(byId('outer-return').textContent).not.toContain('bank.example');
  });

  it('a kept address the page would not open is no way back at all', () => {
    kept.set('webverse.outer.last', JSON.stringify({ url: 'javascript:alert(1)', title: 'x' }));
    kept.set('webverse.outer.welcomed', '1');
    mount();
    expect(shown('outer-return')).toBe(false);
    expect(kept.has('webverse.outer.last')).toBe(false);
  });

  it('a link that names a world is followed, with no card over it', () => {
    visit();
    mount({ hash: formatWorldUrlHash(OTHER) });
    expect(worldIn(theFrame())).toBe(OTHER);
    expect(shown('outer-return')).toBe(false);
  });

  it('leaving for the lobby by choice leaves nothing to go back to; a file of their own is never kept', async () => {
    mount();
    type(WORLD);
    say({ type: 'status', state: 'entered', url: WORLD });
    expect(kept.has('webverse.outer.last')).toBe(true);
    byId('outer-home').click();
    expect(kept.has('webverse.outer.last')).toBe(false);
    choose(file('loft.glb'));
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    post(importHandoff(BUILT.title, BUILT.files));
    say({ type: 'import', state: 'opened' });
    expect(kept.has('webverse.outer.last')).toBe(false);
  });

  it('the lobby is never the last place', () => {
    mount();
    say({ type: 'status', state: 'entered', url: LOBBY });
    expect(kept.has('webverse.outer.last')).toBe(false);
  });

  it('the first-visit card, once started from, is not shown on the next visit', () => {
    mount();
    expect(shown('outer-welcome')).toBe(true);
    byId('outer-start').click();
    page?.dispose();
    mount();
    expect(shown('outer-welcome')).toBe(false);
  });

  it('the look the visitor chose is the look next time', () => {
    mount();
    byId('outer-theme-dark').click();
    page?.dispose();
    mount();
    expect(byId('outer').getAttribute('data-theme')).toBe('dark');
    expect(byId('outer-theme-dark').getAttribute('aria-pressed')).toBe('true');
    byId('outer-theme-auto').click();
    page?.dispose();
    mount();
    expect(byId('outer').hasAttribute('data-theme')).toBe(false);
  });
});

describe('the page names no host of its own', () => {
  const HOSTS = /https?:\/\/([a-z0-9.-]+)/gi;
  const allowed = (host: string): boolean =>
    host === 'localhost' || host === '127.0.0.1' || host.endsWith('.example') || host.endsWith('.localhost') || host === 'www.w3.org' || host === 'www.fivesqd.com';

  it('in its code, its strings, its styles or its markup', () => {
    const root = join(__dirname, '../..');
    const files = [
      ...readdirSync(join(root, 'src/outer'))
        .filter((name) => /\.(ts|css)$/.test(name))
        .map((name) => join(root, 'src/outer', name)),
      join(root, 'src/import/importFrame.ts'),
      join(root, 'src/import/importHandoff.ts'),
      join(root, 'src/import/blendHandback.ts'),
      join(root, 'app.html'),
      join(root, 'public/worlds/lobby/index.veml'),
    ];
    for (const path of files) {
      const text = readFileSync(path, 'utf8');
      const strangers = [...text.matchAll(HOSTS)].map((m) => m[1]!.toLowerCase()).filter((host) => !allowed(host));
      expect(strangers, path).toEqual([]);
    }
  });

  it('and loads nothing from anyone else: its policy allows its own files only, and no code made from text', () => {
    const html = readFileSync(join(__dirname, '../../app.html'), 'utf8');
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    const directive = (name: string): string =>
      policy
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `)) ?? '';
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(directive('style-src')).toBe("style-src 'self'");
    expect(directive('font-src')).toBe("font-src 'self'");
    expect(directive('default-src')).toBe("default-src 'none'");
    expect(policy).not.toMatch(/unsafe-eval|unsafe-inline|wasm-unsafe-eval/);
    // With no sign-in and no publisher, the page asks for nothing but its own files and, as StraightFour's host,
    // a world's start document: from any https site, or this machine in the clear.
    expect(directive('connect-src')).toBe("connect-src 'self' https: http://localhost:* http://127.0.0.1:*");
    // As the repository has it, the page names no service: no form leaves it, and it says nothing of where a visitor came from.
    expect(directive('form-action')).toBe("form-action 'none'");
    expect(html).toContain('<meta name="referrer" content="no-referrer" />');
    expect(html).not.toContain('<meta name="webverse-handoff"');
  });
});

describe('making a dropped model a place, on the card for the visitor’s file', () => {
  const REBUILT: ImportHandoff = {
    title: 'My Loft',
    files: [
      { path: 'index.veml', bytes: bytes('<veml><metadata><title>My Loft</title></metadata><environment/></veml>') },
      { path: 'assets/model.glb', bytes: bytes('glTF') },
      { path: 'assets/sun.ab12.glb', bytes: bytes('sun') },
    ],
  };
  /** The section, once its chunk has come in. */
  const section = async (): Promise<HTMLDetailsElement> => {
    await until(() => document.getElementById('outer-make') !== null);
    return byId<HTMLDetailsElement>('outer-make');
  };
  /** What the page has sent the file's frame on its port since `from`. */
  const onPort = (from = 0): unknown[] => sent.slice(from).filter((s) => s.target === 'port').map((s) => s.data);
  const rebuilds = (from = 0) => onPort(from).map((d) => readPlaceRequest(d)).filter((r) => r !== null);
  /** The frame, from its side of the port: the rebuilt world, or the visitor's place. */
  const fromFrame = (data: unknown): void => startedPorts.get(theFrame())!.postMessage(data);
  const press = (label: string): HTMLButtonElement => {
    const found = [...byId('outer-make').querySelectorAll('button')].find((b) => b.textContent === label);
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const note = (): string => byId('outer-make-note').textContent ?? '';

  it('sits on the card above Get a link and the folder, open with a mouse and folded on a phone', async () => {
    mount();
    await makeWorld();
    const place = await section();
    expect(place.open).toBe(true);
    expect(place.compareDocumentPosition(byId('outer-publish')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(place.compareDocumentPosition(byId('outer-save')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(place.querySelector('summary')?.textContent).toBe(PLACE_STRINGS.heading);
    page?.dispose();
    mount({ options: { touch: true } });
    await makeWorld();
    expect((await section()).open).toBe(false);
  });

  it('Daylight sends the same files back to be made again, with the sun and its sky and the name in the field', async () => {
    mount();
    await makeWorld();
    await section();
    const from = sent.length;
    byId<HTMLInputElement>('outer-name').value = 'My Loft';
    press(PLACE_STRINGS.daylight).click();
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]).toEqual({ options: { lighting: 'outdoor', proceduralSky: true }, title: 'My Loft' });
    expect(readImportModels(onPort(from)[0])?.map((m) => m.name)).toEqual(['loft.glb']);
    expect(press(PLACE_STRINGS.daylight).getAttribute('aria-pressed')).toBe('true');
    expect(press(PLACE_STRINGS.asMade).getAttribute('aria-pressed')).toBe('false');
  });

  it('the rebuilt world is the one saved and the one Get a link hands over, and the card is not reset by it', async () => {
    mount();
    await makeWorld();
    await section();
    byId<HTMLInputElement>('outer-name').value = 'My Loft';
    byId<HTMLInputElement>('outer-make-ground').click();
    await until(() => rebuilds().length === 1);
    fromFrame(importHandoff(REBUILT.title, REBUILT.files));
    say({ type: 'import', state: 'opened' });
    await until(() => note() === PLACE_STRINGS.made);
    // The card stays as the visitor left it: the name they typed, the tick they set.
    expect(byId<HTMLInputElement>('outer-name').value).toBe('My Loft');
    expect(byId<HTMLInputElement>('outer-make-ground').checked).toBe(true);
    // Saved: the rebuilt files.
    const written: string[] = [];
    const dir = {
      getDirectoryHandle: async () => dir,
      getFileHandle: async (name: string) => ({ createWritable: async () => ({ write: async () => void written.push(name), close: async () => undefined }) }),
    };
    (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker = async () => dir;
    try {
      byId('outer-save').click();
      await until(() => written.length === REBUILT.files.length);
      expect(written).toContain('sun.ab12.glb');
    } finally {
      delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    }
    // Handed over: the rebuilt files.
    byId('outer-publish').click();
    await until(() => handoff.keptWorlds.length === 1);
    expect(handoff.keptWorlds[0]!.files.map((f) => f.path)).toEqual(REBUILT.files.map((f) => f.path));
  });

  it('Start here asks the frame where the visitor is and starts the world there; Reset takes it out again', async () => {
    mount();
    await makeWorld();
    await section();
    let from = sent.length;
    press(PLACE_STRINGS.startHere).click();
    await until(() => onPort(from).some((d) => isPoseAsk(d)));
    fromFrame(poseAnswer({ x: 1, y: 0, z: -2, yawDeg: 90 }));
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.options).toEqual({ entry: { position: { x: 1, y: 0, z: -2 }, yawDeg: 90 } });
    // Only the start changed: the world is made again to be saved, with the view kept as it is.
    expect(rebuilds(from)[0]!.keepView).toBe(true);
    fromFrame(importHandoff(REBUILT.title, REBUILT.files));
    say({ type: 'import', state: 'opened' });
    await until(() => note() === PLACE_STRINGS.made);
    from = sent.length;
    press(PLACE_STRINGS.reset).click();
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.options).toEqual({});
    expect(rebuilds(from)[0]!.keepView).toBe(true);
  });

  it('Start here with the visitor in no world yet says so, and rebuilds nothing', async () => {
    mount();
    await makeWorld();
    await section();
    const from = sent.length;
    press(PLACE_STRINGS.startHere).click();
    await until(() => onPort(from).some((d) => isPoseAsk(d)));
    fromFrame(poseAnswer(null));
    await until(() => note() === PLACE_STRINGS.notInside);
    expect(rebuilds(from)).toEqual([]);
  });

  it('a door is added with its label, listed with Remove, and removed', async () => {
    mount();
    await makeWorld();
    await section();
    let from = sent.length;
    byId<HTMLInputElement>('outer-make-door-url').value = LOBBY;
    byId<HTMLInputElement>('outer-make-door-label').value = 'Home base';
    byId('outer-make-door-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.options).toEqual({ links: [{ url: LOBBY, label: 'Home base' }] });
    expect(byId('outer-make-doors').textContent).toContain('Home base');
    from = sent.length;
    byId('outer-make-doors').querySelector('button')!.click();
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.options).toEqual({});
    expect(byId('outer-make-doors').querySelectorAll('li')).toHaveLength(0);
  });

  it('a door that is not a web address is refused in words, and nothing is rebuilt', async () => {
    mount();
    await makeWorld();
    await section();
    const from = sent.length;
    byId<HTMLInputElement>('outer-make-door-url').value = 'javascript:alert(1)';
    byId('outer-make-door-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await until(() => note() === PLACE_STRINGS.doorAddress);
    expect(rebuilds(from)).toEqual([]);
  });

  it('My own sky: an .hdr gets the one sentence and changes nothing; a PNG is sent as the sky', async () => {
    mount();
    await makeWorld();
    await section();
    const from = sent.length;
    const pick = (f: File): void => {
      const input = byId<HTMLInputElement>('outer-make-sky-file');
      Object.defineProperty(input, 'files', { configurable: true, value: [f] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick(file('studio.hdr'));
    await until(() => note() === PLACE_STRINGS.skyKind);
    expect(rebuilds(from)).toEqual([]);
    expect(press(PLACE_STRINGS.asMade).getAttribute('aria-pressed')).toBe('true');
    pick(file('dusk.png', 'PNG'));
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.options.sky?.name).toBe('dusk.png');
    expect(new TextDecoder().decode(rebuilds(from)[0]!.options.sky?.bytes)).toBe('PNG');
  });

  it('a Blender world is made again from Blender’s output, which its window handed back with the world', async () => {
    mount();
    choose(file('room.blend', 'BLENDER'));
    await until(() => byId('outer-notice-act').textContent === STRINGS.blendTake);
    const convert = blend.opened[0]!;
    post(importSignal('waiting'), { source: convert, origin: blenderOrigin() });
    await until(() => convert.posted.length === 1);
    byId('outer-notice-act').click();
    const take = blend.opened[blend.opened.length - 1]!;
    const blender = [{ path: '/out/scene.glb', bytes: bytes('glTF') }];
    post(importHandoff(BUILT.title, BUILT.files, blender), { source: take, origin: blenderOrigin() });
    await until(() => pageState() === 'import');
    say({ type: 'import', state: 'ready' });
    say({ type: 'import', state: 'opened' });
    await until(() => shown('outer-card'));
    await section();
    const from = sent.length;
    byId<HTMLInputElement>('outer-make-ground').click();
    await until(() => rebuilds(from).length === 1);
    expect(rebuilds(from)[0]!.blender).toEqual({ '/out/scene.glb': blender[0]!.bytes });
    expect(readImportModels(onPort(from)[0])?.map((m) => m.name)).toEqual(['room.blend']);
  });
});
