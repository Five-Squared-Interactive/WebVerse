// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shell's 3D Tiles reader, for the subset the planet profile allows
 * (`specs/veml/profiles/planet.md`, Terrain): JSON tilesets and external
 * tilesets, `box` and `sphere` volumes, `REPLACE` refinement, and tiles
 * chosen by how large their geometric error would look on screen.
 */
import { describe, expect, it } from 'vitest';
import { createTileTree, tilesToLighten, tilesToRelease, type TileTree } from '../../src/scene/planet/tiles3d';
const BASE = 'https://tiles.example/p/terrain/';

/** A 2-level quadtree over a 1000 m square on the tileset's xy plane, z up, as one tileset and four external ones. */
function files(): Record<string, unknown> {
  const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
  const out: Record<string, unknown> = {
    'tileset.json': {
      asset: { version: '1.1' },
      geometricError: 200,
      root: {
        boundingVolume: { box: box(0, 0, 500) },
        geometricError: 100,
        refine: 'REPLACE',
        content: { uri: 'root.glb' },
        children: [0, 1, 2, 3].map((i) => ({
          boundingVolume: { box: box(i % 2 ? 250 : -250, i < 2 ? -250 : 250, 250) },
          geometricError: 10,
          content: { uri: `c${i}.json` },
        })),
      },
    },
  };
  for (let i = 0; i < 4; i++) {
    out[`c${i}.json`] = {
      asset: { version: '1.1' },
      geometricError: 10,
      root: { boundingVolume: { box: box(i % 2 ? 250 : -250, i < 2 ? -250 : 250, 250) }, geometricError: 0, refine: 'REPLACE', content: { uri: `c${i}.glb` } },
    };
  }
  return out;
}

function treeOf(f = files(), opts: { maxExternalDepth?: number } = {}): { tree: TileTree; fetched: string[] } {
  const fetched: string[] = [];
  const tree = createTileTree({
    url: BASE + 'tileset.json',
    fetchJson: async (url) => {
      fetched.push(url);
      const v = f[url.slice(BASE.length)];
      if (v === undefined) throw new Error('404 ' + url);
      return v;
    },
    ...opts,
  });
  return { tree, fetched };
}

/** A camera this far above the square's centre, with a 1000-pixel-high, 60° view. */
const camera = (height: number, x = 0, y = 0) => ({ position: [x, y, height] as [number, number, number], screenHeight: 1000, fovY: Math.PI / 3 });
const settle = async (tree: TileTree, cam: ReturnType<typeof camera>, ready: Set<string>) => {
  for (let i = 0; i < 10; i++) {
    const s = tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
    for (const u of s.request) ready.add(u);
    await tree.idle();
  }
  return tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
};

