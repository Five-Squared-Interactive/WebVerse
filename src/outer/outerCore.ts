// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The decisions of the page around a world frame, apart from its markup.
 *
 * The outer page never runs a world. It works out which frame host a world
 * belongs on, frames the client there, and listens to that one frame. Every
 * decision that keeps a world from reaching past its frame is a function
 * here:
 *
 *  - `placeWorld`: the frame host for a world's address, or why the address
 *    is not opened.
 *  - `createFrameChannel`: which messages are heard at all (the frame's own
 *    window, at the origin worked out for it), and the bound on how much one
 *    frame may say.
 *  - `decideOpen`: whether a world's request to go elsewhere moves the
 *    visitor, asks them first, or is dropped.
 *  - `trueAddress`: which addresses a frame may have the page show.
 *  - `frameAllowFor`: what a world's frame may ask of the device, and
 *    whether it may reach the visitor's own machine or network.
 *
 * No DOM; the page itself is outerPage.ts.
 */
import { MAX_ADDRESS_LENGTH, frameMessageSize, readFrameMessage, type FrameMessage } from '../frame/frameMessages';
import { sourceOf } from '../frame/frameSource';
import { formatWorldUrlHash, parseWorldUrlHash } from '../navigation/worldUrlHash';
import { messageLimiter, type MessageLimiter } from '../scene/htmlMessageLimit';
import { addressSpaceOfUrl } from '../net/addressSpace';

/**
 * The `<meta name>` the host page names its frame address under:
 * `<meta name="webverse-frames-domain" content="frames.example">`. Every
 * world is framed at that one host, whatever its source. The content may
 * add a port (`frame.localhost:4173`) and a folder the client is served in
 * (`frames.example/client`). Scheme and, unless named, port are the outer
 * page's own.
 */
export const FRAMES_DOMAIN_META = 'webverse-frames-domain';
/** The client's frame page, inside the frames domain's folder. */
export const FRAME_PAGE = 'frame.html';
/**
 * The word this page puts in the address of every frame it builds: it wraps that frame, and its Menu has the
 * way into the client's own settings, so the client hides its own round button there. A page that embeds a
 * frame without the word, or a frame opened by itself, shows the button as it always has.
 */
export const WRAPPED_WORD = '?bar=1';
/** The words that start a frame's page in WebGL2: for VR, which presents only there, or because WebGPU failed. */
export type FrameWord = 'vr=again' | 'engine=webgl2';
/** The word that holds a frame's page to one quality tier for the visit (settings/quality.ts reads it), or null. */
export function qualityWord(search: string): string | null {
  const asked = new URLSearchParams(search).get('quality');
  return asked === 'low' || asked === 'medium' || asked === 'high' || asked === 'ultra' ? `quality=${asked}` : null;
}
/** A frame's address with `word` in it, its world and everything after `#` kept as they are. */
export function frameWith(frameUrl: string, word: string): string {
  const at = frameUrl.indexOf('#');
  const before = at < 0 ? frameUrl : frameUrl.slice(0, at);
  return `${before}${before.includes('?') ? '&' : '?'}${word}${at < 0 ? '' : frameUrl.slice(at)}`;
}
/**
 * A world frame's sandbox. It keeps its own origin (the client does not
 * start without one) and may lock the pointer. It may not navigate the page
 * around it, open windows, submit forms or raise dialogs.
 */
export const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-pointer-lock';
/**
 * A world's frame: StraightFour with no rights. It has no origin of its own
 * (no `allow-same-origin`), so it reaches no storage and no cookie of the
 * frame address; WebVerse is its host and keeps what it keeps. It may still
 * lock the pointer, and nothing more than a file's frame may.
 */
export const WORLD_FRAME_SANDBOX = 'allow-scripts allow-pointer-lock';
/** The origin a frame with no rights posts from, as every such page does: the browser says "null". */
export const HOSTED_ORIGIN = 'null';
/**
 * The `<meta name>` by which the page names where Blender's windows open:
 * an address of their own, behind this setting.
 * Blender's windows are pages with rights, so never StraightFour's address,
 * which serves frames with none, nor the page's own. With none named,
 * Blender is not offered.
 */
export const BLENDER_META = 'webverse-blender';

