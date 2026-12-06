// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What WebVerse keeps for StraightFour as its host, and the limits on what
 * worlds may keep through it. A world's saved values are kept by folder
 * (the sandbox's keys are `webverse:ls:<folder>|<key>`): each StraightFour
 * is given only its own folder's; a folder may keep only so much; and all
 * worlds together only so much more, the least recently used folder's
 * values let go first to make room, never anything else WebVerse keeps.
 * The visitor is told once when a world's values were let go.
 */
import { describe, expect, it } from 'vitest';
import { FOLDER_LIMIT, TOTAL_LIMIT, createHostAreas } from '../../src/outer/hostAreas';

function storage(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
}
const A = 'https://worlds.example/a/';
const B = 'https://worlds.example/b/';
const C = 'https://other.example/c/';
const value = (folder: string, key: string) => `webverse:ls:${folder}|${key}`;

describe('a world’s saved values, kept by WebVerse', () => {
  it('are given to a StraightFour for its own folder only', () => {
    const local = storage();
    const areas = createHostAreas(local, storage());
    areas.write(true, 'world-values', value(A, 'k'), '1');
    areas.write(true, 'world-values', value(B, 'k'), '2');
    areas.write(true, 'settings', 'webverse:settings', '{}');
    expect(areas.snapshot(true, 'world-values', A)).toEqual({ [value(A, 'k')]: '1' });
    expect(areas.snapshot(true, 'world-values', B)).toEqual({ [value(B, 'k')]: '2' });
    // Every other area is StraightFour's own, given whole.
    expect(areas.snapshot(true, 'settings', A)).toEqual({ 'webverse:settings': '{}' });
  });

  it('are not kept past the folder’s limit; what was kept before stays', () => {
    const areas = createHostAreas(storage(), storage());
    areas.write(true, 'world-values', value(A, 'small'), 'x');
    areas.write(true, 'world-values', value(A, 'big'), 'y'.repeat(FOLDER_LIMIT));
    expect(areas.snapshot(true, 'world-values', A)).toEqual({ [value(A, 'small')]: 'x' });
  });

  it('make room past the total by letting go of the least recently used folder’s values, never WebVerse’s own, and say so once', () => {
    const local = storage({ 'webverse.outer.theme': 'dark' });
    const dropped: string[][] = [];
    let clock = 0;
    const areas = createHostAreas(local, storage(), { now: () => ++clock, dropped: (folders) => dropped.push(folders) });
    const chunk = 'z'.repeat(Math.floor(FOLDER_LIMIT * 0.9));
    const folders = Array.from({ length: Math.ceil(TOTAL_LIMIT / chunk.length) + 1 }, (_, i) => `https://worlds.example/w${i}/`);
    for (const f of folders) areas.write(true, 'world-values', value(f, 'k'), chunk);
    // The oldest folder went to make room for the newest; the newest is kept; WebVerse's own record is untouched.
    expect(areas.snapshot(true, 'world-values', folders[0]!)).toEqual({});
    expect(areas.snapshot(true, 'world-values', folders.at(-1)!)).toEqual({ [value(folders.at(-1)!, 'k')]: chunk });
    expect(local.kept.get('webverse.outer.theme')).toBe('dark');
    expect(dropped.flat()).toContain(folders[0]);
    expect(dropped.flat()).not.toContain(folders.at(-1));
  });

  it('count a folder as used when its StraightFour starts, so a world just opened is not the one let go', () => {
    let clock = 0;
    const areas = createHostAreas(storage(), storage(), { now: () => ++clock });
    const chunk = 'z'.repeat(Math.floor(FOLDER_LIMIT * 0.9));
    // As many folders as fit within the total, so none is let go while they are written.
    const many = Math.floor(TOTAL_LIMIT / chunk.length);
    const folders = Array.from({ length: many }, (_, i) => `https://worlds.example/u${i}/`);
    for (const f of folders) areas.write(true, 'world-values', value(f, 'k'), chunk);
    // The first folder's world is opened again: its values are now the most recently used.
    areas.snapshot(true, 'world-values', folders[0]!);
    areas.write(true, 'world-values', value(C, 'k'), chunk);
    expect(areas.snapshot(true, 'world-values', folders[0]!)).not.toEqual({});
    expect(areas.snapshot(true, 'world-values', folders[1]!)).toEqual({});
  });
});