describe('choosing tiles by on-screen error', () => {
  it('shows only the root from far away, where its error is small on screen', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const s = await settle(tree, camera(100000), new Set());
    expect(s.show).toEqual([BASE + 'root.glb']);
  });

  it('passes down from a tile with no content of its own however far away it is, so a small far planet is drawn, not empty', async () => {
    // A planet's root holds no terrain, only its faces: seen from far, it drew nothing; zooming about the distance
    // where its error crossed the threshold, the planet went and came back.
    const f = files();
    delete (f['tileset.json'] as { root: { content?: unknown } }).root.content;
    const { tree } = treeOf(f);
    await tree.idle();
    for (const height of [100000, 30000, 5000]) {
      const s = await settle(tree, camera(height), new Set());
      expect(s.show.sort(), `${height} m away`).toEqual([0, 1, 2, 3].map((i) => BASE + `c${i}.glb`));
    }
  });

  it('refines to the children close up, fetching their external tilesets only then', async () => {
    const { tree, fetched } = treeOf();
    await tree.idle();
    await settle(tree, camera(100000), new Set());
    expect(fetched).toEqual([BASE + 'tileset.json']);
    const s = await settle(tree, camera(300), new Set([BASE + 'root.glb']));
    expect(s.show.sort()).toEqual([0, 1, 2, 3].map((i) => BASE + `c${i}.glb`));
    expect(fetched.length).toBe(5);
  });

  it('keeps the parent drawn until every child it refines to is ready (REPLACE)', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const ready = new Set([BASE + 'root.glb', BASE + 'c0.glb', BASE + 'c1.glb']);
    for (let i = 0; i < 5; i++) {
      tree.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u) });
      await tree.idle();
    }
    const s = tree.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u) });
    expect(s.show).toEqual([BASE + 'root.glb']);
    expect(s.request.sort()).toEqual([BASE + 'c2.glb', BASE + 'c3.glb']);
  });

  it('asks for the tiles nearest the camera first, whatever order the tileset lists them in', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const ready = new Set([BASE + 'root.glb']);
    const over3 = camera(30, 250, 250);
    for (let i = 0; i < 5; i++) {
      tree.select(over3, { maxScreenError: 16, ready: (u) => ready.has(u) });
      await tree.idle();
    }
    const s = tree.select(over3, { maxScreenError: 16, ready: (u) => ready.has(u) });
    expect(s.request[0]).toBe(BASE + 'c3.glb');
    expect(s.request.slice(1).sort()).toEqual([BASE + 'c0.glb', BASE + 'c1.glb', BASE + 'c2.glb']);
    expect(s.request[3]).toBe(BASE + 'c0.glb');
  });

  it('keeps the finer tiles drawn while a coarser one it now wants is not ready, so the view is never empty', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const children = [0, 1, 2, 3].map((i) => BASE + `c${i}.glb`);
    // Close up, every child is ready; then the camera rises past where the root would do, and the root is not loaded.
    await settle(tree, camera(300), new Set([BASE + 'root.glb', ...children]));
    const ready = new Set(children);
    const s = tree.select(camera(100000), { maxScreenError: 16, ready: (u) => ready.has(u) });
    expect(s.show.sort()).toEqual(children);
    expect(s.request).toEqual([BASE + 'root.glb']);
  });

  it('asks for a coarser level before a finer one, so that each refinement can complete', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const over3 = camera(30, 250, 250);
    for (let i = 0; i < 5; i++) {
      tree.select(over3, { maxScreenError: 16, ready: () => false });
      await tree.idle();
    }
    const s = tree.select(over3, { maxScreenError: 16, ready: () => false });
    expect(s.request.slice(0, 2)).toEqual([BASE + 'root.glb', BASE + 'c3.glb']);
  });

  it('below the levels asked coarsest first, asks first for the tile whose absence looks largest: the fine ones under the eye before coarse ones far off', async () => {
    // Root, four quarters, sixteen sixteenths, all in one tileset; the eye low over one corner.
    const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
    const quarter = (i: number, c: [number, number], h: number): [number, number] => [c[0] + (i % 2 ? h : -h), c[1] + (i < 2 ? -h : h)];
    const f: Record<string, unknown> = {
      'tileset.json': {
        asset: { version: '1.1' },
        geometricError: 200,
        root: {
          boundingVolume: { box: box(0, 0, 500) },
          geometricError: 100,
          refine: 'REPLACE',
          content: { uri: 'root.glb' },
          children: [0, 1, 2, 3].map((i) => {
            const c = quarter(i, [0, 0], 250);
            return {
              boundingVolume: { box: box(c[0], c[1], 250) },
              geometricError: 20,
              content: { uri: `q${i}.glb` },
              children: [0, 1, 2, 3].map((j) => {
                const s = quarter(j, c, 125);
                return { boundingVolume: { box: box(s[0], s[1], 125) }, geometricError: 0, content: { uri: `q${i}s${j}.glb` } };
              }),
            };
          }),
        },
      },
    };
    const { tree } = treeOf(f);
    await tree.idle();
    const eye = camera(30, 400, 400);
    const ask = (coarseFirstDepth?: number) => tree.select(eye, { maxScreenError: 16, ready: () => false, ...(coarseFirstDepth !== undefined ? { coarseFirstDepth } : {}) }).request;
    // Coarsest first throughout, as before: every quarter before any sixteenth.
    const before = ask();
    expect(before.indexOf(BASE + 'q0.glb')).toBeLessThan(before.indexOf(BASE + 'q3s3.glb'));
    // Coarsest first only for the root: the sixteenth under the eye comes before the far quarter, the root still first.
    const now = ask(0);
    expect(now[0]).toBe(BASE + 'root.glb');
    expect(now.indexOf(BASE + 'q3s3.glb')).toBeLessThan(now.indexOf(BASE + 'q0.glb'));
    expect(now.length).toBe(before.length);
    // Down to the quarters coarsest first: every quarter, the far one too, before any sixteenth however near.
    const quarters = ask(1);
    expect(quarters.indexOf(BASE + 'q0.glb')).toBeLessThan(quarters.indexOf(BASE + 'q3s3.glb'));
  });

  it('says whether a tile it has drawn would be wanted from where the eye is, whichever way it looks, and how far off it is', async () => {
    const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
    const quarter = (i: number, c: [number, number], h: number): [number, number] => [c[0] + (i % 2 ? h : -h), c[1] + (i < 2 ? -h : h)];
    const f: Record<string, unknown> = {
      'tileset.json': {
        asset: { version: '1.1' },
        geometricError: 200,
        root: {
          boundingVolume: { box: box(0, 0, 500) },
          geometricError: 100,
          refine: 'REPLACE',
          content: { uri: 'root.glb' },
          children: [0, 1, 2, 3].map((i) => {
            const c = quarter(i, [0, 0], 250);
            return {
              boundingVolume: { box: box(c[0], c[1], 250) },
              geometricError: 20,
              content: { uri: `q${i}.glb` },
              children: [0, 1, 2, 3].map((j) => {
                const s = quarter(j, c, 125);
                return { boundingVolume: { box: box(s[0], s[1], 125) }, geometricError: 0, content: { uri: `q${i}s${j}.glb` } };
              }),
            };
          }),
        },
      },
    };
    const { tree } = treeOf(f);
    await tree.idle();
    const low = camera(30, 400, 400);
    tree.select(low, { maxScreenError: 16, ready: () => false });
    // Looking away does not change it: a fine tile under the eye is wanted, looked at or not.
    const away = { ...low, forward: [0, 0, 1] as [number, number, number] };
    expect(tree.wantedFrom(BASE + 'q3s3.glb', away, 16)).toBe(true);
    expect(tree.wantedFrom(BASE + 'q3s3.glb', low, 16)).toBe(true);
    // From far off it is not; the root always is; a tile the tree never drew is not.
    expect(tree.wantedFrom(BASE + 'q3s3.glb', camera(5000, 400, 400), 16)).toBe(false);
    expect(tree.wantedFrom(BASE + 'root.glb', camera(5000, 400, 400), 16)).toBe(true);
    expect(tree.wantedFrom(BASE + 'nothing.glb', low, 16)).toBe(false);
    // How far off: nothing under the eye, more for the far corner.
    expect(tree.distanceTo(BASE + 'q3s3.glb', low.position)).toBeLessThan(tree.distanceTo(BASE + 'q0s0.glb', low.position));
    expect(tree.distanceTo(BASE + 'nothing.glb', low.position)).toBe(Infinity);
  });

  it('wants every child of a parent the eye is near enough to refine, the far ones of the four too, as the view wants them', async () => {
    // One parent and four children; the eye just near enough for the parent to refine, at its nearest corner.
    const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
    const quarter = (i: number, h: number): [number, number] => [i % 2 ? h : -h, i < 2 ? -h : h];
    const f: Record<string, unknown> = {
      'tileset.json': {
        asset: { version: '1.1' },
        geometricError: 200,
        root: {
          boundingVolume: { box: box(0, 0, 500) },
          geometricError: 20,
          refine: 'REPLACE',
          content: { uri: 'p.glb' },
          children: [0, 1, 2, 3].map((i) => {
            const c = quarter(i, 250);
            return { boundingVolume: { box: box(c[0], c[1], 250) }, geometricError: 0, content: { uri: `c${i}.glb` } };
          }),
        },
      },
    };
    const { tree } = treeOf(f);
    await tree.idle();
    // k = 1000 / (2 tan 30°) ≈ 866: the parent refines while 20 × 866 / d > 16, that is d < 1083 from it.
    const eye = camera(30, 1200, 1200);
    const s = tree.select(eye, { maxScreenError: 16, ready: () => false });
    expect(s.request).toContain(BASE + 'c0.glb');
    // The far child of the four, over 1,083 m off itself: the view wants it, so it is held.
    expect(tree.distanceTo(BASE + 'c0.glb', eye.position)).toBeGreaterThan(1083);
    expect(tree.wantedFrom(BASE + 'c0.glb', eye, 16)).toBe(true);
  });
});

