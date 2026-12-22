// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Signing a visitor in for a world whose store names its own pass issuer.
 *
 * A world's frame has no rights: it can open no window and keep nothing, so
 * it cannot sign anyone in. When the world's store refuses a request for
 * want of standing, the frame asks this page on its port
 * (scene/placements/ownerSignIn.ts has the messages), and this page asks
 * the visitor, signs them in with its own issuer in a window of its own,
 * and exchanges that sign-in for a pass made for that one store
 * (planet/signIn.ts has the steps). Fetched the first time a frame asks,
 * never with the page's first paint.
 *
 * The frame is not trusted, and neither is a press made inside it: a
 * browser counts a press in a frame as a press for the page around it, so
 * "the visitor pressed something" says nothing about what they meant. The
 * visitor's yes is a click on this page's own button, under this page's
 * own words, which name the store that would get the pass and the site
 * they would sign in at. Nothing a frame sends opens a window.
 *
 * Whatever the frame checked, this page checks again:
 *
 *  - an ask is heard only on the port of the frame on show, and the world
 *    is the document this page fetched for it, by the address it really
 *    came from after any redirect, never one the frame names;
 *  - the pass issuer is one this deployment lists (webverse.config.json
 *    beside this page), compared whole: a world cannot name its own;
 *  - the store is an origin, over https, or on this machine in the clear
 *    only when this page is on this machine too. Its vouching file, read
 *    by this page, lists the description for that document. A world that
 *    names another world's store is listed by no store, and gets nothing;
 *  - the window opens at this page's own issuer and never on this page's
 *    own origin. Its address is made before the visitor is asked, so the
 *    click opens it with nothing in between. The issuer sends that window
 *    back to the return page beside this one (signin-done.html), which
 *    hands the code to this page and closes.
 *
 * The verifier, the visitor's sign-in and the pass are held in memory for
 * one attempt and then let go. Nothing is written to the browser's stores
 * and nothing rides in an address but the challenge. The pass goes on the
 * port of the frame that asked, and only while its world is still the one
 * on show: a world closed meanwhile gets none, and the page keeps none.
 */
import { discoverIssuer, exchangeForPass, finishSignIn, loadShellSignIn, passIssuerFor, startSignIn, upstreamTokenKey, type IssuerEndpoints, type ShellSignIn, type SignInReturn, type TrustedPassIssuer, type KeyStore } from '../scene/planet/signIn';
import { planetTokenKey } from '../scene/planet/planetEdit';
import { mayOpenWindow } from './outerImport';
import { readJsonWithin, vouchingOf, VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../net/vouching';
import type { HandedDocument } from '../host/startDocument';

/** How long a sign-in window is waited for. */
export const SIGN_IN_WAIT_MS = 10 * 60_000;
/** How many times one frame may have the visitor asked: a world asks once each time it is loaded. */
export const MAX_ASKS_PER_FRAME = 3;
/** How long the page's question is up before its button takes a click, in ms: a click already on its way to the world answers nothing. */
export const OFFER_ARMS_AFTER_MS = 500;
/** The longest address or name an ask may carry. */
const MAX_FIELD_LENGTH = 2048;

export const OWNER_STRINGS = {
  asks: (store: string, at: string): string => `${store} asks you to sign in at ${at}.`,
  signIn: 'Sign in',
  signingIn: (at: string): string => `Signing you in at ${at}, in a new window.`,
  blocked: 'The browser blocked the sign-in window: allow pop-ups for this page and try again.',
  signedIn: 'Signed in.',
  canceled: 'Sign-in canceled.',
  unfinished: 'Sign-in did not finish; try again.',
  notYours: 'This world is not one your sign-in can use.',
  noPass: 'The pass could not be had; try again later.',
};

/** What the page says back on the frame's port, and the only thing: the pass. */
export type OwnerAnswer = { type: 'sign-in'; id: number; pass: string };

interface Ask {
  id: number;
  issuer: string;
  audience: string;
  resource: string;
  description: string;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= MAX_FIELD_LENGTH;

/** The ask in `data`, or null when it is not one. Only these fields are read: nothing else a frame adds means anything. */
function askOf(data: unknown): Ask | null {
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'sign-in' || typeof d.id !== 'number') return null;
  if (!isText(d.issuer) || !isText(d.audience) || !isText(d.resource) || !isText(d.description)) return null;
  return { id: d.id, issuer: d.issuer, audience: d.audience, resource: d.resource, description: d.description };
}

const thisMachine = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1';

/**
 * Whether `text` is an origin a pass may be made for, written as an origin: https, or this machine in the clear
 * when the page, at `pageHostname`, is on this machine as well. A page anywhere else never reaches into the
 * visitor's own machine for a store.
 */
export function isStoreOrigin(text: string, pageHostname: string): boolean {
  try {
    const u = new URL(text);
    return u.origin === text && (u.protocol === 'https:' || (u.protocol === 'http:' && thisMachine(u.hostname) && thisMachine(pageHostname)));
  } catch {
    return false;
  }
}

/** A store kept in memory for one attempt. */
function memory(): KeyStore & { clear(): void } {
  const kept = new Map<string, string>();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k), clear: () => kept.clear() };
}

/** What a check found: this page's sign-in, the listed pass issuer, and where the issuer signs people in. */
interface Checked {
  config: ShellSignIn;
  passIssuer: TrustedPassIssuer;
  upstream: IssuerEndpoints;
}

/** How many times each frame has asked. */
const asks = new WeakMap<object, number>();
/** The attempt in flight, if any: one window at a time. */
let stopAttempt: (() => void) | undefined;

type PageWindow = Pick<Window, 'fetch' | 'open' | 'addEventListener' | 'removeEventListener' | 'setTimeout' | 'clearTimeout' | 'document' | 'location'>;
type Say = (text: string, link?: undefined, ...acts: Array<{ label: string; run: () => void }>) => void;

