// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where the visitor is inside a world (a planet's `at=…&look=…`), from the
 * frame to the page around it, so the page's own address and its bar follow
 * them and a copied link arrives there. The frame says only the part after
 * `#`; the page puts it on the address it already holds for the world, so a
 * world can never make the page show another address.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startWorldFrame, type FrameWindow } from '../../src/frame/frameChunk';
import { MAX_PLACE_LENGTH, frameMessage, readFrameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { placeOnWorld } from '../../src/outer/outerCore';

const PLACE = 'at=61.648611,-154.682641,150&look=12.3,-8.9';
const NESTED = `on=${encodeURIComponent('https://worlds.example/moon/world.veml')}&at=1.000000,2.000000&look=0.0,0.0`;
const WORLD = 'https://worlds.example/a/world.veml';

describe('the place message', () => {
  it('is read with its fragment, and only that', () => {
    expect(readFrameMessage(frameMessage({ type: 'place', fragment: PLACE }))).toEqual({ type: 'place', fragment: PLACE });
    expect(readFrameMessage(frameMessage({ type: 'place', fragment: NESTED }))).toEqual({ type: 'place', fragment: NESTED });
    expect(readFrameMessage({ ...frameMessage({ type: 'place', fragment: PLACE }), url: 'https://elsewhere.example/' })).toEqual({ type: 'place', fragment: PLACE });
  });

  it('is refused when the fragment could carry anything but a place', () => {
    for (const fragment of ['', 'a'.repeat(MAX_PLACE_LENGTH + 1), 'at=1#2', 'at=1 2', 'at=<b>', 'https://elsewhere.example/', '../x', 'at=1?q', 'at=1‮']) {
      expect(readFrameMessage(frameMessage({ type: 'place', fragment } as FrameMessage)), fragment).toBeNull();
    }
    expect(readFrameMessage({ ...frameMessage({ type: 'place', fragment: PLACE }), fragment: 3 })).toBeNull();
  });
});

describe('the frame says where the visitor is', () => {
  const frameWindow = (): { win: FrameWindow; posted: unknown[] } => {
    const posted: unknown[] = [];
    const win = {
      location: { hostname: 'frames.example', origin: 'https://frames.example', href: `https://frames.example/frame.html${formatWorldUrlHash(WORLD)}` },
      parent: { postMessage: (raw: unknown) => void posted.push(readFrameMessage(raw)) },
    } as FrameWindow;
    return { win, posted };
  };

  it('tells the page around it the place, as it is given', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win, async () => false);
    posted.length = 0;
    frame.onPlace(PLACE);
    expect(posted).toEqual([{ type: 'place', fragment: PLACE }]);
  });

  it('sends nothing for a place the page would not read', () => {
    const { win, posted } = frameWindow();
    const frame = startWorldFrame(win, async () => false);
    posted.length = 0;
    frame.onPlace('a'.repeat(MAX_PLACE_LENGTH + 1));
    expect(posted).toEqual([]);
  });

  it("main.ts gives the planet's place to the frame as well as to its own address", () => {
    const source = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');
    expect(source).toMatch(/onPlanetPlace: \(fragment\) => \{[\s\S]{0,400}frame\?\.onPlace\(fragment\)/);
  });
});

describe('placeOnWorld: the page puts the place on the address it holds', () => {
  it('replaces whatever place the address had, and keeps the rest of it', () => {
    expect(placeOnWorld(WORLD, PLACE)).toBe(`${WORLD}#${PLACE}`);
    expect(placeOnWorld(`${WORLD}#at=0,0&look=0,0`, PLACE)).toBe(`${WORLD}#${PLACE}`);
    expect(placeOnWorld(`${WORLD}?v=2`, PLACE)).toBe(`${WORLD}?v=2#${PLACE}`);
  });

  it('can change nothing before the #: the site and the path are the page\'s own', () => {
    for (const fragment of [PLACE, NESTED]) {
      const placed = new URL(placeOnWorld(WORLD, fragment));
      expect(placed.origin + placed.pathname + placed.search).toBe(WORLD);
    }
  });
});