describe('which read tiles are let go', () => {
  // A tile read and not drawn now: `wanted`, whether it would be drawn from where the eye is if it faced it.
  // `bytes`, what it holds on the GPU; `key`, its place in the tree (its parent's key is the key less its last part).
  const tile = (url: string, o: { wanted?: boolean; distance?: number; depth?: number; lastShown?: number; bytes?: number; key?: string } = {}) => ({
    url,
    wanted: o.wanted ?? false,
    distance: o.distance ?? 0,
    depth: o.depth ?? 9,
    lastShown: o.lastShown ?? 0,
    bytes: o.bytes ?? 1,
    key: o.key,
  });

  it('keeps every tile still wanted from where the eye is, however many: turning away and back lets none go', () => {
    // Turned away: a hundred and fifty fine tiles behind the eye, none drawn, all within range.
    const behind = Array.from({ length: 150 }, (_, i) => tile(`b${i}`, { wanted: true, distance: 100 + i }));
    expect(tilesToRelease(behind, { keep: 96, ceilingBytes: 1000 })).toEqual([]);
  });

  it('lets go of tiles no longer wanted from here, past what is kept, the finest first', () => {
    // Moved away: these are out of range now.
    const left = [tile('coarse', { depth: 5 }), tile('fine', { depth: 9 }), tile('finer', { depth: 10 })];
    expect(tilesToRelease(left, { keep: 1, ceilingBytes: 1000 })).toEqual(['finer', 'fine']);
    expect(tilesToRelease(left, { keep: 3, ceilingBytes: 1000 })).toEqual([]);
  });

  it('past the budget in bytes, lets go the furthest first until what is held is back under it, however few tiles that is', () => {
    const held = [tile('near', { wanted: true, distance: 10, bytes: 10 }), tile('far', { wanted: true, distance: 900, bytes: 50 }), tile('mid', { wanted: true, distance: 400, bytes: 30 })];
    expect(tilesToRelease(held, { keep: 0, ceilingBytes: 45 })).toEqual(['far']);
    expect(tilesToRelease(held, { keep: 0, ceilingBytes: 90 })).toEqual([]);
  });

  it('when the budget bites, a tile held for looking back whose parent is held goes first, the finest first: behind the eye the planet is one level coarser', () => {
    const held = [
      tile('parent', { wanted: true, distance: 500, bytes: 10, key: 'a/b', depth: 2 }),
      tile('child', { wanted: true, distance: 300, bytes: 40, key: 'a/b/c', depth: 3 }),
      tile('far', { wanted: true, distance: 900, bytes: 20, key: 'x', depth: 1 }),
    ];
    expect(tilesToRelease(held, { keep: 0, ceilingBytes: 35 })).toEqual(['child']);
  });

  it('a tile whose parent is not held is not let go for coarseness: that would leave a hole when the eye turns back', () => {
    const held = [tile('orphan', { wanted: true, distance: 300, bytes: 40, key: 'q/r', depth: 2 }), tile('far', { wanted: true, distance: 900, bytes: 20, key: 'x', depth: 1 })];
    expect(tilesToRelease(held, { keep: 0, ceilingBytes: 45 })).toEqual(['far']);
  });

  it('never lets go of a tile a held or drawn tile lies under: it is what shows while the finer one is fetched, and it costs little', () => {
    // Not wanted from here itself, past what is kept: still held, because a finer tile under it is.
    const chain = [tile('parent', { key: '/0/1', depth: 3 }), tile('child', { wanted: true, key: '/0/1/2', depth: 4 }), tile('stray', { key: '/5', depth: 2 })];
    expect(tilesToRelease(chain, { keep: 0, ceilingBytes: 1000 })).toEqual(['stray']);
    // Over the budget and the furthest of all: still held, because a tile drawn now lies under it.
    const under = [tile('coarse', { wanted: true, distance: 9000, bytes: 5, key: '/3', depth: 2 }), tile('fine', { wanted: true, distance: 100, bytes: 50, key: '/7/1', depth: 3 })];
    expect(tilesToRelease(under, { keep: 0, ceilingBytes: 20, heldKeys: new Set(['/3/0']) })).toEqual(['fine']);
  });

  it('says why it let each tile go: no longer wanted, coarser behind the eye, or furthest', () => {
    const held = [
      tile('gone', { key: '/9', depth: 2 }),
      tile('parent', { wanted: true, distance: 500, bytes: 10, key: '/0/1', depth: 3 }),
      tile('child', { wanted: true, distance: 300, bytes: 40, key: '/0/1/2', depth: 4 }),
      tile('far', { wanted: true, distance: 900, bytes: 30, key: '/4', depth: 2 }),
    ];
    const why: [string, string][] = [];
    tilesToRelease(held, { keep: 0, ceilingBytes: 15, onLetGo: (url, reason) => why.push([url, reason]) });
    expect(why).toEqual([['gone', 'unwanted'], ['child', 'coarser'], ['far', 'furthest']]);
  });

  it('is what the planet view lets go by: held against where the eye is, not where it looks, under its tier’s ceiling', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const view = readFileSync(join(__dirname, '../../src/scene/planet/planetView.ts'), 'utf8');
    const from = view.indexOf('const letGoOfTiles = () => {');
    const letGo = view.slice(from, view.indexOf('\n  };\n', from));
    expect(letGo).toMatch(/wantedFrom\(/);
    expect(letGo).toMatch(/distanceTo\(/);
    expect(letGo).toMatch(/tilesToRelease\(/);
    expect(letGo).not.toMatch(/tilesToLetGo\(/);
    // The eye it is held against carries no direction.
    expect(view).toMatch(/heldFrom = \{ tree, eye: \{ position, screenHeight: [^}]*fovY: camera\.fov \}, error: selectError \}/);
  });

  it('past the ceiling, lets go the furthest first, wanted or not, until it is back under', () => {
    const held = [tile('near', { wanted: true, distance: 10 }), tile('far', { wanted: true, distance: 900 }), tile('mid', { wanted: true, distance: 400 })];
    expect(tilesToRelease(held, { keep: 0, ceilingBytes: 1 })).toEqual(['far', 'mid']);
  });
});

describe('external tilesets', () => {
  it('refines through children a tileset carries itself, fetching only the external tilesets linked under them', async () => {
    // The root and four children with their content in one tileset; each child's four children are links to tilesets of their own.
    const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
    const quarter = (i: number, c: [number, number], h: number): [number, number] => [c[0] + (i % 2 ? h : -h), c[1] + (i < 2 ? -h : h)];
    const f: Record<string, unknown> = {
      'tileset.json': {
        asset: { version: '1.1' },
        geometricError: 200,
        root: {
          boundingVolume: { box: box(0, 0, 500) },
          geometricError: 100,
          refine: 'REPLACE',
          content: { uri: 'root.glb' },
          children: [0, 1, 2, 3].map((i) => {
            const c = quarter(i, [0, 0], 250);
            return {
              boundingVolume: { box: box(c[0], c[1], 250) },
              geometricError: 4,
              refine: 'REPLACE',
              content: { uri: `c${i}.glb` },
              children: [0, 1, 2, 3].map((j) => {
                const g = quarter(j, c, 125);
                return { boundingVolume: { box: box(g[0], g[1], 125) }, geometricError: 0.5, content: { uri: `g${i}${j}.json` } };
              }),
            };
          }),
        },
      },
    };
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        const g = quarter(j, quarter(i, [0, 0], 250), 125);
        f[`g${i}${j}.json`] = { asset: { version: '1.1' }, geometricError: 0.5, root: { boundingVolume: { box: box(g[0], g[1], 125) }, geometricError: 0, refine: 'REPLACE', content: { uri: `g${i}${j}.glb` } } };
      }
    const { tree, fetched } = treeOf(f);
    await tree.idle();
    // Close enough for the children: drawn from the one tileset, nothing more fetched.
    const near = await settle(tree, camera(300), new Set([BASE + 'root.glb']));
    expect(near.show.sort()).toEqual([0, 1, 2, 3].map((i) => BASE + `c${i}.glb`));
    expect(fetched).toEqual([BASE + 'tileset.json']);
    // Low over child 3: its children's tilesets are fetched, and only theirs.
    const low = await settle(tree, camera(30, 250, 250), new Set(near.show));
    expect(low.show.sort()).toEqual([BASE + 'c0.glb', BASE + 'c1.glb', BASE + 'c2.glb', ...[0, 1, 2, 3].map((j) => BASE + `g3${j}.glb`)].sort());
    expect(fetched.slice(1).sort()).toEqual([0, 1, 2, 3].map((j) => BASE + `g3${j}.json`));
  });

  it('keeps the parent drawn while an external tileset fails to arrive, and asks for it again until it does', async () => {
    const f = files();
    let clock = 0;
    let c2Asked = 0;
    const tree = createTileTree({
      url: BASE + 'tileset.json',
      fetchJson: async (url) => {
        // c2's tileset fails twice, as it does when its server is swamped.
        if (url.endsWith('c2.json') && ++c2Asked <= 2) throw new TypeError('Failed to fetch');
        return f[url.slice(BASE.length)];
      },
      now: () => clock,
    });
    await tree.idle();
    const ready = new Set([BASE + 'root.glb', BASE + 'c0.glb', BASE + 'c1.glb', BASE + 'c2.glb', BASE + 'c3.glb']);
    let s = await settle(tree, camera(300), ready);
    expect(c2Asked).toBe(1);
    expect(s.show).toEqual([BASE + 'root.glb']);
    // Asked again once its wait is over, failing again, and again after a longer one: then it arrives.
    for (let i = 0; i < 10 && c2Asked < 3; i++) {
      clock += 5_000;
      s = await settle(tree, camera(300), ready);
    }
    expect(c2Asked).toBe(3);
    expect(s.show.sort()).toEqual([0, 1, 2, 3].map((i) => BASE + `c${i}.glb`));
  });

  it('stops at a tileset already on the path, and past the depth limit, without failing the tree', async () => {
    const f = files();
    // c0 points back at the root tileset: a cycle.
    (f['c0.json'] as { root: { content: { uri: string } } }).root.content.uri = 'tileset.json';
    const { tree } = treeOf(f, { maxExternalDepth: 32 });
    await tree.idle();
    const s = await settle(tree, camera(300), new Set([BASE + 'root.glb', BASE + 'c1.glb', BASE + 'c2.glb', BASE + 'c3.glb']));
    expect(tree.warnings()).toContain('veml:planet:tileset-cycle');
    expect(s.show).toContain(BASE + 'root.glb');
  });

  it('warns and skips a region volume and an ADD tile is refined as REPLACE', async () => {
    const f = files();
    const root = (f['tileset.json'] as { root: { refine: string; children: { boundingVolume: object }[] } }).root;
    root.refine = 'ADD';
    root.children[3]!.boundingVolume = { region: [0, 0, 1, 1, 0, 10] };
    const { tree } = treeOf(f);
    await tree.idle();
    expect(tree.warnings()).toContain('veml:planet:refine-add');
    expect(tree.warnings()).toContain('veml:planet:region-volume');
  });
});

describe('another tree’s tiles standing in', () => {
  /** The same quadtree served at a second place, as a host serves one planet in a second style. */
  const OTHER = 'https://tiles.example/q/terrain/';
  /** The second tree; its child tilesets, with `held`, arrive only once it resolves. */
  const otherTree = (held?: Promise<void>) => {
    const f = files();
    return createTileTree({
      url: OTHER + 'tileset.json',
      fetchJson: async (url) => {
        if (held && !url.endsWith('/tileset.json')) await held;
        const v = f[url.slice(OTHER.length)];
        if (v === undefined) throw new Error('404 ' + url);
        return v;
      },
    });
  };

  it('names each tile by its place in the tree, the same in two trees of one shape', async () => {
    const { tree } = treeOf();
    const other = otherTree();
    await settle(tree, camera(300), new Set());
    await settle(other, camera(300), new Set());
    expect(tree.keyOf(BASE + 'c2.glb')).toBeDefined();
    expect(tree.keyOf(BASE + 'c2.glb')).toBe(other.keyOf(OTHER + 'c2.glb'));
    expect(tree.keyOf(BASE + 'c2.glb')).not.toBe(tree.keyOf(BASE + 'c1.glb'));
    expect(tree.keyOf(BASE + 'root.glb')).not.toBe(tree.keyOf(BASE + 'c1.glb'));
    expect(tree.keyOf(BASE + 'nothing.glb')).toBeUndefined();
  });

  it('draws the old tiles in place of its own, from before its tileset arrives, until each of its own is ready, while asking for them', async () => {
    const { tree } = treeOf();
    const children = [0, 1, 2, 3].map((i) => BASE + `c${i}.glb`);
    const drawn = await settle(tree, camera(300), new Set([BASE + 'root.glb', ...children]));
    expect(drawn.ready).toBe(true);
    const stand = standOf(tree, drawn.show);

    const other = otherTree();
    // Before its tileset arrives, the old tiles under its root stand in for it.
    const first = other.select(camera(300), { maxScreenError: 16, ready: () => false, stand });
    expect(first.ready).toBe(true);
    expect(first.show.sort()).toEqual(children);
    // With nothing standing in, it has nothing to draw.
    expect(otherTree().select(camera(300), { maxScreenError: 16, ready: () => false }).ready).toBe(false);
    const ready = new Set<string>();
    let s = other.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u), stand });
    for (let i = 0; i < 5; i++) {
      await other.idle();
      s = other.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u), stand });
    }
    expect(s.ready).toBe(true);
    expect(s.show.sort()).toEqual(children);
    expect(s.request.sort()).toEqual([0, 1, 2, 3].map((i) => OTHER + `c${i}.glb`));
    // One of its own arrives and takes its place; the rest still stand in.
    ready.add(OTHER + 'c1.glb');
    s = other.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u), stand });
    expect(s.show.sort()).toEqual([BASE + 'c0.glb', BASE + 'c2.glb', BASE + 'c3.glb', OTHER + 'c1.glb']);
    expect(s.request).not.toContain(OTHER + 'c1.glb');
  });

  it('never draws a coarse new tile over finer old ones while the tilesets under it are on their way', async () => {
    const { tree } = treeOf();
    const children = [0, 1, 2, 3].map((i) => BASE + `c${i}.glb`);
    const stand = standOf(tree, (await settle(tree, camera(300), new Set([BASE + 'root.glb', ...children]))).show);
    let letThrough: () => void = () => {};
    const other = otherTree(new Promise<void>((r) => (letThrough = r)));
    // Its root tile has arrived; the tilesets of its children have not.
    const ready = new Set([OTHER + 'root.glb']);
    let s = other.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u), stand });
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 0));
      s = other.select(camera(300), { maxScreenError: 16, ready: (u) => ready.has(u), stand });
    }
    expect(s.show.sort()).toEqual(children);
    letThrough();
    await other.idle();
  });
});

