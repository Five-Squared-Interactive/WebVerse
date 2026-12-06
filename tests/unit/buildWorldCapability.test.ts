// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: buildWorld classifies every non-built entity into the
// capability registry (degraded / unknown), NEVER silently dropping the 9
// degrade-tier types, while the UI tier builds and is never a gap, and valid
// entities still build. jsdom supplies DOMParser for parseVeml; NullEngine for
// the scene. An injected capabilityRegistry is asserted directly.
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
  if (!r.ok) throw new Error('fixture parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

describe('buildWorld capability classification (Story 2.5 AC1)', () => {
  it('registers each of the 9 degrade-tier types as a degraded gap; valid entities still build', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const degradeTypes = Object.keys(DEGRADE_TIER_REASONS);
    const degradeXml = degradeTypes
      .map((t, i) => `<entity xsi:type="${t}" tag="d${i}"></entity>`)
      .join('');
    const doc = parse(`<veml><environment>
      <entity xsi:type="cubemesh" tag="ok"><color>red</color></entity>
      ${degradeXml}
    </environment></veml>`);
    const reg = createEntityRegistry();
    const caps = createCapabilityRegistry();
    await buildWorld(doc, w.scene, reg, { capabilityRegistry: caps });

    // The valid cube built; none of the degrade types entered the entity registry.
    expect(reg.count).toBe(1);
    expect(reg.findByTag('ok')).toBeDefined();

    const report = caps.report();
    expect(report.degradedCount).toBe(degradeTypes.length);
    expect(report.unknownCount).toBe(0);
    const features = report.gaps.map((g) => g.feature).sort();
    expect(features).toEqual([...degradeTypes].sort());
    for (const gap of report.gaps) {
      expect(gap.kind).toBe('degraded');
      expect(gap.reason).toBe(DEGRADE_TIER_REASONS[gap.feature]);
    }
    // Console surface: a warn per skipped degraded entity.
    expect(warn).toHaveBeenCalledTimes(degradeTypes.length);
    warn.mockRestore();
    w.dispose();
  });

  it('aggregates repeats of the same type (count 2, both tags in order)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="terrain" tag="t1"></entity>
      <entity xsi:type="terrain" tag="t2"></entity>
    </environment></veml>`);
    const caps = createCapabilityRegistry();
    await buildWorld(doc, w.scene, createEntityRegistry(), { capabilityRegistry: caps });
    const report = caps.report();
    expect(report.gaps).toHaveLength(1);
    expect(report.gaps[0]).toMatchObject({ feature: 'terrain', count: 2, tags: ['t1', 't2'] });
    warn.mockRestore();
    w.dispose();
  });

  it('a genuinely-unknown xsi:type registers kind:unknown', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="hologram" tag="h1"></entity>
    </environment></veml>`);
    const caps = createCapabilityRegistry();
    await buildWorld(doc, w.scene, createEntityRegistry(), { capabilityRegistry: caps });
    const report = caps.report();
    expect(report.unknownCount).toBe(1);
    expect(report.degradedCount).toBe(0);
    expect(report.gaps[0]).toMatchObject({ feature: 'hologram', kind: 'unknown', count: 1, tags: ['h1'] });
    warn.mockRestore();
    w.dispose();
  });

  it('the UI tier (text/image/canvas/button) is BUILT (Story 2.6), not a capability gap', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="text" tag="t" text="hi" font-size="24"></entity>
      <entity xsi:type="image" tag="i"></entity>
      <entity xsi:type="canvas" tag="c"></entity>
      <entity xsi:type="button" tag="b"></entity>
    </environment></veml>`);
    const caps = createCapabilityRegistry();
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { capabilityRegistry: caps });
    // These are BUILT, not skipped: all four register.
    expect(reg.count).toBe(4);
    // ...and they are supported, so they are NEVER a capability gap.
    expect(caps.report().gaps).toEqual([]);
    expect(caps.report().degradedCount).toBe(0);
    expect(caps.report().unknownCount).toBe(0);
    w.dispose();
  });

  it('an untagged degrade entity is still reported (tag falls back to (untagged))', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="terrain"></entity>
    </environment></veml>`);
    const caps = createCapabilityRegistry();
    await buildWorld(doc, w.scene, createEntityRegistry(), { capabilityRegistry: caps });
    expect(caps.report().gaps[0]).toMatchObject({ feature: 'terrain', count: 1, tags: ['(untagged)'] });
    warn.mockRestore();
    w.dispose();
  });

  it('a degrade entity nested under a built container is still reported', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="container" tag="grp">
        <entity xsi:type="voxel" tag="v-inner"></entity>
      </entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    const caps = createCapabilityRegistry();
    await buildWorld(doc, w.scene, reg, { capabilityRegistry: caps });
    expect(reg.findByTag('grp')).toBeDefined();
    expect(caps.report().gaps[0]).toMatchObject({ feature: 'voxel', tags: ['v-inner'] });
    warn.mockRestore();
    w.dispose();
  });
});
