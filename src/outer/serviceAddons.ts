// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the services a build names add to the page (code-split: fetched once
 * a world is in, or when the menu or the Worlds panel is first opened).
 *
 * Each service's file (serviceFile.ts) is asked for once a visit, and from
 * what is kept of it the page draws, in its own style and the same for
 * every service:
 *
 *  - a chip in the bar, "on <name>", while the open world is on the service;
 *  - a section of the Worlds panel under the service's name, with its feed
 *    and a link to the rest;
 *  - the service's links at the top of the menu, for a visitor signed in at
 *    that service;
 *  - its privacy policy and terms at the foot of the menu, in place of the
 *    ones the build names.
 *
 * A file is not trusted. It is asked for with no credentials and no
 * referrer, a redirect is refused, and an answer that is slow, long, not
 * JSON or not a service's file adds nothing and is said once in the log.
 * Nothing in it is run or shown as markup: every word is set as text, and
 * every link is an https address opened in a new tab that is told nothing
 * of this one. A link is the file's own, as written; the one thing ever put
 * into one is a world's id, where the file's own template says.
 *
 * Which service a world is on is decided here, from the address this page
 * itself opened. StraightFour and the world in it are told nothing of any
 * of this and can change none of it.
 */
import './serviceAddons.css';
import { matchWorlds, type SampleWorld } from './lobby';
import type { HostAreas } from './hostAreas';
import type { FramesDomain, PageAddress } from './outerCore';
import { STRINGS } from './outerStrings';
import { MAX_SERVICE_FILE_BYTES, namedServiceFiles, readServiceFile, serviceOfWorld, signedInLinks, worldLink, type ServiceAddon } from './serviceFile';
import { SERVICE_STRINGS } from './serviceStrings';
import { isSignedIn } from './visitorSignIn';
import { readFeed } from './worldsPanel';

/** How long a service has to answer, in ms. */
const ANSWER_MS = 5000;
/** The longest feed read, in bytes. */
const MAX_FEED_BYTES = 262_144;
/** What an answer has to say it is. */
const JSON_TYPE = /^application\/(?:[a-z0-9.-]+\+)?json(?:\s*;|$)/i;
const SVG = 'http://www.w3.org/2000/svg';
/** A link that leaves the page: an arrow out of a box, in the bar's style. */
const OUT = 'M14 5 H19 V10 M19 5 L11 13 M10 6 H6 V18 H18 V14';

/**
 * The text at `address`, or null: asked with no credentials and no
 * referrer, no redirect followed, answered as JSON within `ms`, and no
 * longer than `most` bytes. A longer body is let go of, not read to its
 * end. Never throws.
 */