/** What stands in for a tile of a tree of `tree`'s shape, from what `tree` drew: its tile at the place, or its tiles under it. */
function standOf(tree: TileTree, shown: string[]): (key: string) => string[] | undefined {
  const byKey = new Map(shown.map((u) => [tree.keyOf(u)!, u]));
  return (key) => {
    const at = byKey.get(key);
    if (at) return [at];
    const under = [...byKey].filter(([k]) => k.startsWith(`${key}/`)).map(([, u]) => u);
    return under.length > 0 ? under : undefined;
  };
}

describe('the terrain the eye does not see', () => {
  /** A 3-level quadtree over a 4000 m square: a root, four 2000 m quarters (error 30), sixteen 1000 m leaves. */
  const deep = (): Record<string, unknown> => {
    const box = (cx: number, cy: number, h: number) => [cx, cy, 0, h, 0, 0, 0, h, 0, 0, 0, 10];
    const quarters = [0, 1, 2, 3].map((i) => {
      const qx = i % 2 ? 1000 : -1000, qy = i < 2 ? -1000 : 1000;
      return {
        boundingVolume: { box: box(qx, qy, 1000) },
        geometricError: 30,
        content: { uri: `q${i}.glb` },
        children: [0, 1, 2, 3].map((j) => ({ boundingVolume: { box: box(qx + (j % 2 ? 500 : -500), qy + (j < 2 ? -500 : 500), 500) }, geometricError: 0, content: { uri: `q${i}l${j}.glb` } })),
      };
    });
    return { 'tileset.json': { asset: { version: '1.1' }, geometricError: 400, root: { boundingVolume: { box: box(0, 0, 2000) }, geometricError: 400, refine: 'REPLACE', content: { uri: 'root.glb' }, children: quarters } } };
  };
  const settleAll = async (tree: TileTree, cam: Parameters<TileTree['select']>[0]) => {
    const ready = new Set<string>();
    const asked = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const s = tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
      for (const u of s.request) {
        asked.add(u);
        ready.add(u);
      }
      await tree.idle();
    }
    return { asked, s: tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) }) };
  };
  const leaves = (urls: Iterable<string>) => [...urls].filter((u) => /q\dl\d/.test(u)).map((u) => u.slice(BASE.length)).sort();

  it('fetches what lies behind the eye coarser than what is in front of it, a parent’s children as one, and keeps those that wait for the rest', async () => {
    // Every tile all round the eye came at full detail, what it faced or not: a thousand tiles to arrive anywhere.
    const forward: [number, number, number] = [0.98, 0, -0.2];
    const cam = { position: [0, 0, 300] as [number, number, number], screenHeight: 1000, fovY: Math.PI / 3, forward, aspect: 1 };
    const { tree } = treeOf(deep());
    const { asked, s } = await settleAll(tree, cam);
    // In front (east, x > 0): the leaves. Behind (west): the quarters stand, coarser.
    expect(leaves(asked).every((u) => u.startsWith('q1') || u.startsWith('q3'))).toBe(true);
    expect(leaves(asked).length).toBeGreaterThan(0);
    expect(s.show).toContain(BASE + 'q0.glb');
    expect(s.show).toContain(BASE + 'q2.glb');
    // Without a direction, every way at full detail, as before.
    const { tree: all } = treeOf(deep());
    const { asked: everything } = await settleAll(all, { position: [0, 0, 300], screenHeight: 1000, fovY: Math.PI / 3 });
    expect(leaves(everything).length).toBe(16);
    // Siblings come as one, since their parent gives way only to all of them: the four quarters lead, before any leaf.
    const { tree: fresh } = treeOf(deep());
    await fresh.idle();
    let first = fresh.select(cam, { maxScreenError: 16, ready: () => false });
    await fresh.idle();
    first = fresh.select(cam, { maxScreenError: 16, ready: (u) => u === BASE + 'root.glb' });
    await fresh.idle();
    first = fresh.select(cam, { maxScreenError: 16, ready: (u) => u === BASE + 'root.glb' });
    expect(first.request.slice(0, 4).map((u) => u.slice(BASE.length)).sort()).toEqual(['q0.glb', 'q1.glb', 'q2.glb', 'q3.glb']);
  });
});

