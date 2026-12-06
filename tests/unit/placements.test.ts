// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Placements (client-hints profile `hints:placements`): a document that
// names a placements description gets the store's snapshot drawn as mesh
// entities beside its own; a document without one fetches nothing; a
// description the shell cannot trust offers nothing; an unknown prefab is
// skipped with a warning and the rest are drawn.

import { describe, expect, it } from 'vitest';
import type { VemlMeshEntity } from '../../src/veml/documentModel';
import {
  SHAPE_PREFABS,
  isShapeRef,
  loadPlacements,
  placementEntities,
  placementsFor,
  readPalette,
  readPlacementsDescription,
  readSnapshot,
} from '../../src/scene/placements/placements';

const DESC_URL = 'https://worlds.example/w/garden/placements.json';
const described = {
  format: 'placements/1',
  entities: 'https://wos.example/garden/entities',
  palette: 'https://wos.example/garden/palette',
  edit: { policy: 'owner', issuer: 'https://id.example/auth/v1', signIn: { clientId: 'shell-client' } },
  changes: { type: 'worldsync', address: 'wss://sync.example/', session: 'garden-changes' },
};
const snapshot = {
  world_seq: 41,
  placements: [
    { id: 'bench-1', prefab_ref: 'assets/bench.glb', transform: { position: { x: 1, y: 0, z: -2 }, rotation: { x: 0, y: 0.7071, z: 0, w: 0.7071 }, scale: { x: 2, y: 2, z: 2 } }, overrides: {}, seq: 40, wid: 'w1' },
    { id: 'lamp-1', prefab_ref: 'assets/lamp.glb', transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }, overrides: {}, seq: 41, wid: 'w2' },
  ],
  tombstones: [],
  tombstone_floor: 'none' as const,
  retention_floor: 'none' as const,
};
const palette = { world_seq: 41, prefabs: [{ ref: 'assets/bench.glb', label: 'Bench' }, { ref: 'assets/lamp.glb', label: 'Lamp', thumbnail: 'thumbs/lamp.png' }] };

const fetchFor = (answers: Record<string, unknown>) => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (!(url in answers)) return new Response('no', { status: 404 });
    return new Response(JSON.stringify(answers[url]), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, calls };
};

describe('reading a placements description', () => {
  it('takes the format it knows: the store, the palette, who may write, and the room changes are told in', () => {
    const r = readPlacementsDescription(described, DESC_URL);
    expect(r.description).toMatchObject({
      entities: 'https://wos.example/garden/entities',
      palette: 'https://wos.example/garden/palette',
      writeOrigin: 'https://wos.example',
      edit: { policy: 'owner', issuer: 'https://id.example/auth/v1', clientId: 'shell-client' },
      changes: { address: 'wss://sync.example/', session: 'garden-changes' },
    });
    expect(r.warnings).toEqual([]);
  });

  it('refuses a format it does not know, with a warning, and nothing is drawn', () => {
    const r = readPlacementsDescription({ ...described, format: 'placements/9' }, DESC_URL);
    expect(r.description).toBeNull();
    expect(r.warnings.map((w) => w.name)).toContain('veml:placements:unknown-format');
  });

  it('keeps the store on one https origin: a palette elsewhere, or a plain-http store off loopback, offers nothing', () => {
    expect(readPlacementsDescription({ ...described, palette: 'https://other.example/palette' }, DESC_URL).warnings.map((w) => w.name)).toContain('veml:placements:other-origin');
    expect(readPlacementsDescription({ ...described, entities: 'http://wos.example/garden/entities', palette: 'http://wos.example/garden/palette' }, DESC_URL).description).toBeNull();
    expect(readPlacementsDescription({ ...described, entities: 'http://127.0.0.1:8792/garden/entities', palette: 'http://127.0.0.1:8792/garden/palette' }, DESC_URL).description?.writeOrigin).toBe('http://127.0.0.1:8792');
  });

  it('resolves relative addresses against the description, and reads an edit without an issuer as no editing, with no warning', () => {
    const r = readPlacementsDescription({ format: 'placements/1', entities: '../store/garden/entities', edit: { policy: 'owner' } }, DESC_URL);
    expect(r.description?.entities).toBe('https://worlds.example/w/store/garden/entities');
    expect(r.description?.palette).toBeUndefined();
    expect(r.description?.edit).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });
});

