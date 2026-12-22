// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A service's file: the words and links a service gives this page to show.
 *
 * A service that hosts worlds publishes one small JSON file. A build of the
 * page names the address of none, one or a few of them,
 *
 *   <meta name="webverse-services" content="https://worlds.example/service.json">
 *
 * and the page draws from each, in its own style: a chip in the bar while
 * the open world is on that service, a section of the Worlds panel, links
 * at the top of the menu for a visitor signed in there, and the privacy
 * policy and terms at its foot (serviceAddons.ts). The page names no
 * service itself: with no meta it asks for nothing and shows nothing.
 *
 *   { "name": "Harbor",
 *     "home": "https://harbor.example/",
 *     "worlds": ["https://worlds.example"],
 *     "worldPath": "/w/{id}/",
 *     "worldPage": "https://harbor.example/world?id={id}",
 *     "feed": "https://worlds.example/worlds.json",
 *     "signedIn": [{ "label": "My worlds", "href": "https://harbor.example/mine" }],
 *     "privacy": "https://harbor.example/privacy",
 *     "terms": "https://harbor.example/terms" }
 *
 * Only `name` is required, and a field this reader does not know is passed
 * over. The file is read as a stranger wrote it:
 *
 *  - It gives words and links, never code, markup, styles or pictures.
 *    Every word is kept as text and every link is an https address with
 *    no name or password in it; anything else is dropped.
 *  - A name or label is short and plain: no control character, and none
 *    that turns the direction of the text around it.
 *  - It speaks for worlds on the origin it is served from and no other.
 *    The build named that origin; a file cannot say that worlds on some
 *    other site are its own, so `worlds` counts only where it names the
 *    file's own origin, written bare (the scheme and the host, a port if
 *    it has one, no slash).
 *  - Its feed is on that same origin, so the page asks nothing of a site
 *    its build did not name.
 *  - Its signed-in links are for a visitor signed in at that same origin
 *    (`signedInLinks`), and nobody else.
 *
 * Pure: no DOM, no storage, no network.
 */
import { linkedPage } from './outerPolicy';

/** The `<meta name>` a build names its service files in, apart by commas. */
export const SERVICES_META = 'webverse-services';
/** The most files a build may name. */
export const MAX_SERVICE_FILES = 4;
/** The longest file read, in characters and in bytes. */
export const MAX_SERVICE_FILE_BYTES = 16_384;
/** The longest name a service may give itself, in characters. */
export const MAX_SERVICE_NAME = 40;
/** The longest label a link may have. */
export const MAX_LINK_LABEL = 40;
/** The most links shown to a signed-in visitor. */
export const MAX_SIGNED_IN_LINKS = 4;
/** The longest address kept. */
const MAX_ADDRESS = 2048;
/** How many entries of a list are looked at before the rest are passed over. */
const MAX_LOOKED_AT = 16;

/** A link with its words. */
export interface ServiceLink {
  label: string;
  href: string;
}

/** What is kept of a service's file. */
export interface ServiceAddon {
  /** The origin the file was served from: the one origin it speaks for. */
  origin: string;
  name: string;
  home: string | null;
  /** Whether it says the worlds on its own origin are its own. */
  ownsWorlds: boolean;
  /** The address of a world's page on the service, with `{id}` where the world's id goes. */
  worldPage: string | null;
  /** What a world's path begins with before its id, when the file says where the id is. */
  worldPrefix: string | null;
  feed: string | null;
  signedIn: ServiceLink[];
  privacy: string | null;
  terms: string | null;
}

/** An https address with no name or password in it, as a URL; else null. */
function plainHttps(address: unknown): URL | null {
  if (typeof address !== 'string' || address.length > MAX_ADDRESS) return null;
  const href = linkedPage(address);
  return href === null ? null : new URL(href);
}

/** The files the page's build names: https addresses, each once, no more than a few. */
export function namedServiceFiles(content: string | null | undefined): string[] {
  const files: string[] = [];
  for (const part of (content ?? '').split(',')) {
    const url = plainHttps(part.trim());
    if (url === null || url.hash !== '' || files.includes(url.href)) continue;
    if (files.length < MAX_SERVICE_FILES) files.push(url.href);
  }
  return files;
}

/**
 * Characters no name or label may hold: controls, the line and paragraph
 * separators, and the marks that turn text's direction, by which a name
 * could be made to read as something else.
 */
