// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * Start here changes only where visitors start, so the world made again for it is handed back to be saved and
 * nothing on screen is cleared or reloaded: no other view flashes up before the visitor's own comes back.
 */
import { describe, expect, it } from 'vitest';
import { presentBuilt, type ImportDeps } from '../../src/import/importMode';
import type { BuiltWorld } from '@fivesqd/ingest/browser';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const BUILT = { title: 'Room', files: [{ path: 'index.veml', bytes: bytes('<veml/>') }] } as unknown as BuiltWorld;

function deps() {
  const events: string[] = [];
  const d = {
    clearWorld: () => void events.push('cleared'),
    loadWorld: async () => {
      events.push('loaded');
      return { ok: true };
    },
    stage: async () => 'https://import.frames.example/__import/ab/index.veml',
    handBack: (world: { title: string }, shown: boolean) => void events.push(`handed ${world.title} ${shown}`),
  } as unknown as ImportDeps;
  return { d, events };
}

describe('a world made again to keep the view', () => {
  it('is handed back as shown, and nothing is cleared or loaded', async () => {
    const { d, events } = deps();
    await presentBuilt(document, BUILT, 'room.glb', d, true);
    expect(events).toEqual(['handed Room true']);
  });

  it('any other rebuild clears and loads the world, then hands it back', async () => {
    const { d, events } = deps();
    await presentBuilt(document, BUILT, 'room.glb', d);
    expect(events).toEqual(['cleared', 'loaded', 'handed Room true']);
  });
});
