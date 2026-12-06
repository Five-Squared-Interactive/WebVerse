// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * When a planet's host says to ask again for a far tile.
 *
 * A host still making a tile answers with what it has and `Retry-After`; a
 * host busy saving answers 503 with it. The finished tile comes without it.
 * Only whole seconds are read (a date would need the host's clock to agree
 * with the visitor's), held to at most fifteen minutes: the host sets the
 * pace, short while a tile is being made and longer while it waits its turn.
 *
 * Zero imports.
 */

/** How many times one tile is asked for again on its host's word, however often the host says to. */
export const MAX_TILE_ASKS_AGAIN = 8;
/** How many asks again wait on a timer at once across a planet: the soonest due hold them, and the rest wait in line for one. */
export const MAX_ASKS_WAITING = 32;
/** The longest a host's word makes the page wait before asking again. */
const LONGEST_MS = 900_000;

/** Milliseconds until the tile should be asked for again, or null when the answer says nothing of it. */
export function retryAfterMs(res: { headers: { get(name: string): string | null } }): number | null {
  const v = res.headers.get('Retry-After')?.trim();
  if (v === undefined || !/^\d{1,9}$/.test(v)) return null;
  return Math.min(Number(v) * 1000, LONGEST_MS);
}
