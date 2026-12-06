// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Styles (client-hints profile, a palette entry's `styles` and
// `hints:placements`' `style`): an item may come in several looks, each a
// model of its own, named by whoever added it. Each visitor draws the style
// they choose, or the world's; an item without that style draws its own
// `ref`; and a placement names the item, never a style's model.

import { describe, expect, it } from 'vitest';
import type { VemlMeshEntity } from '../../src/veml/documentModel';
import { modelOf, placementEntities, readPalette, styleOf } from '../../src/scene/placements/placements';
import { HINT_DEFAULTS, HINT_SPECS } from '../../src/veml/clientHintsVocabulary';

const BENCH = { ref: 'library/bench.mid.glb', label: 'Bench', styles: { basic: 'library/bench.basic.glb', mid: 'library/bench.mid.glb', ultra: 'library/bench.ultra.glb' } };
const snapshot = { world_seq: 3, placements: [{ id: 'b1', prefab_ref: 'library/bench.mid.glb', transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }, overrides: {}, seq: 3, wid: 'w' }], tombstones: [], tombstone_floor: 0, retention_floor: 0 };
const BASE = 'https://wos.example/garden/palette';

describe('a palette item in styles', () => {
  it('reads styles, keeping only style names with a model', () => {
    const odd = { 'Not A Name': 'library/x.glb', ['a'.repeat(33)]: 'library/long.glb', 'under_score': 'library/u.glb', empty: '', basic: 7, 'hand-made': 'library/bench.hand.glb' };
    const [p] = readPalette({ prefabs: [{ ...BENCH, styles: { mid: BENCH.styles.mid, ultra: BENCH.styles.ultra, ...odd } }] }, snapshot as never);
    expect(p!.styles).toEqual({ mid: 'library/bench.mid.glb', ultra: 'library/bench.ultra.glb', 'hand-made': 'library/bench.hand.glb' });
    expect(readPalette({ prefabs: [{ ref: 'assets/pond.glb' }] }, snapshot as never)[0]!.styles).toBeUndefined();
    expect(readPalette({ prefabs: [{ ref: 'assets/pond.glb', styles: 'basic' }] }, snapshot as never)[0]!.styles).toBeUndefined();
  });

  it('draws the style asked for; an item without it, or without styles, draws its own ref', () => {
    expect(modelOf(BENCH, 'basic')).toBe('library/bench.basic.glb');
    expect(modelOf(BENCH, 'ultra')).toBe('library/bench.ultra.glb');
    expect(modelOf(BENCH, 'neon')).toBe('library/bench.mid.glb');
    // A style named like something every object has is still only the item's own.
    expect(modelOf(BENCH, 'constructor')).toBe('library/bench.mid.glb');
    expect(modelOf(readPalette({ prefabs: [BENCH] }, { placements: [] } as never)[0]!, 'constructor')).toBe('library/bench.mid.glb');
    expect(modelOf({ ref: 'r.glb', styles: { basic: 'b.glb' } }, 'ultra')).toBe('r.glb');
    expect(modelOf({ ref: 'r.glb' }, 'basic')).toBe('r.glb');
    expect(modelOf(BENCH, undefined)).toBe('library/bench.mid.glb');
  });

  it('a placement names the item, and is drawn in the visitor’s style', () => {
    const basic = placementEntities(snapshot as never, [BENCH], BASE, 'basic').entities[0] as VemlMeshEntity;
    expect(basic.meshResources[0]!.resolved).toBe('https://wos.example/garden/library/bench.basic.glb');
    const ultra = placementEntities(snapshot as never, [BENCH], BASE, 'ultra').entities[0] as VemlMeshEntity;
    expect(ultra.meshResources[0]!.resolved).toBe('https://wos.example/garden/library/bench.ultra.glb');
    expect(ultra.tag).toBe('b1');
    // The entity's own reference stays the placement's, whatever style it is drawn in.
    expect(basic.meshResources[0]!.raw).toBe('library/bench.mid.glb');
    expect(ultra.meshResources[0]!.raw).toBe('library/bench.mid.glb');
    // A style the item lacks draws its ref.
    const none = placementEntities(snapshot as never, [BENCH], BASE, 'neon').entities[0] as VemlMeshEntity;
    expect(none.meshResources[0]!.resolved).toBe('https://wos.example/garden/library/bench.mid.glb');
  });
});

describe('which style a visitor draws', () => {
  it('their own choice first, then the world’s; auto and anything not a style name are ignored', () => {
    expect(styleOf('basic', 'ultra')).toBe('basic');
    expect(styleOf('auto', 'ultra')).toBe('ultra');
    expect(styleOf(undefined, 'ultra')).toBe('ultra');
    expect(styleOf('auto', 'auto')).toBeUndefined();
    expect(styleOf(undefined, null)).toBeUndefined();
    expect(styleOf('Not A Name', 'mid')).toBe('mid');
    expect(styleOf('auto', 'not a name')).toBeUndefined();
    expect(styleOf('hand-made', undefined)).toBe('hand-made');
  });

  it('a world says its default with placements.style', () => {
    expect((HINT_SPECS as Record<string, unknown>)['placements.style']).toEqual({ kind: 'text' });
    expect((HINT_DEFAULTS as Record<string, string>)['placements.style']).toBe('auto');
    expect((HINT_SPECS as Record<string, unknown>)['placements.detail']).toBeUndefined();
  });
});