describe('tiles that wait for the tiles beside them', () => {
  it('names the ready children of a tile not all of whose children are ready, so none is let go before it is drawn', async () => {
    const { tree } = treeOf();
    await tree.idle();
    const ready = new Set([BASE + 'root.glb', BASE + 'c0.glb']);
    const close = camera(30, 0, 0);
    for (let i = 0; i < 4; i++) {
      tree.select(close, { maxScreenError: 16, ready: (u) => ready.has(u) });
      await tree.idle();
    }
    const s = tree.select(close, { maxScreenError: 16, ready: (u) => ready.has(u) });
    expect(s.show).toEqual([BASE + 'root.glb']);
    expect(s.waiting).toEqual([BASE + 'c0.glb']);
  });
});

describe('the tiles let go of', () => {
  it('are the finest first, then those shown longest ago: the coarse ones every view near here needs again are kept', async () => {
    // Replaced early by finer ones, the coarse tiles were the longest unshown and went first, and the eye rising again
    // fetched them again: a fifth of a descent's requests.
    const { tilesToLetGo } = await import('../../src/scene/planet/tiles3d');
    const idle = [
      { url: 'coarse-old', depth: 2, lastShown: 1 },
      { url: 'fine-new', depth: 7, lastShown: 90 },
      { url: 'fine-old', depth: 7, lastShown: 10 },
      { url: 'mid', depth: 4, lastShown: 5 },
    ];
    expect(tilesToLetGo(idle, 2)).toEqual(['fine-old', 'fine-new']);
    expect(tilesToLetGo(idle, 3)).toEqual(['fine-old', 'fine-new', 'mid']);
    expect(tilesToLetGo(idle, 0)).toEqual([]);
  });
});