async function check(win: PageWindow, ask: Ask, document: string): Promise<Checked | null> {
  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => win.fetch(url, init);
  const config = await loadShellSignIn(win.document.baseURI, fetchImpl);
  const passIssuer = passIssuerFor(config, ask.issuer);
  if (!config || !passIssuer || !isStoreOrigin(ask.resource, win.location.hostname)) return null;
  const file = await readJsonWithin(fetchImpl, `${ask.resource}/.well-known/placement-writes.json`, { headers: { accept: 'application/json' }, credentials: 'omit' }, VOUCHING_WAIT_MS, VOUCHING_MAX_BYTES);
  if (!file?.ok || vouchingOf(file.body, ask.description, document) !== 'vouched') return null;
  const upstream = await discoverIssuer(config.issuer, fetchImpl);
  return upstream ? { config, passIssuer, upstream } : null;
}

/**
 * Something `frame` sent on its port. `started` gives the start document this page fetched for the world on show
 * in that frame, or null once that frame is not the one on show; it is asked again before the visitor is asked,
 * when they click, and before a pass is handed over. `port` is that frame's, which posts nothing once it is closed.
 */
export function heard(frame: object, data: unknown, started: () => Promise<HandedDocument> | null, port: { post(message: OwnerAnswer): unknown }, win: PageWindow, say: Say): void {
  const ask = askOf(data);
  const fetched = started();
  const count = asks.get(frame) ?? 0;
  if (ask === null || fetched === null || count >= MAX_ASKS_PER_FRAME) return;
  asks.set(frame, count + 1);
  /** Still the frame on show, with the world it had when it asked. */
  const same = (): boolean => started() === fetched;
  void (async () => {
    const document = await fetched;
    if ('failed' in document) return;
    const found = await check(win, ask, document.finalUrl);
    if (found !== null && same()) await offer(win, ask, found, same, (message) => void port.post(message), say);
  })().catch(() => undefined);
}

/** Asks the visitor, in the page's own notice, and signs them in on their click on its button. */
async function offer(win: PageWindow, ask: Ask, found: Checked, same: () => boolean, answer: (message: OwnerAnswer) => void, say: Say): Promise<void> {
  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => win.fetch(url, init);
  const held = memory();
  const returnPage = new URL('signin-done.html', win.document.baseURI).href;
  // Made now, before the visitor is asked: the click then opens the window with nothing to wait for.
  const address = await startSignIn({ issuer: found.config.issuer, clientId: found.config.clientId, redirectUri: returnPage, endpoints: found.upstream, pending: held });
  if (!same() || !mayOpenWindow(address, win.location.origin)) return;
  const at = new URL(found.config.issuer).host;
  const shown = Date.now();
  let used = false;

  const finish = async (message: SignInReturn, origin: string): Promise<void> => {
    const out = await finishSignIn({ origin, message, pending: held, fetchImpl });
    const subject = held.getItem(upstreamTokenKey(found.config.issuer, found.config.clientId));
    if (!out.ok || !subject) return same() ? say(out.ok || out.reason !== 'access_denied' ? OWNER_STRINGS.unfinished : OWNER_STRINGS.canceled) : undefined;
    // A world closed while its visitor signed in is asked for nothing more: no pass is made for it.
    if (!same()) return;
    const got = await exchangeForPass({ passIssuer: found.passIssuer.issuer, exchange: found.passIssuer.tokenEndpoint, subjectToken: subject, audience: ask.audience, resource: ask.resource, keep: held, fetchImpl });
    const pass = got.ok ? held.getItem(planetTokenKey(found.passIssuer.issuer, ask.audience, ask.resource)) : null;
    if (!same()) return;
    if (!pass) return say(!got.ok && got.reason === 'invalid_target' ? OWNER_STRINGS.notYours : OWNER_STRINGS.noPass);
    answer({ type: 'sign-in', id: ask.id, pass });
    say(OWNER_STRINGS.signedIn);
  };

  /** The visitor clicked the page's button. Nothing here waits: the window opens in the click. */
  const run = (): void => {
    if (used || Date.now() - shown < OFFER_ARMS_AFTER_MS) return;
    used = true;
    if (!same()) return say('');
    stopAttempt?.();
    const opened = win.open(address, 'webverse-sign-in', 'popup,width=480,height=640');
    if (!opened) return say(OWNER_STRINGS.blocked);
    say(OWNER_STRINGS.signingIn(at));
    let timer: number | undefined;
    const stop = (): void => {
      win.removeEventListener('message', onMessage);
      if (timer !== undefined) win.clearTimeout(timer);
      held.clear();
      if (stopAttempt === stop) stopAttempt = undefined;
    };
    function onMessage(e: MessageEvent): void {
      const d = e.data as (Partial<SignInReturn> & { type?: unknown }) | null;
      // Only the return page, on this page's own origin, in the window this attempt opened.
      if (e.origin !== new URL(returnPage).origin || e.source !== opened || d === null || typeof d !== 'object' || d.type !== 'sign-in:return') return;
      win.removeEventListener('message', onMessage);
      const message: SignInReturn = { code: typeof d.code === 'string' ? d.code : null, state: typeof d.state === 'string' ? d.state : null, error: typeof d.error === 'string' ? d.error : null };
      void finish(message, e.origin).then(stop, stop);
    }
    win.addEventListener('message', onMessage);
    timer = win.setTimeout(stop, SIGN_IN_WAIT_MS);
    stopAttempt = stop;
  };
  say(OWNER_STRINGS.asks(new URL(ask.resource).host, at), undefined, { label: OWNER_STRINGS.signIn, run });
}
