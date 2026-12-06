// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the capability degradation registry. Pure data,
// no engine, no DOM: the registry aggregates skipped entities by feature into a
// plain-JSON report.
import { describe, expect, it } from 'vitest';
import {
  createCapabilityRegistry,
  emptyCapabilityReport,
  DEGRADE_TIER_REASONS,
  UNKNOWN_TYPE_REASON,
} from '../../src/capabilities/capabilityRegistry';

describe('capability registry aggregation (Story 2.5)', () => {
  it('an empty registry reports no gaps and zero counts', () => {
    const reg = createCapabilityRegistry();
    expect(reg.report()).toEqual({ gaps: [], degradedCount: 0, unknownCount: 0 });
  });

  it('aggregates entities of the same feature into one gap (count++, tags appended in order)', () => {
    const reg = createCapabilityRegistry();
    reg.register({ feature: 'terrain', kind: 'degraded', tag: 'a', reason: 'r' });
    reg.register({ feature: 'terrain', kind: 'degraded', tag: 'b', reason: 'r' });
    const report = reg.report();
    expect(report.gaps).toHaveLength(1);
    expect(report.gaps[0]).toMatchObject({ feature: 'terrain', kind: 'degraded', count: 2, tags: ['a', 'b'] });
    expect(report.degradedCount).toBe(2);
    expect(report.unknownCount).toBe(0);
  });

  it('lists distinct features in first-seen order and separates degraded vs unknown counts', () => {
    const reg = createCapabilityRegistry();
    reg.register({ feature: 'water', kind: 'degraded', tag: 'w', reason: 'r' });
    reg.register({ feature: 'hologram', kind: 'unknown', tag: 'h', reason: UNKNOWN_TYPE_REASON });
    reg.register({ feature: 'character', kind: 'degraded', tag: 'c', reason: 'r' });
    const report = reg.report();
    expect(report.gaps.map((g) => g.feature)).toEqual(['water', 'hologram', 'character']);
    expect(report.degradedCount).toBe(2); // water + character
    expect(report.unknownCount).toBe(1); // hologram
  });

  it('report() returns fresh objects — mutating a returned gap cannot corrupt the registry', () => {
    const reg = createCapabilityRegistry();
    reg.register({ feature: 'voxel', kind: 'degraded', tag: 'v', reason: 'r' });
    const first = reg.report();
    first.gaps[0]!.count = 999;
    first.gaps[0]!.tags.push('injected');
    const second = reg.report();
    expect(second.gaps[0]!.count).toBe(1);
    expect(second.gaps[0]!.tags).toEqual(['v']);
  });

  it('emptyCapabilityReport() is the no-world snapshot', () => {
    expect(emptyCapabilityReport()).toEqual({ gaps: [], degradedCount: 0, unknownCount: 0 });
  });
});

describe('the web degrade-tier profile (the 8 remaining types)', () => {
  it('DEGRADE_TIER_REASONS has exactly the 8 types still not built (html left when the 4.0 html entity landed)', () => {
    expect(Object.keys(DEGRADE_TIER_REASONS).sort()).toEqual(
      ['airplane', 'automobile', 'character', 'input', 'terrain', 'voxel'].sort(),
    );
  });

  it('every reason is a non-empty honest "not implemented … yet" string', () => {
    for (const reason of Object.values(DEGRADE_TIER_REASONS)) {
      expect(reason).toMatch(/not implemented on the web build yet/);
    }
  });
});
