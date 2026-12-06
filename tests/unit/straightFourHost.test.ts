// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * StraightFour's host: whoever embeds it, and the one place StraightFour
 * keeps anything. StraightFour never reads the browser's storage itself;
 * it asks its host. On its own (standalone), its host is the browser's own
 * storage, kept exactly as it was, so nothing a visitor saved moves.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOST_AREAS, browserHost, hostSession, hostStore, memoryHost, useHost, type HostArea } from '../../src/host/straightFourHost';

/** A browser storage that records what it is given, as `window.localStorage` would. */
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

describe('the areas StraightFour keeps things in', () => {
  it('are named, one for each kind of thing', () => {
    expect([...HOST_AREAS]).toEqual(['settings', 'visitor', 'consent', 'world-values', 'passes']);
  });
});

describe('browserHost: StraightFour on its own', () => {
  it('is standalone, and every area is the browser storage it was given, under the keys as they are today', () => {
    const local = storage({ 'webverse:settings': '{"a":1}', 'webverse:consent:https://w.example/a/|persistent-storage': 'granted' });
    const host = browserHost({ local, session: storage() });
    expect(host.mode).toBe('standalone');
    expect(host.store('settings')!.getItem('webverse:settings')).toBe('{"a":1}');
    expect(host.store('consent')!.getItem('webverse:consent:https://w.example/a/|persistent-storage')).toBe('granted');
    host.store('world-values')!.setItem('webverse:ls:https://w.example/a/|k', 'v');
    expect(local.kept.get('webverse:ls:https://w.example/a/|k')).toBe('v');
  });

  it('keeps the sign-in in progress in the tab\'s session storage, as today', () => {
    const local = storage();
    const session = storage();
    const host = browserHost({ local, session });
    host.session('passes')!.setItem('webverse:sign-in:pending', 'x');
    expect(session.kept.get('webverse:sign-in:pending')).toBe('x');
    expect(local.kept.size).toBe(0);
  });

  it('has no store at all where the browser gives none, and says so rather than throwing', () => {
    const host = browserHost({ local: undefined, session: undefined });
    for (const area of HOST_AREAS as readonly HostArea[]) {
      expect(host.store(area), area).toBeUndefined();
      expect(host.session(area), area).toBeUndefined();
    }
  });

  it('a browser that refuses storage (a page with no rights) is a host with no store, not a crash', () => {
    const refusing = {} as Window;
    Object.defineProperty(refusing, 'localStorage', { get: () => { throw new DOMException('denied', 'SecurityError'); } });
    Object.defineProperty(refusing, 'sessionStorage', { get: () => { throw new DOMException('denied', 'SecurityError'); } });
    const host = browserHost(refusing);
    expect(host.store('settings')).toBeUndefined();
    expect(host.session('passes')).toBeUndefined();
  });
});

describe('memoryHost: StraightFour at its own address with no host, during the first publish', () => {
  it('keeps what it is given for the page’s life only, in every area, and nothing in the browser’s storage', () => {
    const host = memoryHost();
    expect(host.mode).toBe('standalone');
    for (const area of HOST_AREAS) {
      host.store(area)!.setItem('k', `lasting-${area}`);
      host.session(area)!.setItem('k', `tab-${area}`);
    }
    for (const area of HOST_AREAS) {
      expect(host.store(area)!.getItem('k')).toBe(`lasting-${area}`);
      expect(host.session(area)!.getItem('k')).toBe(`tab-${area}`);
    }
    // A fresh one, as the next visit makes, has nothing.
    expect(memoryHost().store('settings')!.getItem('k')).toBeNull();
  });

  it('is what a frame page or a file page starts with on its own: so no world there writes the old store the migration empties', () => {
    const main = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    const standalone = main.slice(main.indexOf("if (startMode.mode === 'standalone') {"), main.indexOf("if (startMode.mode === 'refused')"));
    expect(standalone).toMatch(/useHost\(atStraightFour \? memoryHost\(\) : browserHost\(window\)\)/);
    expect(main).toMatch(/const atStraightFour = document\.querySelector\('meta\[name="webverse-frame"\], meta\[name="webverse-import-frame"\]'\) !== null;/);
  });
});

describe('the host StraightFour is given', () => {
  it('is the one every store is asked of, once given; before that, the browser’s own', () => {
    const local = storage({ 'webverse:visitor-name': 'Ann' });
    const session = storage();
    useHost(browserHost({ local, session }));
    expect(hostStore('visitor')!.getItem('webverse:visitor-name')).toBe('Ann');
    hostSession('passes')!.setItem('webverse:sign-in:pending', 'x');
    expect(session.kept.get('webverse:sign-in:pending')).toBe('x');
    // Hosted: what the host keeps, never the browser's.
    const kept = storage();
    useHost({ mode: 'hosted', store: () => kept, session: () => undefined });
    hostStore('settings')!.setItem('webverse:planet-edit-bar:x', '[]');
    expect(kept.kept.get('webverse:planet-edit-bar:x')).toBe('[]');
    expect(local.kept.has('webverse:planet-edit-bar:x')).toBe(false);
    expect(hostSession('passes')).toBeUndefined();
    useHost(undefined);
  });
});

describe('StraightFour asks its host and never the browser', () => {
  const src = join(__dirname, '../../src');
  // Every StraightFour source file: all of the page's source but WebVerse's own (outer/) and the host modules
  // (host/), which are where the browser's storage is given, or proved refused at the start.
  const files = (readdirSync(src, { recursive: true }) as string[])
    .map((f) => f.split(sep).join('/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.startsWith('outer/') && !f.startsWith('host/'));
  it('reads every StraightFour source file', () => {
    expect(files).toContain('main.ts');
    expect(files).toContain('scene/placements/passFlow.ts');
    expect(files.length).toBeGreaterThan(100);
  });
  for (const file of files) {
    it(`${file} takes no storage from the window`, () => {
      const code = readFileSync(join(src, file), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join('\n');
      expect(code).not.toMatch(/\b(?:window|win|globalThis|self)\??\.(?:localStorage|sessionStorage|indexedDB)\b/);
    });
  }
  // The two files StraightFour starts from give it its host.
  for (const file of ['main.ts', 'boot/selfBootCore.ts']) {
    it(`${file} gives StraightFour its host before anything is kept`, () => {
      expect(readFileSync(join(src, file), 'utf8')).toMatch(/useHost\(/);
    });
  }
});
