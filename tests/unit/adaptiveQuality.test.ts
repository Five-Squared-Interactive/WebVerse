// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Quality that follows how the device copes, on Auto.
 *
 *  1  After arrival, a world drawn slowly for five seconds (under 30 frames a
 *     second at the median) steps the tier down one, and again after it has
 *     settled, as far as low.
 *  2  Load hitches, frames while the page is hidden, the first seconds after
 *     arrival and the seconds after a step are not counted.
 *  3  A tier steps up only after a long run of good frames, never past the
 *     tier it may reach, and never again once a step up has had to be taken
 *     back: it does not swing.
 *  4  A tier the visitor chose is never changed; choosing Auto again forgets
 *     what Auto learned.
 *  5  Auto starts where it settled on this device last time, and a device
 *     whose graphics card is not known to be its own may climb no further than
 *     high.
 */
import { describe, expect, it } from 'vitest';
import { createAdaptiveQuality, createGovernor, logJudgements, ADAPT } from '../../src/settings/adaptiveQuality';
import type { QualityTier } from '../../src/settings/quality';

/** Feeds frames of `ms` each for `seconds`, from `at`; returns the steps taken and the time reached. */
function run(g: { frame(dt: number, now: number, visible: boolean): 'down' | 'up' | null }, at: number, seconds: number, ms: number, visible = true) {
  const steps: string[] = [];
  let now = at;
  while (now < at + seconds * 1000) {
    now += ms;
    const s = g.frame(ms, now, visible);
    if (s) steps.push(s);
  }
  return { steps, now };
}

describe('stepping down (test 1)', () => {
  it('a slow world steps down one tier at a time, settling between, to low and no further', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    // 25 frames a second.
    const r = run(g, 0, 40, 40);
    expect(r.steps).toEqual(['down', 'down']);
    expect(g.tier()).toBe('low');
  });

  it('a world drawn at 40 frames a second is left alone', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    expect(run(g, 0, 60, 25).steps).toEqual([]);
    expect(g.tier()).toBe('high');
  });
});

describe('what is not counted (test 2)', () => {
  it('nothing before arrival, nor in the seconds just after it', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    expect(run(g, 0, 20, 40).steps).toEqual([]);
    g.arrived(20_000);
    // Slow only for the grace and a little more: not five counted seconds.
    expect(run(g, 20_000, (ADAPT.graceMs + 3000) / 1000, 40).steps).toEqual([]);
    expect(g.tier()).toBe('high');
  });

  it('hitches and hidden frames are not slowness', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    let now = 0;
    const steps: string[] = [];
    for (let i = 0; i < 2000; i++) {
      // Smooth frames, with a load hitch of a second every so often.
      const dt = i % 50 === 0 ? 1000 : 16;
      now += dt;
      const s = g.frame(dt, now, true);
      if (s) steps.push(s);
    }
    expect(steps).toEqual([]);
    // A hidden page's frames, however slow, count for nothing.
    expect(run(g, now, 30, 500, false).steps).toEqual([]);
    expect(g.tier()).toBe('high');
  });
});

describe('stepping up (test 3)', () => {
  it('only after a long run of good frames, and not past what it may reach', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    // Slow until the step down has settled: down at 8 s (3 s grace, 5 s judged), settled at 11 s.
    let r = run(g, 0, 11, 40);
    expect(r.steps).toEqual(['down']);
    // Smooth again, but not for long.
    r = run(g, r.now, 30, 16);
    expect(r.steps).toEqual([]);
    r = run(g, r.now, ADAPT.upAfterMs / 1000 + 10, 16);
    expect(r.steps).toEqual(['up']);
    expect(g.tier()).toBe('high');
    // At its ceiling, good frames take it no higher.
    expect(run(g, r.now, 200, 16).steps).toEqual([]);
  });

  it('once a step up has had to be taken back, it stays down', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    // Slow until the step down has settled: down at 8 s (3 s grace, 5 s judged), settled at 11 s.
    let r = run(g, 0, 11, 40);
    r = run(g, r.now, ADAPT.upAfterMs / 1000 + 10, 16);
    expect(r.steps).toEqual(['up']);
    // Slow again, long enough for one step down and not two.
    r = run(g, r.now, 9, 40);
    expect(r.steps).toEqual(['down']);
    expect(run(g, r.now, 300, 16).steps).toEqual([]);
    expect(g.tier()).toBe('medium');
  });
});

function memoryStore() {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k), m };
}

