// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How StraightFour starts: under a host, or on its own, or not at all.
 *
 * A host that embeds StraightFour puts a secret in its address. With one,
 * StraightFour starts hosted, and before it touches anything it checks it
 * really has no rights: its origin is "null" and the browser's storage
 * refuses it. If either fails it does not start, and says why. With no
 * secret, a build that may still start on its own (the first publish) starts
 * as it does today; a build that requires a host does not start. A build
 * requires a host unless it says otherwise, so a missing or unreadable
 * setting never means "on its own".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildModeOf, startModeOf } from '../../src/host/straightFourStart';

const SECRET = 'a'.repeat(43);
const refusing = () => true;
const allowing = () => false;

describe('the build', () => {
  it('requires a host unless it says it may start on its own, and nothing unreadable means on its own', () => {
    expect(buildModeOf(undefined)).toBe('hosted');
    expect(buildModeOf('')).toBe('hosted');
    expect(buildModeOf('yes')).toBe('hosted');
    expect(buildModeOf('hosted')).toBe('hosted');
    expect(buildModeOf('either')).toBe('either');
  });
});

describe('StraightFour’s page', () => {
  it('decides how it starts before it is given a host or keeps anything, and starts hosted on its host’s start message', () => {
    const code = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');
    const decided = code.indexOf('startModeOf(');
    expect(decided).toBeGreaterThan(-1);
    // Every host it is given comes after the decision.
    for (const m of code.matchAll(/useHost\(/g)) expect(m.index!).toBeGreaterThan(decided);
    expect(code).toMatch(/startHosted\(/);
    // The build's mode comes from its setting, read through buildModeOf.
    expect(code).toMatch(/buildModeOf\(import\.meta\.env\.VITE_STRAIGHTFOUR_BUILD\)/);
  });
});

describe('starting', () => {
  it('reads its origin as the browser holds it, not from its address: framed with no rights, the address keeps its host', () => {
    // In a frame with no rights `location.origin` is still the address's ("http://frame…"); the document's own
    // origin, `self.origin`, is "null". Read from the address, every hosted StraightFour refused to start (CI e2e).
    const code = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');
    const call = code.slice(code.indexOf('const startMode = startModeOf({'), code.indexOf('});', code.indexOf('const startMode = startModeOf({')));
    expect(call).toMatch(/origin: self\.origin,/);
    expect(call).not.toMatch(/location\.origin/);
  });

  it('starts hosted with a secret, no origin and no storage', () => {
    for (const build of ['hosted', 'either'] as const) {
      expect(startModeOf({ build, secret: SECRET, origin: 'null', storageRefused: refusing })).toEqual({ mode: 'hosted' });
    }
  });

  it('does not start hosted with an origin of its own, and says so', () => {
    const s = startModeOf({ build: 'either', secret: SECRET, origin: 'https://straightfour.fivesqd.com', storageRefused: refusing });
    expect(s).toMatchObject({ mode: 'refused' });
    expect((s as { why: string }).why).toMatch(/origin/);
  });

  it('does not start hosted where it can reach the browser’s storage, and says so', () => {
    const s = startModeOf({ build: 'hosted', secret: SECRET, origin: 'null', storageRefused: allowing });
    expect(s).toMatchObject({ mode: 'refused' });
    expect((s as { why: string }).why).toMatch(/storage/);
  });

  it('with no secret, starts on its own only where the build allows it', () => {
    expect(startModeOf({ build: 'either', secret: null, origin: 'https://straightfour.fivesqd.com', storageRefused: allowing })).toEqual({ mode: 'standalone' });
    const s = startModeOf({ build: 'hosted', secret: null, origin: 'https://straightfour.fivesqd.com', storageRefused: allowing });
    expect(s).toMatchObject({ mode: 'refused' });
    expect((s as { why: string }).why).toMatch(/host/);
  });

  it('checks the storage only when it would start hosted, and never twice', () => {
    let asked = 0;
    const probe = () => (asked++, true);
    startModeOf({ build: 'either', secret: null, origin: 'x', storageRefused: probe });
    expect(asked).toBe(0);
    startModeOf({ build: 'either', secret: SECRET, origin: 'null', storageRefused: probe });
    expect(asked).toBe(1);
  });
});