const NOT_PLAIN = /[\p{Cc}\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

/** `value` as a short plain line of at most `most` characters, or null. */
function plainWords(value: unknown, most: number): string | null {
  if (typeof value !== 'string') return null;
  const words = value.trim();
  return words === '' || NOT_PLAIN.test(words) || [...words].length > most ? null : words;
}

/** A link a visitor may follow: https, as the browser writes it; else null. */
const link = (address: unknown): string | null => plainHttps(address)?.href ?? null;

const ID_MARK = '{id}';
/** A path with `{id}` as one whole part of it, after parts that are plain names. */
const WORLD_PATH = /^((?:\/(?!\.+\/)[A-Za-z0-9._~-]+)*\/)\{id\}(?:\/|$)/;
/** A world's id as a part of its address. */
const WORLD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A world page's template: an https address with `{id}` once, after its site. Else null. */
function pageTemplate(template: unknown): string | null {
  if (typeof template !== 'string' || template.length > MAX_ADDRESS || template.split(ID_MARK).length !== 2) return null;
  const filled = plainHttps(template.replace(ID_MARK, 'x'));
  // The site is the same whatever the id: the mark comes after it, in an address written as a browser writes one.
  return filled !== null && template.startsWith(`${filled.origin}/`) ? template : null;
}

/** What a world's path begins with before its id: from `worldPath`, or from a world page on the file's own origin. */
function worldPrefixOf(path: unknown, page: string | null, origin: string): string | null {
  const said = typeof path === 'string' && path.split(ID_MARK).length === 2 ? path : page !== null && page.startsWith(`${origin}/`) ? page.slice(origin.length) : null;
  return said === null ? null : (WORLD_PATH.exec(said)?.[1] ?? null);
}

/**
 * What is kept of the file `text`, which was served from `address`; null
 * when it is not a service's file. Never throws.
 */
export function readServiceFile(text: string, address: string): ServiceAddon | null {
  if (text.length > MAX_SERVICE_FILE_BYTES) return null;
  let body: unknown;
  let origin: string;
  try {
    body = JSON.parse(text);
    origin = new URL(address).origin;
  } catch {
    return null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const file = body as Record<string, unknown>;
  const name = plainWords(file.name, MAX_SERVICE_NAME);
  if (name === null) return null;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, MAX_LOOKED_AT) : []);
  const signedIn: ServiceLink[] = [];
  for (const one of list(file.signedIn)) {
    if (one === null || typeof one !== 'object' || signedIn.length >= MAX_SIGNED_IN_LINKS) continue;
    const label = plainWords((one as { label?: unknown }).label, MAX_LINK_LABEL);
    const href = link((one as { href?: unknown }).href);
    if (label !== null && href !== null) signedIn.push({ label, href });
  }
  const feed = plainHttps(file.feed);
  const worldPage = pageTemplate(file.worldPage);
  return {
    origin,
    name,
    home: link(file.home),
    ownsWorlds: list(file.worlds).includes(origin),
    worldPage,
    worldPrefix: worldPrefixOf(file.worldPath, worldPage, origin),
    feed: feed !== null && feed.origin === origin && feed.hash === '' ? feed.href : null,
    signedIn,
    privacy: link(file.privacy),
    terms: link(file.terms),
  };
}

/**
 * The service `world` is on: the one that says its origin's worlds are its
 * own and whose origin the address is on, exactly. A host that only looks
 * like it, another port, or the same host in the clear is another origin.
 */
export function serviceOfWorld(addons: readonly ServiceAddon[], world: string | null): ServiceAddon | null {
  let origin: string;
  try {
    origin = new URL(world ?? '').origin;
  } catch {
    return null;
  }
  return addons.find((addon) => addon.ownsWorlds && addon.origin === origin) ?? null;
}

/**
 * Where the chip for `world` goes on its service: the world's page there,
 * when the file gives one and the address has an id where the file says
 * ids are; else the service's home; null when it gives neither. Nothing of
 * the world's address but that id is in the link.
 */
export function worldLink(addon: ServiceAddon, world: string): string | null {
  if (addon.worldPage !== null && addon.worldPrefix !== null) {
    const path = new URL(world).pathname;
    const [id, ...rest] = path.startsWith(addon.worldPrefix) ? path.slice(addon.worldPrefix.length).split('/') : [];
    if (id !== undefined && rest.length > 0 && WORLD_ID.test(id)) return link(addon.worldPage.replace(ID_MARK, id)) ?? addon.home;
  }
  return addon.home;
}

/**
 * The links `addon` gives a signed-in visitor, when the sign-in this page
 * was built with (`signInAt`, visitorSignIn.ts) is on the file's own
 * origin; none otherwise. The build named both addresses, so only whoever
 * runs the sign-in can put links in front of the people it signed in.
 */
export function signedInLinks(addon: ServiceAddon, signInAt: string | null): ServiceLink[] {
  try {
    return signInAt !== null && new URL(signInAt).origin === addon.origin ? addon.signedIn : [];
  } catch {
    return [];
  }
}
