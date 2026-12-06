// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The unit a world's saved values and a visitor's answers are kept under:
 * the folder the world's document is in, at its origin. A host that serves
 * many authors' worlds from one origin gives each a folder, so the origin
 * alone would let one author's world read another's.
 */
import { describe, expect, it } from 'vitest';
import { sourceStorage, worldFolder } from '../../src/scene/sourceStorage';

describe('worldFolder', () => {
  it("is the origin and the folder the world's document is in", () => {
    expect(worldFolder('https://host.example/w/w_K1GfSfHUdMIv/index.veml')).toBe('https://host.example/w/w_K1GfSfHUdMIv/');
    expect(worldFolder('https://host.example/world.veml')).toBe('https://host.example/');
    expect(worldFolder('https://host.example/')).toBe('https://host.example/');
    expect(worldFolder('http://localhost:4173/worlds/lobby/index.veml')).toBe('http://localhost:4173/worlds/lobby/');
  });

  it('is the same for every document in that folder, whatever its name, query or fragment', () => {
    const folder = worldFolder('https://host.example/w/A/index.veml');
    for (const url of ['https://host.example/w/A/other.veml', 'https://host.example/w/A/index.veml?seed=1', 'https://host.example/w/A/index.veml#door', 'https://HOST.example:443/w/A/x']) {
      expect(worldFolder(url), url).toBe(folder);
    }
  });

  it('is exactly that folder: not the one above it, not one below it, not another beside it', () => {
    const folder = worldFolder('https://host.example/w/A/index.veml');
    for (const url of ['https://host.example/w/index.veml', 'https://host.example/w/A/sub/index.veml', 'https://host.example/w/B/index.veml', 'https://host.example/w/AA/index.veml', 'https://host.example/w/a/index.veml']) {
      expect(worldFolder(url), url).not.toBe(folder);
    }
  });

  it('is another for another origin with the same path', () => {
    const folder = worldFolder('https://host.example/w/A/index.veml');
    for (const url of ['http://host.example/w/A/index.veml', 'https://host.example:8443/w/A/index.veml', 'https://sub.host.example/w/A/index.veml', 'https://host.example.evil.example/w/A/index.veml']) {
      expect(worldFolder(url), url).not.toBe(folder);
    }
  });

  it('is one folder for one folder spelled two ways: an escaped letter is that letter', () => {
    const folder = worldFolder('https://host.example/w/w_K1Gf/index.veml');
    expect(worldFolder('https://host.example/w/%77_K1Gf/index.veml')).toBe(folder);
    expect(worldFolder('https://host.example/%77/w_K1%47f/index.veml')).toBe(folder);
    // An escape of anything else stays an escape, in one case.
    expect(worldFolder('https://host.example/w/caf%c3%a9/index.veml')).toBe(worldFolder('https://host.example/w/caf%C3%A9/index.veml'));
    expect(worldFolder('https://host.example/w/a%20b/index.veml')).toBe('https://host.example/w/a%20b/');
  });

  it('is none for an address whose path hides a slash, a backslash or a dot segment in an escape: such a path may be read two ways', () => {
    for (const url of [
      'https://host.example/w/B/..%2FA%2Findex.veml',
      'https://host.example/w/B/..%2fA%2findex.veml',
      'https://host.example/w/A%5Cindex.veml',
      'https://host.example/w/A%5cindex.veml',
    ]) {
      expect(worldFolder(url), url).toBeNull();
    }
  });

  it('an escaped dot segment is a dot segment, as a browser reads it: the folder is where the address really leads', () => {
    expect(worldFolder('https://host.example/w/A/%2e%2e/B/index.veml')).toBe('https://host.example/w/B/');
    expect(worldFolder('https://host.example/w/A/./index.veml')).toBe('https://host.example/w/A/');
  });

  it('is none for what is not a web address', () => {
    for (const url of ['', 'not an address', 'data:text/xml,<veml/>', 'blob:https://host.example/1', 'file:///c:/w/index.veml', 'javascript:alert(1)']) {
      expect(worldFolder(url), url).toBeNull();
    }
  });

  it('never holds the mark that ends it in a key', () => {
    expect(worldFolder('https://host.example/w/A|B/index.veml')).not.toContain('|');
    expect(worldFolder('https://host.example/w/A|B/index.veml')).not.toBe(worldFolder('https://host.example/w/A/index.veml'));
  });
});

describe('sourceStorage: what a script saves is kept under its world\'s folder', () => {
  const store = () => {
    const map = new Map<string, string>();
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  };

  it('two worlds in two folders of one origin share nothing', () => {
    const kept = store();
    sourceStorage(kept, 'https://host.example/w/A/index.veml')!.setItem('webverse:ls:k', "A's");
    const other = sourceStorage(kept, 'https://host.example/w/B/index.veml')!;
    expect(other.getItem('webverse:ls:k')).toBeNull();
    other.setItem('webverse:ls:k', "B's");
    other.removeItem('webverse:ls:gone');
    expect(sourceStorage(kept, 'https://host.example/w/A/index.veml')!.getItem('webverse:ls:k')).toBe("A's");
    expect([...kept.map.keys()].sort()).toEqual(['webverse:ls:https://host.example/w/A/|k', 'webverse:ls:https://host.example/w/B/|k']);
  });

  it('two documents in one folder share', () => {
    const kept = store();
    sourceStorage(kept, 'https://host.example/w/A/index.veml')!.setItem('webverse:ls:k', 'ours');
    expect(sourceStorage(kept, 'https://host.example/w/A/room.veml')!.getItem('webverse:ls:k')).toBe('ours');
  });

  it("no key a script names reaches another folder's values, a folder below its own included", () => {
    const kept = store();
    sourceStorage(kept, 'https://host.example/w/A/sub/index.veml')!.setItem('webverse:ls:k', 'below');
    sourceStorage(kept, 'https://host.example/w/B/index.veml')!.setItem('webverse:ls:k', 'beside');
    const mine = sourceStorage(kept, 'https://host.example/w/A/index.veml')!;
    for (const key of ['k', 'sub/|k', '|k', '../B/|k', 'https://host.example/w/B/|k', 'webverse:ls:https://host.example/w/B/|k']) {
      expect(mine.getItem(`webverse:ls:${key}`), key).toBeNull();
      mine.setItem(`webverse:ls:${key}`, 'overwritten');
    }
    expect(kept.map.get('webverse:ls:https://host.example/w/A/sub/|k')).toBe('below');
    expect(kept.map.get('webverse:ls:https://host.example/w/B/|k')).toBe('beside');
  });

  it('a world whose address may be read two ways is given no store at all', () => {
    expect(sourceStorage(store(), 'https://host.example/w/B/..%2FA%2Findex.veml')).toBeUndefined();
    expect(sourceStorage(store(), 'data:text/xml,<veml/>')).toBeUndefined();
  });
});