/** The folder Blender's windows open at, from the page's markup, or null when it names none it may use. */
export function readBlenderAddress(
  doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null },
  pageOrigin: string,
  framesHost: string | null,
): string | null {
  const content = doc.querySelector(`meta[name="${BLENDER_META}"]`)?.getAttribute('content')?.trim() ?? '';
  let url: URL;
  try {
    url = new URL(content);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname === '127.0.0.1';
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))) return null;
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null;
  if (url.origin === pageOrigin || url.hostname === framesHost) return null;
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}
/**
 * How many fresh StraightFours the page makes in a minute. A visitor moving
 * between places makes a few; a world that keeps naming places in other
 * folders would have the page make one for each. Past this, none is made
 * until a minute has passed.
 */
export const FRESH_PER_MINUTE = 20;
/** What a world frame is allowed of the device. */
export const FRAME_ALLOW = 'fullscreen; gamepad; xr-spatial-tracking';

export { addressSpaceOf, type AddressSpace } from '../net/addressSpace';

/**
 * The `allow` attribute for the frame of the world at `worldUrl`. A world on
 * this machine may also reach this machine (`loopback-network`), and a world
 * on the visitor's network that network (`local-network`); a world on a
 * public address gets neither, so it cannot reach into the visitor's network
 * because the visitor allowed it for another world. Each is granted alone,
 * never as the combined `local-network-access`, which grants both.
 *
 * The browser reads `allow` when it makes the frame's document, so a frame
 * keeps the grant it was made with: a world on another source gets a new
 * frame, and with it the grant for its own address.
 */
export function frameAllowFor(worldUrl: string): string {
  const space = addressSpaceOfUrl(worldUrl);
  if (space === 'loopback') return `${FRAME_ALLOW}; loopback-network`;
  if (space === 'local') return `${FRAME_ALLOW}; local-network`;
  return FRAME_ALLOW;
}

/**
 * Whether a world opened at `opened` whose document really came from
 * `landed` (after any redirect) may run in the frame made for `opened`: only
 * when both are in the same address space, since that frame's grant was
 * worked out from `opened`. A local address that redirects to a public world
 * would otherwise run that world with the local grant, and a public address
 * that redirects to a local one would run it with none.
 */
export function landsInSameSpace(opened: string, landed: string): boolean {
  const from = addressSpaceOfUrl(opened);
  const to = addressSpaceOfUrl(landed);
  return from !== undefined && to !== undefined && from === to;
}
/**
 * How much a frame may say in a second. A frame reports a few steps per load
 * and asks to leave at most as often as a visitor uses a door; thirty
 * messages is far above that. A frame over either limit is closed, because
 * a page that only stops listening is still handed every message.
 */
export const FRAME_MESSAGES_PER_SECOND = 30;
export const FRAME_MESSAGE_BYTES_PER_SECOND = 64 * 1024;
/** The longest title the page shows. */
export const SHOWN_TITLE_LENGTH = 80;
/** The query parameter a link to the page may name a world in: `?world=<address>`. */
export const WORLD_PARAM = 'world';

export interface FramesDomain {
  host: string;
  /** Empty: the outer page's own port. */
  port: string;
  /** The folder the client is served in, with both slashes. */
  path: string;
}

/** What the outer page knows of its own address. */
export interface PageAddress {
  protocol: string;
  port: string;
  href: string;
}