export async function fetchServiceText(fetchImpl: typeof fetch, address: string, most: number, ms: number): Promise<string | null> {
  const stop = new AbortController();
  let late: ReturnType<typeof setTimeout> | undefined;
  const read = async (): Promise<string | null> => {
    const res = await fetchImpl(address, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: stop.signal });
    // An answer from anywhere but the address asked is not the file the build named.
    if (!res.ok || res.redirected || (res.url !== '' && res.url !== address)) return null;
    if (!JSON_TYPE.test(res.headers.get('content-type') ?? '') || Number(res.headers.get('content-length') ?? 0) > most) return null;
    const reader = res.body?.getReader();
    if (reader === undefined) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most || stop.signal.aborted) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      parts.push(value);
    }
    const whole = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(whole);
  };
  try {
    return await Promise.race([
      read(),
      new Promise<null>((resolve) => {
        late = setTimeout(() => {
          stop.abort();
          resolve(null);
        }, ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}

/** What the page tells the additions: the world it has open now, or none. */
export interface Addons {
  show(world: string | null): void;
}

/**
 * Asks each service the page's build names for its file, and draws what
 * they add; `show` draws again, for the world now open, whenever the page
 * says something changed.
 *
 * The page hands over the few things of its own this uses, one by one so
 * that its first paint carries no names for them: its window; its frame
 * address (with none it opens no world and lists none); the areas the
 * visitor's sign-in is kept in, and the sign-in it was built with; what
 * the visitor typed to narrow the Worlds panel; how the panel fills a list
 * with worlds; what opens the world picked in one; and how the feed the
 * build named is read, for when no service gives one.
 */
export function mountAddons(
  win: Window,
  frames: FramesDomain | null,
  areas: Pick<HostAreas, 'snapshot' | 'write'>,
  signInAt: string | null,
  words: () => string,
  drawWorlds: (into: HTMLElement, worlds: readonly SampleWorld[]) => void,
  pick: (event: Event) => void,
  oldFeed: () => void,
): Addons {
  const doc = win.document;
  const page = (): PageAddress => ({ protocol: win.location.protocol, port: win.location.port, href: win.location.href });
  const ask = (address: string, most: number): Promise<string | null> => fetchServiceText((input, init) => win.fetch(input, init), address, most, ANSWER_MS);
  let addons: ServiceAddon[] | null = null;
  let world: string | null = null;
  let feedsAsked = false;
  const feeds = new Map<ServiceAddon, SampleWorld[]>();
  const sections = new Map<ServiceAddon, { part: HTMLElement; list: HTMLElement }>();

  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag);
    if (text !== '') made.textContent = text;
    return made;
  };
  /** A link out of the page: a new tab, told nothing of this one, not dragged off the page. */
  const out = (href: string, text: string): HTMLAnchorElement => {
    const a = node('a', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.draggable = false;
    return a;
  };

  const drawChip = (list: readonly ServiceAddon[]): void => {
    const bar = doc.getElementById('outer-bar');
    const service = serviceOfWorld(list, world);
    doc.getElementById('outer-service-chip')?.remove();
    if (bar === null || service === null || world === null) return;
    const to = worldLink(service, world);
    const chip = to === null ? node('span', SERVICE_STRINGS.on(service.name)) : out(to, SERVICE_STRINGS.on(service.name));
    chip.id = 'outer-service-chip';
    // After the address, before the page's own buttons.
    const place = doc.getElementById('outer-place');
    bar.insertBefore(chip, place?.parentElement === bar ? place.nextSibling : null);
  };

  const drawLinks = (list: readonly ServiceAddon[]): void => {
    const menu = doc.getElementById('outer-menu-panel');
    const account = doc.getElementById('outer-account');
    doc.getElementById('outer-service-links')?.remove();
    const links = isSignedIn(areas) ? list.flatMap((service) => signedInLinks(service, signInAt)) : [];
    if (menu === null || account === null || links.length === 0) return;
    const box = node('div');
    box.id = 'outer-service-links';
    for (const { label, href } of links) {
      const row = out(href, '');
      row.className = 'outer-row';
      const svg = doc.createElementNS(SVG, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('class', 'outer-icon');
      const stroke = doc.createElementNS(SVG, 'path');
      stroke.setAttribute('d', OUT);
      svg.appendChild(stroke);
      row.append(svg, node('span', label));
      box.appendChild(row);
    }
    account.after(box);
  };

  const drawLegal = (list: readonly ServiceAddon[]): void => {
    const menu = doc.getElementById('outer-menu-panel');
    const named = list.filter((service) => service.privacy !== null || service.terms !== null);
    if (menu === null || named.length === 0) return;
    // The line the build's own links go in (menuParts.ts): made here if it is not there yet, and theirs taken out.
    const legal = doc.getElementById('outer-legal') ?? node('p');
    legal.id = 'outer-legal';
    legal.textContent = '';
    for (const service of named) {
      // One service's are the page's Privacy and Terms; several are each said by name.
      if (named.length > 1) legal.append(`${legal.firstChild === null ? '' : ' · '}${service.name}: `);
      if (service.privacy !== null) legal.append(out(service.privacy, SERVICE_STRINGS.privacy));
      if (service.privacy !== null && service.terms !== null) legal.append(' · ');
      if (service.terms !== null) legal.append(out(service.terms, SERVICE_STRINGS.terms));
    }
    menu.append(legal);
  };

  const drawSections = (list: readonly ServiceAddon[]): void => {
    const lobby = doc.getElementById('outer-lobby');
    const before = doc.getElementById('outer-own-heading');
    if (lobby === null || lobby.hidden) return;
    const withFeed = list.filter((service) => service.feed !== null);
    if (!feedsAsked) {
      feedsAsked = true;
      if (withFeed.length === 0) oldFeed();
      for (const service of withFeed) {
        void ask(service.feed!, MAX_FEED_BYTES).then((text) => {
          feeds.set(service, text === null || frames === null ? [] : readFeed(text, page(), frames));
          draw();
        });
      }
    }
    let any = false;
    for (const service of withFeed) {
      let section = sections.get(service);
      if (section === undefined) {
        const part = node('section');
        part.className = 'outer-service-worlds';
        part.append(node('h3', service.name));
        const worlds = node('ul');
        worlds.className = 'outer-service-list';
        worlds.addEventListener('click', pick);
        part.append(worlds);
        if (service.home !== null) part.appendChild(node('p')).appendChild(out(service.home, SERVICE_STRINGS.more(service.name)));
        lobby.insertBefore(part, before?.parentElement === lobby ? before : null);
        section = { part, list: worlds };
        sections.set(service, section);
      }
      const shown = matchWorlds(feeds.get(service) ?? [], words());
      drawWorlds(section.list, shown);
      section.list.hidden = shown.length === 0;
      // While the visitor looks for something, a service with none of it is out of the way.
      section.part.hidden = shown.length === 0 && (words() !== '' || service.home === null);
      any ||= shown.length > 0;
    }
    // The panel's line says there is nothing to click only when no list has anything.
    const line = doc.getElementById('outer-lobby-line');
    if (any && line !== null) line.textContent = STRINGS.lobbyLine;
  };

  const draw = (): void => {
    if (addons === null) return;
    drawChip(addons);
    drawLinks(addons);
    drawLegal(addons);
    drawSections(addons);
  };

  const files = namedServiceFiles(doc.querySelector(`meta[name="webverse-services"]`)?.getAttribute('content'));
  void Promise.all(
    files.map(async (address) => {
      const text = await ask(address, MAX_SERVICE_FILE_BYTES);
      const read = text === null ? null : readServiceFile(text, address);
      if (read === null) console.warn(`[webverse] a service's file could not be used, so nothing of that service is shown: ${address}`);
      return read;
    }),
  ).then((read) => {
    // Two files from one origin speak for the same worlds and the same sign-in: the first is kept.
    addons = read.filter((one, at): one is ServiceAddon => one !== null && read.findIndex((other) => other?.origin === one.origin) === at);
    draw();
  });

  return {
    show(now) {
      world = now;
      draw();
    },
  };
}