describe('the terrain still wanted in view', () => {
  it('counts the tiles in view the eye is still waiting for, and none once they are all in', async () => {
    const forward: [number, number, number] = [1, 0, 0];
    const cam = { position: [-1500, 0, 300] as [number, number, number], screenHeight: 1000, fovY: Math.PI / 3, forward, aspect: 1 };
    const { tree } = treeOf();
    await tree.idle();
    const ready = new Set<string>();
    let s = tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
    await tree.idle();
    s = tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
    expect(s.wantedInView).toBeGreaterThan(0);
    for (let i = 0; i < 6; i++) {
      for (const u of s.request) ready.add(u);
      await tree.idle();
      s = tree.select(cam, { maxScreenError: 16, ready: (u) => ready.has(u) });
    }
    expect(s.wantedInView).toBe(0);
  });
});

describe('which held tiles keep their vertices in the page', () => {
  const t = (url: string, distance: number, lean = false, shown = true) => ({ url, distance, lean, shown });
  const RULE = { dropBeyondM: 2000, restoreWithinM: 400, maxRestore: 2 };

  it('drops the page’s copy of a tile past the far distance, and fetches one dropped again when it is drawn within the near one', () => {
    const tiles = [t('near', 100), t('middle', 1500), t('far', 5000), t('back', 300, true), t('still-far', 1500, true)];
    expect(tilesToLighten(tiles, RULE)).toEqual({ drop: ['far'], restore: ['back'] });
  });

  it('between the two distances leaves each tile as it is, so one at the edge is not dropped and fetched over and over', () => {
    const edge = [t('kept', 1999), t('dropped', 401, true)];
    expect(tilesToLighten(edge, RULE)).toEqual({ drop: [], restore: [] });
  });

  it('fetches again only tiles drawn now, the nearest first and a few at a time: a walk across the line is not a wave of fetches', () => {
    const near = [t('hidden', 50, true, false), t('c', 300, true), t('a', 100, true), t('b', 200, true)];
    expect(tilesToLighten(near, RULE).restore).toEqual(['a', 'b']);
  });

  it('never drops a tile within the near reach, and fetches every one there without its copy at once, drawn or not', () => {
    const n = (url: string, distance: number, lean: boolean, shown = true) => ({ ...t(url, distance, lean, shown), near: true });
    // Measured far (a stale distance, say), but under the feet: kept.
    expect(tilesToLighten([n('under', 5000, false)], RULE).drop).toEqual([]);
    // Every near one without its copy, past the few-at-a-time cap and whether drawn or not, then the drawn ones as before.
    const tiles = [n('n1', 3000, true), n('n2', 10, true, false), n('n3', 20, true), t('a', 100, true), t('b', 200, true)];
    expect(tilesToLighten(tiles, RULE).restore).toEqual(['n2', 'n3', 'n1', 'a', 'b']);
  });
});
