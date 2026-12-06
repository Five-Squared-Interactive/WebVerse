// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A visitor who has not chosen a name gets a random one, and the default
 * avatar a colour. A name made once per browser and kept; a colour that looks
 * random but is the SAME on every screen, because it comes from the name.
 */
import { describe, expect, it } from 'vitest';
import { avatarColor, chooseVisitorName, visitorName, VISITOR_NAME_KEY } from '../../src/net/visitorIdentity';

function store(): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('the visitor name (#418 test 3)', () => {
  it('without a chosen name, makes an "Anonymous <Animal>" one and keeps it', () => {
    const s = store();
    const first = visitorName(s, () => 0.42);
    expect(first).toMatch(/^Anonymous [A-Z][a-z]+$/);
    expect(s.data.get(VISITOR_NAME_KEY)).toBe(first);
    expect(visitorName(s, () => 0.99), 'the same browser keeps its name').toBe(first);
  });

  it('two browsers get different names', () => {
    expect(visitorName(store(), () => 0.01)).not.toBe(visitorName(store(), () => 0.97));
  });

  it('a chosen name wins, trimmed, and is kept', () => {
    const s = store();
    visitorName(s, () => 0.5);
    expect(chooseVisitorName(s, '  Dylan  ')).toBe('Dylan');
    expect(visitorName(s, () => 0.5)).toBe('Dylan');
  });

  it('a blank choice is refused and the old name stays', () => {
    const s = store();
    const before = visitorName(s, () => 0.3);
    expect(chooseVisitorName(s, '   ')).toBeNull();
    expect(visitorName(s, () => 0.3)).toBe(before);
  });

  it('without storage (private mode), still names the visitor', () => {
    expect(visitorName(undefined, () => 0.6)).toMatch(/^Anonymous [A-Z][a-z]+$/);
  });
});

describe('the avatar colour (#418 test 4)', () => {
  it('is the same for the same name on every screen', () => {
    expect(avatarColor('Anonymous Otter')).toEqual(avatarColor('Anonymous Otter'));
  });

  it('differs for different names', () => {
    expect(avatarColor('Anonymous Otter')).not.toEqual(avatarColor('Anonymous Heron'));
  });

  it('is a clear, mid-bright colour, never grey or near black', () => {
    for (const name of ['a', 'Anonymous Otter', 'Dylan', 'member 2', 'Ω']) {
      const { r, g, b } = avatarColor(name);
      for (const c of [r, g, b]) expect(c).toBeGreaterThanOrEqual(0), expect(c).toBeLessThanOrEqual(1);
      expect(Math.max(r, g, b) - Math.min(r, g, b), `${name} is saturated`).toBeGreaterThan(0.25);
      expect(Math.max(r, g, b), `${name} is not dark`).toBeGreaterThan(0.5);
    }
  });
});
