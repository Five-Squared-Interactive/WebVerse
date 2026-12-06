// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — web capability profile, keyed to conformance clauses
// D.1-D.4 (§D, the per-entity-type dispatch). A degrade-tier entity parses,
// registers a gap and is skipped while the world still loads; the report
// lists every degraded feature, so nothing is dropped silently.
//
// Registered deviations — the D.2
// per-type capability rows and the D.3 unknown-kind row are EXPECTED behavior,
// asserted as such, never failures.
//
// (// comments only — Vite 8/rolldown terminates block comments on clause-id
// patterns; the environment pragma above contains no clause pattern.)
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import {
  createCapabilityRegistry,
  DEGRADE_TIER_REASONS,
} from '../../src/capabilities/capabilityRegistry';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}
function parse(xml: string) {
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('parse failed');
  return r;
}

describe('D.1 deny-by-default degradation model (FR5)', () => {
  it('D.1 a degraded (known) type parses, registers a gap, is skipped; the world still renders siblings', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = parse(`<veml><environment>
      <entity xsi:type="terrain" tag="ground"></entity>
      <entity xsi:type="cubemesh" tag="ok"><color>red</color></entity>
    </environment></veml>`);
    // It parsed into a full typed shape with NO parse warning (degraded, not unknown).
    expect(r.report.warnings.some((wn) => wn.kind === 'unknown-entity-type')).toBe(false);
    const reg = createEntityRegistry();
    const caps = createCapabilityRegistry();
    await buildWorld(r.document, w.scene, reg, { capabilityRegistry: caps });
    // World still loaded: the sibling cube built; terrain was skipped, not built.
    expect(reg.findByTag('ok')).toBeDefined();
    expect(reg.findByTag('ground')).toBeUndefined();
    const report = caps.report();
    expect(report.gaps[0]).toMatchObject({ feature: 'terrain', kind: 'degraded', count: 1, tags: ['ground'] });
    warn.mockRestore();
    w.dispose();
  });
});

describe('D.2 the web degrade set (the 9 types Unity builds natively)', () => {
  it.each(Object.keys(DEGRADE_TIER_REASONS))(
    'D.2 %s degrades: parses, registers a degraded gap, is not built',
    async (type) => {
      const w = makeScene();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const r = parse(`<veml><environment>
        <entity xsi:type="${type}" tag="x"></entity>
      </environment></veml>`);
      const reg = createEntityRegistry();
      const caps = createCapabilityRegistry();
      await buildWorld(r.document, w.scene, reg, { capabilityRegistry: caps });
      expect(reg.count).toBe(0); // not built (no native web subsystem)
      const report = caps.report();
      expect(report.degradedCount).toBe(1);
      expect(report.gaps[0]).toMatchObject({ feature: type, kind: 'degraded' });
      warn.mockRestore();
      w.dispose();
    },
  );
});

describe('D.3 known-degraded vs genuinely-unknown are distinct report kinds', () => {
  it('D.3 an unknown xsi:type is a parse warning (2.2) AND a kind:unknown capability gap', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = parse(`<veml><environment>
      <entity xsi:type="hologram" tag="h"></entity>
    </environment></veml>`);
    // Source (a): the parser emits an unknown-entity-type warning (A.8).
    expect(r.report.warnings.some((wn) => wn.kind === 'unknown-entity-type' && wn.name === 'hologram')).toBe(true);
    // Source (b): the capability registry surfaces it as kind:'unknown'.
    const caps = createCapabilityRegistry();
    await buildWorld(r.document, w.scene, createEntityRegistry(), { capabilityRegistry: caps });
    const report = caps.report();
    expect(report.unknownCount).toBe(1);
    expect(report.degradedCount).toBe(0);
    expect(report.gaps[0]).toMatchObject({ feature: 'hologram', kind: 'unknown' });
    warn.mockRestore();
    w.dispose();
  });
});

describe('D.4 the capability report is programmatically reachable (Story 4.1 surface)', () => {
  it('D.4 a mixed world reports every degraded + unknown feature with counts, nothing dropped silently', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = parse(`<veml><environment>
      <entity xsi:type="planemesh" tag="floor"><color>green</color></entity>
      <entity xsi:type="terrain" tag="t1"></entity>
      <entity xsi:type="terrain" tag="t2"></entity>
      <entity xsi:type="water" tag="w1"></entity>
      <entity xsi:type="hologram" tag="u1"></entity>
    </environment></veml>`);
    const caps = createCapabilityRegistry();
    await buildWorld(r.document, w.scene, createEntityRegistry(), { capabilityRegistry: caps });
    const report = caps.report();
    // 2 degraded entities (terrain×2), 1 unknown — counts match the fixture. The
    // water entity is not a gap: it maps onto the water profile and is built.
    expect(report.degradedCount).toBe(2);
    expect(report.unknownCount).toBe(1);
    expect(report.gaps.map((g) => `${g.feature}:${g.count}`)).toEqual(['terrain:2', 'hologram:1']);
    warn.mockRestore();
    w.dispose();
  });
});
