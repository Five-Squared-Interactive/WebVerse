// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How StraightFour starts: under a host, on its own, or not at all.
 *
 * A host that embeds StraightFour puts a secret in its address (portHost.ts).
 * With one, StraightFour starts hosted, and before it touches anything it
 * checks that it really has no rights: its origin is "null" and the
 * browser's storage refuses it. If either fails, it does not start, and
 * says why, rather than run a world with rights it was not meant to have.
 *
 * With no secret, what happens is the build's to say. A build that may still
 * start on its own (`either`, the first publish) starts as it always has. A
 * build that requires a host (`hosted`) does not start. A build requires a
 * host unless its setting says exactly `either`: a missing, empty or
 * misspelt setting never means "on its own".
 *
 * Zero imports.
 */

/** What a build allows: `hosted`, a host is required; `either`, a host is taken when offered, else StraightFour starts on its own. */
export type BuildMode = 'hosted' | 'either';

/** How StraightFour starts, or why it does not. */
export type StartMode = { mode: 'hosted' } | { mode: 'standalone' } | { mode: 'refused'; why: string };

/** The build's mode from its setting: `either` only when it says exactly that. */
export function buildModeOf(setting: string | undefined): BuildMode {
  return setting === 'either' ? 'either' : 'hosted';
}

/** Whether reading the browser's storage throws, as it does in a page with no rights. */
export function storageRefusedIn(win: { readonly localStorage: unknown }): boolean {
  try {
    void win.localStorage;
    return false;
  } catch {
    return true;
  }
}

export function startModeOf(o: {
  build: BuildMode;
  /** The host's secret in StraightFour's address, or null when there is none. */
  secret: string | null;
  /** StraightFour's own origin, as `location.origin` gives it: "null" with no rights. */
  origin: string;
  /** Whether the browser's storage refuses StraightFour; asked only when it would start hosted. */
  storageRefused: () => boolean;
}): StartMode {
  if (o.secret === null) {
    return o.build === 'either' ? { mode: 'standalone' } : { mode: 'refused', why: 'StraightFour needs a host to start, and none started it' };
  }
  if (o.origin !== 'null') return { mode: 'refused', why: `StraightFour was started by a host but has an origin of its own (${o.origin}), so it would run worlds with rights` };
  if (!o.storageRefused()) return { mode: 'refused', why: 'StraightFour was started by a host but can reach the browser’s storage, so it would run worlds with rights' };
  return { mode: 'hosted' };
}