describe('the visitor’s own choice (test 4)', () => {
  it('a chosen tier is never changed, and choosing Auto again forgets what it learned', () => {
    let chosen: QualityTier | 'auto' = 'ultra';
    const store = memoryStore();
    const q = createAdaptiveQuality({ chosen: () => chosen, device: { touch: false, renderer: 'ampere', memoryGB: 8, cores: 16 }, store });
    q.arrived(0);
    run(q, 0, 30, 40);
    expect(q.tier()).toBe('ultra');
    // Nor does a chosen tier's slowness teach Auto anything.
    expect(store.m.size).toBe(0);
    chosen = 'auto';
    q.settingsChanged();
    q.arrived(30_000);
    run(q, 30_000, 15, 40);
    expect(q.tier()).toBe('high');
    expect(store.m.size).toBe(1);
    chosen = 'medium';
    q.settingsChanged();
    chosen = 'auto';
    q.settingsChanged();
    expect(q.tier()).toBe('ultra');
    expect(store.m.size).toBe(0);
  });
});

describe('where Auto starts (test 5)', () => {
  it('where it settled last time on this device', () => {
    const store = memoryStore();
    const device = { touch: false, renderer: 'ampere', memoryGB: 8, cores: 16 };
    const first = createAdaptiveQuality({ chosen: () => 'auto', device, store });
    first.arrived(0);
    run(first, 0, 15, 40);
    expect(first.tier()).toBe('high');
    const next = createAdaptiveQuality({ chosen: () => 'auto', device, store });
    expect(next.tier()).toBe('high');
  });

  it('a card not known to be its own starts at medium and may climb to high, not ultra', () => {
    const q = createAdaptiveQuality({ chosen: () => 'auto', device: { touch: false, renderer: 'rdna-3', memoryGB: 8, cores: 16 }, store: memoryStore() });
    expect(q.tier()).toBe('medium');
    q.arrived(0);
    let r = run(q, 0, ADAPT.upAfterMs / 1000 + 10, 16);
    expect(q.tier()).toBe('high');
    r = run(q, r.now, 300, 16);
    expect(q.tier()).toBe('high');
  });

  it('an old phone starts at low, and can step no lower', () => {
    const q = createAdaptiveQuality({ chosen: () => 'auto', device: { touch: true, memoryGB: 2 }, store: memoryStore() });
    expect(q.tier()).toBe('low');
    q.arrived(0);
    expect(run(q, 0, 30, 100).steps).toEqual([]);
    expect(q.tier()).toBe('low');
  });
});

describe('a held Auto (test 6)', () => {
  it('keeps its starting tier on a slow page and notes the steps it would have taken, and the log says so', () => {
    const store = memoryStore();
    store.set('webverse:auto-tier', 'low');
    const device = { touch: false, renderer: 'ampere', memoryGB: 8, cores: 16 };
    const lines: string[] = [];
    const q = createAdaptiveQuality({ chosen: () => 'auto', device, store, hold: true, judged: logJudgements((l) => lines.push(l)) });
    // What was kept from an earlier visit does not move a held Auto: it starts where the device says.
    expect(q.tier()).toBe('ultra');
    q.arrived(0);
    const r = run(q, 0, 40, 40);
    expect(r.steps).toEqual([]);
    expect(q.tier()).toBe('ultra');
    const report = q.report();
    expect(report.held).toBe(true);
    expect(report.steps.map((s) => [s.verdict, s.applied])).toEqual([['down', false], ['down', false], ['down', false]]);
    expect(report.slowestMedianMs).toBe(40);
    expect(store.get('webverse:auto-tier')).toBe('low');
    expect(lines.filter((l) => l.includes('verdict=down held'))).toHaveLength(3);
    expect(lines[0]).toMatch(/^\[auto-quality\] t=\d+ms median=40\.0ms frames=\d+ tier=\w+ verdict=\w+/);
  });

  it('not held, the same page steps and the report says it did', () => {
    const device = { touch: false, renderer: 'ampere', memoryGB: 8, cores: 16 };
    const q = createAdaptiveQuality({ chosen: () => 'auto', device });
    q.arrived(0);
    run(q, 0, 40, 40);
    expect(q.tier()).toBe('low');
    expect(q.report().steps.map((s) => s.applied)).toEqual([true, true, true]);
  });
});

describe('what is not enough to judge (test 7)', () => {
  it('a window with only a few counted frames, the rest hitches, is never judged: a page drawing once a second is not slow', () => {
    const g = createGovernor({ start: 'high', ceiling: 'high' });
    g.arrived(0);
    const steps: string[] = [];
    let now = 0;
    // Mostly 1 s frames (hitches, not counted), with one 50 ms frame every few seconds, as a throttled tab draws.
    for (let i = 0; i < 120; i++) {
      now += i % 4 === 0 ? 50 : 1000;
      const s = g.frame(i % 4 === 0 ? 50 : 1000, now, true);
      if (s) steps.push(s);
    }
    expect(steps).toEqual([]);
    expect(g.tier()).toBe('high');
  });
});