/** A world and the frame it runs in. */
export interface WorldPlace {
  /** The world's address in full. */
  url: string;
  /** The origin its document is asked of. */
  source: string;
  /** The origin of the frame, the same for every world: the only origin messages about a world are heard from. */
  frameOrigin: string;
  /** The frame's address, the world's own handed over in the fragment. */
  frameUrl: string;
}

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** The frames domain a host page names, or null when the content is not a plain domain. */
export function parseFramesDomain(content: string | null | undefined): FramesDomain | null {
  const text = content?.trim() ?? '';
  if (text === '' || /[\s@?#*\\]|:\/\//.test(text)) return null;
  let parsed: URL;
  try {
    parsed = new URL(`https://${text}`);
  } catch {
    return null;
  }
  const host = parsed.hostname;
  const labels = host.split('.');
  // The frame host is a name, not a number.
  if (!labels.every((label) => HOST_LABEL.test(label)) || /^\d+$/.test(labels[labels.length - 1]!) || host.length > 200) return null;
  return { host, port: parsed.port, path: parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/` };
}

/** The frames domain in `doc`'s markup. */
export function readFramesDomain(
  doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null },
): FramesDomain | null {
  return parseFramesDomain(doc.querySelector(`meta[name="${FRAMES_DOMAIN_META}"]`)?.getAttribute('content'));
}

const isThisMachine = (hostname: string): boolean =>
  hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';

/**
 * Whether `frames` may be the frame address of a page on `pageHost`. A page
 * on a site of its own may not use this machine's names (they would send its
 * visitors' worlds to whatever answers on the visitor's own machine), nor its
 * own host or one it is under (worlds would run on the page's own origin, or
 * beside it as its parent). Only a page on this machine may use this
 * machine's names, and there the frame address still has to be another host
 * than the page's own.
 */
export function framesFitPage(frames: FramesDomain, pageHost: string): boolean {
  if (pageHost === frames.host) return false;
  if (isThisMachine(pageHost)) return true;
  if (isThisMachine(frames.host)) return false;
  return !pageHost.endsWith(`.${frames.host}`);
}

/** The origin every frame of a page at `page` is on: the frame host, at the page's scheme and, unless one is named, its port. */
export function frameOriginOf(page: PageAddress, frames: FramesDomain): string {
  const port = frames.port || page.port;
  return `${page.protocol}//${frames.host}${port ? `:${port}` : ''}`;
}

/** Why an address is not opened: not one at all, not https, a password in it, too long, or the frame host's own. */
export type WhyNotOpened = 'not-an-address' | 'not-https' | 'has-password' | 'too-long' | 'frame-host';

/**
 * Where the world at `input` runs, or why it is not opened. `input` is
 * resolved against the outer page unless `absolute`. Opened: an `https:`
 * address, or plain `http:` on this machine. Never: an address with a
 * password in it, or an address on the frame host, which serves the client
 * and no world.
 *
 * `refused` is a word for code and for whoever reads a log. What a visitor
 * is told is one sentence, whatever the reason, and it is in outerStrings.
 */
export function placeWorld(input: string, page: PageAddress, frames: FramesDomain, absolute = false): WorldPlace | { refused: WhyNotOpened } {
  let parsed: URL;
  try {
    if (input.trim() === '') throw new Error('empty');
    parsed = absolute ? new URL(input) : new URL(input.trim(), page.href);
  } catch {
    return { refused: 'not-an-address' };
  }
  const source = sourceOf(parsed.href);
  if (source === null || (parsed.protocol === 'http:' && !isThisMachine(parsed.hostname))) {
    return { refused: 'not-https' };
  }
  if (parsed.username !== '' || parsed.password !== '') return { refused: 'has-password' };
  if (parsed.href.length > MAX_ADDRESS_LENGTH) return { refused: 'too-long' };
  if (parsed.hostname === frames.host) return { refused: 'frame-host' };
  const frameOrigin = frameOriginOf(page, frames);
  return { url: parsed.href, source, frameOrigin, frameUrl: `${frameOrigin}${frames.path}${FRAME_PAGE}${WRAPPED_WORD}${formatWorldUrlHash(parsed.href)}` };
}

/** What the browser hands a page's `message` listener. */
export interface ReceivedEvent {
  source: unknown;
  origin: string;
  data: unknown;
}

export interface FrameChannel {
  /**
   * The message in `event`, at `now` (ms). Null for anything not heard: not
   * from this frame's window, not at its origin, not a message. `'flood'`,
   * once, when the frame goes over its limit; after that nothing is heard.
   */
  receive(event: ReceivedEvent, now: number): FrameMessage | 'flood' | null;
}

/** True when `source` is a window inside `frameWindow`: a page the world put on a surface, or one inside that. */
function isInside(source: unknown, frameWindow: object): boolean {
  try {
    let at = source as { parent?: unknown } | null | undefined;
    for (let depth = 0; depth < 8 && at; depth += 1) {
      const parent = at.parent as typeof at;
      if (parent === frameWindow) return true;
      if (parent === at) return false;
      at = parent;
    }
  } catch {
    // Not a window.
  }
  return false;
}

/**
 * The outer page's ear for one frame: `frameWindow` is the window of the
 * frame it made, `frameOrigin` the origin it worked out for that frame. A
 * message is read only when the browser says it came from both.
 *
 * The limit counts more than is read: everything from the frame's window,
 * whatever origin it shows by then, and everything from a window inside it.
 * A page the world put on a surface can post at the outer page too; it is
 * never read, and it must not be able to flood where the frame may not.
 * Windows that have nothing to do with the frame are not counted against it.
 */
export function createFrameChannel(
  frameWindow: object | null,
  frameOrigin: string,
  limiter: MessageLimiter = messageLimiter(FRAME_MESSAGES_PER_SECOND, FRAME_MESSAGE_BYTES_PER_SECOND),
): FrameChannel {
  let cut = false;
  return {
    receive(event, now) {
      if (cut || frameWindow === null) return null;
      const read = event.source === frameWindow && event.origin === frameOrigin;
      if (!read && event.source !== frameWindow && !isInside(event.source, frameWindow)) return null;
      const message = !limiter.admit(now) ? undefined : read ? readFrameMessage(event.data) : null;
      if (message === undefined || (message !== null && !limiter.spend(frameMessageSize(message)))) {
        cut = true;
        return 'flood';
      }
      return message;
    },
  };
}

export type OpenDecision = { kind: 'go' | 'ask'; place: WorldPlace } | { kind: 'ignore'; why: string };

export interface OpenContext {
  page: PageAddress;
  frames: FramesDomain;
  /** Whether the browser saw the visitor act just now (`navigator.userActivation.isActive`); undefined where it cannot say. */
  activation: boolean | undefined;
  /** A question about an earlier request is on show. */
  asking: boolean;
}

/**
 * What to do with a frame's request to open `request.url`.
 *
 * `go` only when the frame says a visitor used a door and the browser does
 * not say otherwise. Anything else the page would open is `ask`: the visitor
 * is shown the place and chooses. While a question is on show, further
 * unasked requests are ignored, so the place named cannot change under the
 * visitor's cursor. An address the page would not open is ignored whoever
 * asked.
 */
export function decideOpen(request: { url: string; gesture: boolean }, context: OpenContext): OpenDecision {
  const place = placeWorld(request.url, context.page, context.frames, true);
  if ('refused' in place) return { kind: 'ignore', why: place.refused };
  if (request.gesture && context.activation !== false) return { kind: 'go', place };
  return context.asking ? { kind: 'ignore', why: 'a question is already on show' } : { kind: 'ask', place };
}

/**
 * `url`, the address this page holds for a world, with the part after `#`
 * set to `fragment`, the place a frame says the visitor is at. Everything
 * before the `#` stays the page's own.
 */
export function placeOnWorld(url: string, fragment: string): string {
  const hash = url.indexOf('#');
  return `${hash < 0 ? url : url.slice(0, hash)}#${fragment}`;
}

/** `url` when it is on `source`, else null: a frame may report only addresses of the source it was made for. */
export function trueAddress(url: string, source: string): string | null {
  return sourceOf(url) === source ? url : null;
}

const THIS_MACHINE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
/** A host name as people write one: dotted, ending in letters. */
const WRITTEN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?$/i;
/** Endings that make a dotted word a file's name and not a host's. */
const FILE_ENDING = /\.(veml|html?|xml)$/i;

/** True when `word` reads as an address: it has a scheme, or starts as a host name does. */
function readsAsAddress(word: string): boolean {
  const bare = word.replace(/^[("'<[]+/, '').replace(/[)"'>\],.;:!?]+$/, '');
  if (bare.includes('://') || /^www\./i.test(bare) || THIS_MACHINE.test(bare) || /^\d{1,3}(\.\d{1,3}){3}/.test(bare)) return true;
  return WRITTEN_HOST.test(bare.split('/')[0]!);
}

/**
 * A world's title as the page shows it: one short line, no control or
 * direction-changing characters. A title that is an address, or has one in
 * it, is not shown at all: the only address on the page is the one the page
 * worked out for itself, and a world does not get to put another beside it.
 *
 * Nor is a title that is one of `ownWords`, the words the page says for
 * itself ("Lobby", "On your computer", the name of the service it posts
 * to): beside the site, such a title would read as the page speaking.
 */
export function shownTitle(title: string, ownWords: readonly string[] = []): string {
  const line = title
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .trim()
    .slice(0, SHOWN_TITLE_LENGTH);
  if (line.split(' ').some(readsAsAddress)) return '';
  const plain = (words: string): string => words.replace(/\s+/g, ' ').trim().replace(/[.!?:,;]+$/, '').toLowerCase();
  return ownWords.some((own) => plain(own) === plain(line)) ? '' : line;
}

/**
 * A link a person can open in a browser to arrive at `world`: this page,
 * with the place in its address. Null is the page's own lobby, which is the
 * page itself. Never the world's document, which a browser shows as text.
 */
export function placeLink(pageHref: string, world: string | null): string {
  const here = new URL(pageHref);
  const link = new URL(here.origin + here.pathname);
  if (world !== null) link.searchParams.set(WORLD_PARAM, world);
  return link.href;
}

/**
 * Whether the page says, over the world, to click it.
 *
 * Looking around needs the pointer, and a browser gives a frame the pointer
 * only on a click inside it. So a visitor is told to click each time they
 * are somewhere new: `entered`, the place is there to click; `walked`, they
 * have already clicked into this frame once and know. Not while something
 * of the page's own is open and wants the pointer (`busy`), and not for a
 * thumb, which looks around without clicking anything. Not in a world that
 * has taken the pointer (`worldPointer`), where a click looks around nothing.
 */
export function showsLookCue(now: { entered: boolean; walked: boolean; touch: boolean; busy: boolean; worldPointer?: boolean }): boolean {
  return now.entered && !now.walked && !now.touch && !now.busy && now.worldPointer !== true;
}

/**
 * An address as the bar shows it at rest, the way a browser's own bar does:
 * an https address without its scheme, so the site is the first thing read,
 * and a site's front page as its name alone. An address in the clear keeps
 * its `http://`, which is the case worth seeing. The scheme is dropped only
 * where typing what is left would open the same address again. Focusing the
 * bar puts the whole address back.
 */
export function barAddress(url: string): string {
  if (!/^https:\/\//i.test(url)) return url;
  const rest = url.slice('https://'.length);
  const front = /^[^/?#]+\/$/.test(rest);
  const shown = front ? rest.slice(0, -1) : rest;
  const read = readBarInput(shown);
  return read.kind === 'address' && read.address === (front ? url.slice(0, -1) : url) ? shown : url;
}

/** What the visitor typed in the bar: an address to open, or words. */
export type BarInput = { kind: 'address'; address: string } | { kind: 'words'; words: string };

/**
 * Reads the bar's one box. An address is anything with a scheme, a host
 * name written without one (opened over https; this machine's own names in
 * clear), or a path on the page's own site. Everything else is words, which
 * the page looks up among the worlds it offers. Whether an address is one
 * the page opens is `placeWorld`'s to say, not this function's.
 */
export function readBarInput(text: string): BarInput {
  const typed = text.trim();
  if (typed === '' || /\s/.test(typed)) return { kind: 'words', words: typed };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed)) return { kind: 'address', address: typed };
  if (THIS_MACHINE.test(typed)) return { kind: 'address', address: `http://${typed}` };
  const first = typed.split('/')[0]!;
  if (WRITTEN_HOST.test(first) && !FILE_ENDING.test(first)) return { kind: 'address', address: `https://${typed}` };
  // Any other scheme is still an address: the page refuses it in words, and never looks it up as a name.
  if (/^[a-z][a-z0-9+-]*:/i.test(typed)) return { kind: 'address', address: typed };
  if (typed.includes('/') || FILE_ENDING.test(typed)) return { kind: 'address', address: typed };
  return { kind: 'words', words: typed };
}

/**
 * The world a link to the page names: the fragment the page itself writes
 * (`#world-url=`), else `?world=`. The fragment wins because it is where
 * the visitor is now; the query is only how they arrived.
 */
export function linkedWorld(search: string, hash: string): string | null {
  const fromHash = parseWorldUrlHash(hash);
  if (fromHash !== null) return fromHash;
  try {
    return new URLSearchParams(search).get(WORLD_PARAM) || null;
  } catch {
    return null;
  }
}

/** The page's own address without the world a link named in its query, so the fragment is the one place a world is named. */
export function withoutLinkedWorld(search: string): string {
  const params = new URLSearchParams(search);
  if (!params.has(WORLD_PARAM)) return search;
  params.delete(WORLD_PARAM);
  const rest = params.toString();
  return rest === '' ? '' : `?${rest}`;
}
