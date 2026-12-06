// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — memory-churn harness (NFR4, conformance C.21).
// Clause-keyed behavior asserts. `//` line comments ONLY (the Vite 8
// `/** clause */` block-comment trap). jsdom supplies DOMParser for parseVeml.
//
// This tier pins the TWO things that must be checked into the repo: the
// heap-plateau tolerance constant (shared, not a magic number — the
// navigation churn guard reuses it) and the representative world fixture (its composition is a
// REQUIREMENT, not a comment — a future edit that guts it into a trivial world
// reddens a clause here, not silently weakens the guard).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import type { VemlEntity } from '../../src/veml/documentModel';
import {
  CHURN_CYCLES,
  HEAP_PLATEAU_TOLERANCE,
  PLATEAU_BASELINE_CYCLE,
} from '../../tests/e2e/memoryChurn';

const BASE = 'https://worlds.example.com/demo/index.veml';

function parseChurnFixture() {
  const xml = readFileSync(
    join(process.cwd(), 'tests', 'fixtures', 'memory-churn.veml'),
    'utf8',
  );
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('churn fixture parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

// Flatten the (arbitrarily nested) entity tree into the set of declared types.
function collectTypes(entities: readonly VemlEntity[], into: Set<string>): Set<string> {
  for (const e of entities) {
    into.add(e.type);
    collectTypes(e.children, into);
  }
  return into;
}

describe('C.21 — memory-churn harness (NFR4)', () => {
  // C.21: the heap-plateau tolerance is a checked-in, shared constant — NOT an
  // inline magic number. A silent edit reddens here (and F.15 reuses it).
  it('C.21: the heap-plateau tolerance + cycle constants are checked in and sane', () => {
    expect(HEAP_PLATEAU_TOLERANCE).toBe(0.1); // within 10%
    expect(HEAP_PLATEAU_TOLERANCE).toBeGreaterThan(0);
    expect(HEAP_PLATEAU_TOLERANCE).toBeLessThan(1);
    // Churn well past warmup saturation, then
    // measure the plateau across a post-warmup window (baseline cycle 15,
    // final cycle 25) — not a pre-saturation cycle-2 baseline.
    expect(CHURN_CYCLES).toBe(25); // load/unload 25 times (past warmup saturation)
    expect(PLATEAU_BASELINE_CYCLE).toBe(15); // post-warmup-saturation baseline
    // The post-warmup baseline must sit AFTER the warmup ramp (well past
    // cycle 1) and BEFORE the final measured cycle, with real headroom between
    // them so the plateau is measured across a window, not adjacent samples.
    expect(PLATEAU_BASELINE_CYCLE).toBeGreaterThan(1);
    expect(CHURN_CYCLES).toBeGreaterThan(PLATEAU_BASELINE_CYCLE);
  });

  // C.21: the fixture must be REPRESENTATIVE — it has to exercise every
  // deterministic-disposal path, or the harness is a non-guard. Assert the
  // fixture declares one of each dispose-bearing type.
  it('C.21: the checked-in churn fixture exercises every disposal path', () => {
    const doc = parseChurnFixture();
    const types = collectTypes(doc.environment.entities, new Set<string>());

    // A primitive (mesh + StandardMaterial): the floor is a planemesh.
    const primitives = ['cubemesh', 'spheremesh', 'cylindermesh', 'planemesh'];
    expect(primitives.some((t) => types.has(t))).toBe(true);
    // A glb mesh (gltfChunk path: rootNode + meshes + materials + texture).
    expect(types.has('mesh')).toBe(true);
    // An audio entity (audioChunk Sound, disposed via disposers).
    expect(types.has('audio')).toBe(true);
    // A world-space canvas with text (DynamicTexture) + image (Texture) + button.
    expect(types.has('canvas')).toBe(true);
    expect(types.has('text')).toBe(true);
    expect(types.has('image')).toBe(true);
    expect(types.has('button')).toBe(true);
    // A light (disposed via disposers).
    expect(types.has('light')).toBe(true);
  });
});
