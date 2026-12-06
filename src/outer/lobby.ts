// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where a visitor lands, and the worlds a page offers them.
 *
 * Both are the host page's to say, in its own markup, and the client names
 * none of its own:
 *
 *   <meta name="webverse-lobby" content="https://worlds.example/lobby/index.veml">
 *
 *   <script type="application/json" id="webverse-worlds">
 *     [{ "title": "Harbor Town", "url": "https://worlds.example/harbor/world.veml",
 *        "picture": "https://worlds.example/harbor/thumb.jpg" }]
 *   </script>
 *
 * The lobby is a world like any other: it opens in a frame for its source
 * and is told nothing a stranger's world is not. The list is what the page
 * shows in its own panel, for a visitor who would sooner pick from a list
 * than walk to a door, and it is what words typed in the bar are looked up
 * in. Only `url` is required of an entry. An address may be written against
 * the page's own.
 *
 * Whatever the markup says is checked as a stranger's would be: an address
 * the page would not open is left out, a title is one short line of text,
 * and a picture is kept only from https or the page's own site.
 *
 * No DOM.
 */
import { placeWorld, SHOWN_TITLE_LENGTH, type FramesDomain, type PageAddress, type WorldPlace } from './outerCore';

/** The `<meta name>` the host page names its lobby world under. */
export const LOBBY_META = 'webverse-lobby';
/** The `id` of the host page's `<script type="application/json">` listing the worlds it offers. */
export const WORLDS_LIST_ID = 'webverse-worlds';
/** The most worlds a page offers; the rest of a longer list is dropped. */
export const MAX_SAMPLE_WORLDS = 24;

export interface SampleWorld {
  title: string;
  /** The world's address in full. */
  url: string;
  /** The site it is on, as the page shows it. */
  host: string;
  picture: string | null;
}

const oneLine = (text: string): string =>
  text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SHOWN_TITLE_LENGTH);

function pictureOf(value: unknown, page: PageAddress): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value.trim(), page.href);
    return url.protocol === 'https:' || url.origin === new URL(page.href).origin ? url.href : null;
  } catch {
    return null;
  }
}

/** The worlds listed in `text` (the JSON of the host page's list) that the page would open. Never throws. */
export function readSampleWorlds(text: string | null | undefined, page: PageAddress, frames: FramesDomain): SampleWorld[] {
  let list: unknown;
  try {
    list = JSON.parse(text ?? '');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const worlds: SampleWorld[] = [];
  for (const entry of list as unknown[]) {
    if (worlds.length >= MAX_SAMPLE_WORLDS) break;
    if (typeof entry !== 'object' || entry === null) continue;
    const { title, url, picture } = entry as Record<string, unknown>;
    if (typeof url !== 'string') continue;
    const place = placeWorld(url, page, frames);
    if ('refused' in place) continue;
    const host = new URL(place.source).host;
    worlds.push({ title: (typeof title === 'string' ? oneLine(title) : '') || host, url: place.url, host, picture: pictureOf(picture, page) });
  }
  return worlds;
}

/** The lobby the host page names in `content`, or null when it names none or one the page would not open. */
export function readLobby(content: string | null | undefined, page: PageAddress, frames: FramesDomain): WorldPlace | null {
  if (!content || content.trim() === '') return null;
  const place = placeWorld(content, page, frames);
  return 'refused' in place ? null : place;
}

/** The worlds of `list` that every word of `words` is found in, by title or site. No words: all of them. */
export function matchWorlds(list: readonly SampleWorld[], words: string): SampleWorld[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((world) => {
    const text = `${world.title} ${world.host}`.toLowerCase();
    return wanted.every((word) => text.includes(word));
  });
}