describe('loading and drawing placements', () => {
  it('a document naming a description fetches it, the snapshot and the palette; one without it fetches nothing', async () => {
    const { fetchImpl, calls } = fetchFor({ [DESC_URL]: described, [described.entities]: snapshot, [described.palette]: palette });
    const none = await placementsFor({ hint: () => '', documentUrl: 'https://worlds.example/w/garden/index.veml', fetchImpl });
    expect(none).toBeNull();
    expect(calls).toEqual([]);
    const some = await placementsFor({ hint: (name) => (name === 'placements.src' ? 'placements.json' : ''), documentUrl: 'https://worlds.example/w/garden/index.veml', fetchImpl });
    expect(some?.snapshot.world_seq).toBe(41);
    expect(some?.palette.map((p) => p.ref)).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
    expect(calls).toEqual([DESC_URL, described.entities, described.palette]);
  });

  it('without a palette, the snapshot’s own references are the palette, unlabelled', async () => {
    const { fetchImpl } = fetchFor({ 'https://wos.example/garden/entities': snapshot });
    const r = await loadPlacements({ description: { entities: 'https://wos.example/garden/entities', writeOrigin: 'https://wos.example' }, fetchImpl });
    expect(r.palette.map((p) => p.ref).sort()).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
  });

  it('draws one mesh entity per placement at its transform, resolved against the palette’s address', () => {
    const { entities, warnings } = placementEntities(snapshot, palette.prefabs, 'https://wos.example/garden/palette');
    expect(warnings).toEqual([]);
    expect(entities).toHaveLength(2);
    const bench = entities[0]!;
    expect(bench).toMatchObject({ type: 'mesh', id: 'placement:bench-1', tag: 'bench-1', meshName: 'Bench' });
    expect((bench as VemlMeshEntity).meshResources[0]?.resolved).toBe('https://wos.example/garden/assets/bench.glb');
    expect(bench.transform).toMatchObject({ position: { x: 1, y: 0, z: -2 }, rotation: { x: 0, y: 0.7071, z: 0, w: 0.7071 }, scale: { x: 2, y: 2, z: 2 } });
  });

  it('skips a placement whose prefab the palette does not list, with a warning, and draws the rest', () => {
    const odd = { ...snapshot, placements: [...snapshot.placements, { ...snapshot.placements[0]!, id: 'ghost-1', prefab_ref: 'assets/ghost.glb' }] };
    const { entities, warnings } = placementEntities(odd, palette.prefabs, 'https://wos.example/garden/palette');
    expect(entities.map((e) => e.tag)).toEqual(['bench-1', 'lamp-1']);
    expect(warnings.map((w) => w.name)).toEqual(['veml:placements:unknown-prefab']);
    expect(warnings[0]?.path).toContain('ghost-1');
  });
});

// The language's own shapes as palette items: a reference `primitive:<shape>`
// names a VEML primitive, drawn in the colour its placement carries, and is
// never looked up in the palette.
describe('shapes as placements', () => {
  it('lists the eleven shapes as items, each named for what it is', () => {
    expect(SHAPE_PREFABS.map((p) => p.ref)).toEqual([
      'primitive:cube', 'primitive:sphere', 'primitive:capsule', 'primitive:cylinder', 'primitive:plane', 'primitive:torus',
      'primitive:cone', 'primitive:rectangular-pyramid', 'primitive:tetrahedron', 'primitive:prism', 'primitive:arch',
    ]);
    expect(SHAPE_PREFABS.map((p) => p.label)).toContain('Cube');
    expect(isShapeRef('primitive:cube')).toBe(true);
    expect(isShapeRef('assets/cube.glb')).toBe(false);
  });

  it('draws a shape placement as the primitive entity of that shape, in the colour its overrides carry', () => {
    const shaped = { ...snapshot, placements: [{ ...snapshot.placements[0]!, id: 'ball-1', prefab_ref: 'primitive:sphere', overrides: { color: '#ff8800' } }] };
    const { entities, warnings } = placementEntities(shaped, palette.prefabs, 'https://wos.example/garden/palette');
    expect(warnings).toEqual([]);
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({ type: 'spheremesh', id: 'placement:ball-1', tag: 'ball-1', color: '#ff8800' });
    expect(entities[0]!.transform).toMatchObject({ position: { x: 1, y: 0, z: -2 } });
  });

  it('a shape with no colour takes the shell’s grey; a shape the language does not have is skipped with a warning', () => {
    const odd = { ...snapshot, placements: [
      { ...snapshot.placements[0]!, id: 'box-1', prefab_ref: 'primitive:cube', overrides: {} },
      { ...snapshot.placements[0]!, id: 'blob-1', prefab_ref: 'primitive:blob', overrides: {} },
    ] };
    const { entities, warnings } = placementEntities(odd, [], 'https://wos.example/garden/palette');
    expect(entities.map((e) => e.tag)).toEqual(['box-1']);
    expect(entities[0]).toMatchObject({ type: 'cubemesh', color: '#9a9a9a' });
    expect(warnings.map((w) => w.name)).toEqual(['veml:placements:unknown-prefab']);
    expect(warnings[0]?.path).toContain('blob-1');
  });
});

// A palette entry's bindings (its sidecar's triggers) are read as data:
// kept with every field the shell knows, unknown fields kept but unused,
// and an entry that is not a binding dropped.
describe('the palette read', () => {
  it('keeps the bindings', () => {
    const palette = readPalette(
      {
        world_seq: 3,
        prefabs: [
          { ref: 'assets/door.glb', label: 'Door', thumbnail: 'assets/door.png', bindings: [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false, action: 'door', node: 'hinge', colour: 'red' }, { animate: 'play' }, 'click'] },
          { ref: 'assets/bench.glb' },
        ],
      },
      readSnapshot({}),
    );
    expect(palette[0]!.bindings).toEqual([{ on: 'click', animate: 'toggle', clip: 'Open', loop: false, action: 'door', node: 'hinge', colour: 'red' }]);
    expect(palette[1]!.bindings).toBeUndefined();
  });

  it('reads loop as a boolean and ignores one that is not', () => {
    const palette = readPalette({ prefabs: [{ ref: 'a.glb', bindings: [{ on: 'touch', animate: 'play', clip: 'Spin', loop: 'yes' }] }] }, readSnapshot({}));
    expect(palette[0]!.bindings).toEqual([{ on: 'touch', animate: 'play', clip: 'Spin' }]);
  });
});
