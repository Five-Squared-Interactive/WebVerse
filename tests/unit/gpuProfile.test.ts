// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit: the GPU profile, a developer diagnostic opened with `?gpu-profile`.
// The flag, the sweep that turns each effect off in turn and gives every hint
// back to the world, the arithmetic, the plain-text readout, and that the
// profiler stays out of the main bundle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGpuProfileFlag } from '../../src/debug/gpuProfileFlag';
import {
  SWEEP_STEPS,
  formatReadout,
  hintsBefore,
  hintsNotGivenBack,
  mean,
  median,
  runSweep,
  summarise,
  type StepResult,
  type SweepDeps,
} from '../../src/debug/gpuProfileSweep';
import { webgpuEngineOptions } from '../../src/engine/engineChoice';
import { isHintName, validateHint } from '../../src/veml/clientHintsVocabulary';

const SRC = join(__dirname, '..', '..', 'src');

describe('the ?gpu-profile flag', () => {
  it('is off without the parameter', () => {
    expect(parseGpuProfileFlag('')).toBeNull();
    expect(parseGpuProfileFlag('?debug=1')).toBeNull();
    expect(parseGpuProfileFlag('?gpu-profiles')).toBeNull();
  });
  it('is on with the bare parameter, keeping the visitor’s own tier', () => {
    expect(parseGpuProfileFlag('?gpu-profile')).toEqual({ tier: null });
    expect(parseGpuProfileFlag('?a=1&gpu-profile=&b=2')).toEqual({ tier: null });
    expect(parseGpuProfileFlag('?gpu-profile=1')).toEqual({ tier: null });
  });
  it('sets the tier when one is named', () => {
    for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
      expect(parseGpuProfileFlag(`?gpu-profile=${tier}`)).toEqual({ tier });
    }
    expect(parseGpuProfileFlag('?gpu-profile=ULTRA')).toEqual({ tier: 'ultra' });
  });
  it('can be switched off explicitly', () => {
    expect(parseGpuProfileFlag('?gpu-profile=0')).toBeNull();
    expect(parseGpuProfileFlag('?gpu-profile=off')).toBeNull();
    expect(parseGpuProfileFlag('?gpu-profile=false')).toBeNull();
  });
});

describe('the WebGPU device asks for timestamps only when profiling', () => {
  it('asks for nothing extra by default', () => {
    expect(webgpuEngineOptions(false)).toEqual({ antialias: true, useHighPrecisionMatrix: true });
  });
  it('asks for the timestamp-query feature under the flag', () => {
    expect(webgpuEngineOptions(true)).toEqual({ antialias: true, useHighPrecisionMatrix: true, deviceDescriptor: { requiredFeatures: ['timestamp-query'] } });
  });
});

describe('the sweep plan', () => {
  it('starts and ends on the baseline, with every effect off in between, then all at once', () => {
    const ids = SWEEP_STEPS.map((s) => s.id);
    expect(ids[0]).toBe('baseline');
    expect(ids[ids.length - 1]).toBe('baseline');
    expect(ids[ids.length - 2]).toBe('all');
    expect(ids).toEqual([
      'baseline',
      'clouds',
      'cloud-volume',
      'cloud-meshes',
      'sky-dome',
      'fog',
      'haze',
      'sun-shadows',
      'water-reflections',
      'water-depth',
      'water-mirror',
      'sun-flare',
      'bloom',
      'sway',
      'waves',
      'stars',
      'sky-fill',
      'block-relief',
      'all',
      'baseline',
    ]);
  });
  it('switches off only real hints, with values the hint accepts', () => {
    for (const step of SWEEP_STEPS) {
      for (const [name, value] of step.hints) {
        expect(isHintName(name), name).toBe(true);
        expect(validateHint(name, value).ok, `${name}=${value}`).toBe(true);
      }
    }
  });
  it('the all-off step is every other step together', () => {
    const all = SWEEP_STEPS.find((s) => s.id === 'all')!;
    const others = SWEEP_STEPS.filter((s) => s.id !== 'all');
    expect(all.hints).toEqual(others.flatMap((s) => s.hints));
    expect(all.toggles).toEqual(others.flatMap((s) => s.toggles));
  });
});

describe('the arithmetic', () => {
  it('median of odd and even counts, NaN for none', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
  it('mean, NaN for none', () => {
    expect(mean([1, 2, 6])).toBe(3);
    expect(mean([])).toBeNaN();
  });
});

/** A hint store and an engine double that remember every call, in order. */
function fakeDeps(world: Record<string, string>, opts: { throwAt?: number; frameMs?: (state: { hints: Map<string, string>; toggles: Set<string> }) => number } = {}) {
  const hints = new Map(Object.entries(world));
  const toggles = new Set<string>();
  const log: string[] = [];
  let samples = 0;
  const deps: SweepDeps = {
    getHint: (name) => hints.get(name) ?? 'auto',
    setHint: (name, value) => {
      log.push(`set ${name}=${value}`);
      hints.set(name, value);
      return true;
    },
    setToggle: (id, off) => {
      log.push(`toggle ${id} ${off ? 'off' : 'on'}`);
      if (off) toggles.add(id);
      else toggles.delete(id);
    },
    settle: async () => {
      log.push('settle');
    },
    sample: async () => {
      samples++;
      if (opts.throwAt === samples) throw new Error('lost the device');
      log.push('sample');
      const ms = opts.frameMs?.({ hints, toggles }) ?? 10;
      return { frameMs: [ms, ms, ms], passMs: { main: [ms / 2, ms / 2, ms / 2] } };
    },
  };
  return { deps, hints, toggles, log };
}

describe('the sweep', () => {
  it('runs each step in order: switch off, settle, sample, switch back on', async () => {
    const { deps, log } = fakeDeps({});
    await runSweep(SWEEP_STEPS.slice(0, 3), deps, { settleMs: 0, sampleMs: 0 });
    expect(log).toEqual([
      'settle',
      'sample',
      'set planet.clouds=none',
      'settle',
      'sample',
      'set planet.clouds=auto',
      'set planet.cloud-volume=off',
      'settle',
      'sample',
      'set planet.cloud-volume=auto',
      // The end: everything given back once more.
      'set planet.clouds=auto',
      'set planet.cloud-volume=auto',
    ]);
  });
  it('gives every hint back to the world’s own value and turns every internal toggle back on', async () => {
    const world = { 'planet.fog': '0.4', 'planet.clouds': '0.3 0.1', 'planet.sun-shadows': 'on' };
    const { deps, hints, toggles } = fakeDeps(world);
    await runSweep(SWEEP_STEPS, deps, { settleMs: 0, sampleMs: 0 });
    expect(hints.get('planet.fog')).toBe('0.4');
    expect(hints.get('planet.clouds')).toBe('0.3 0.1');
    expect(hints.get('planet.sun-shadows')).toBe('on');
    for (const step of SWEEP_STEPS) for (const [name] of step.hints) expect(hints.get(name), name).toBe((world as Record<string, string>)[name] ?? 'auto');
    expect([...toggles]).toEqual([]);
  });
  it('times each step with every other effect as the world set it', async () => {
    const world: Record<string, string> = { 'planet.fog': '0.4', 'planet.haze': '2', 'planet.sway': '0.5' };
    const seen: Array<{ hints: Map<string, string>; toggles: Set<string> }> = [];
    const { deps } = fakeDeps(world, {
      frameMs: (state) => {
        seen.push({ hints: new Map(state.hints), toggles: new Set(state.toggles) });
        return 10;
      },
    });
    await runSweep(SWEEP_STEPS, deps, { settleMs: 0, sampleMs: 0 });
    expect(seen).toHaveLength(SWEEP_STEPS.length);
    SWEEP_STEPS.forEach((step, i) => {
      const off = new Map(step.hints);
      for (const other of SWEEP_STEPS) {
        for (const [name] of other.hints) {
          const want = off.get(name) ?? world[name] ?? 'auto';
          expect(seen[i]!.hints.get(name) ?? 'auto', `${step.id}: ${name}`).toBe(want);
        }
      }
      expect([...seen[i]!.toggles].sort(), step.id).toEqual([...step.toggles].sort());
    });
  });
  it('gives everything back at the end even when a step could not give its own back', async () => {
    const world = { 'planet.clouds': '0.6' };
    const { deps, hints, toggles } = fakeDeps(world);
    let refused = false;
    const setHint = deps.setHint;
    // The all-off step's first giving back fails: its toggles stay off, and so do its later hints.
    deps.setHint = (name, value) => {
      if (!refused && toggles.size > 1 && value === '0.6') {
        refused = true;
        throw new Error('hint store busy');
      }
      return setHint(name, value);
    };
    await expect(runSweep(SWEEP_STEPS, deps, { settleMs: 0, sampleMs: 0 })).rejects.toThrow('hint store busy');
    expect(refused).toBe(true);
    expect(hints.get('planet.clouds')).toBe('0.6');
    expect(hints.get('planet.stars')).toBe('auto');
    expect([...toggles]).toEqual([]);
  });
  it('gives everything back even when a sample fails part way', async () => {
    const world = { 'planet.bloom': '0.5' };
    const { deps, hints, toggles } = fakeDeps(world, { throwAt: 16 });
    await expect(runSweep(SWEEP_STEPS, deps, { settleMs: 0, sampleMs: 0 })).rejects.toThrow('lost the device');
    expect(hints.get('planet.bloom')).toBe('0.5');
    expect(hints.get('planet.clouds')).toBe('auto');
    expect([...toggles]).toEqual([]);
  });
  it('keeps the median frame and the mean of each pass for each step', async () => {
    const { deps } = fakeDeps({}, { frameMs: ({ hints }) => (hints.get('planet.fog') === 'none' ? 7 : 10) });
    const results = await runSweep(SWEEP_STEPS, deps, { settleMs: 0, sampleMs: 0 });
    expect(results).toHaveLength(SWEEP_STEPS.length);
    const fog = results.find((r) => r.step.id === 'fog')!;
    expect(fog.frameMs).toBe(7);
    expect(fog.frames).toBe(3);
    expect(fog.passMs).toEqual({ main: 3.5 });
  });
  it('stops between steps when asked, and still gives everything back', async () => {
    const { deps, hints } = fakeDeps({ 'planet.haze': '2' });
    let n = 0;
    const results = await runSweep(SWEEP_STEPS, { ...deps, shouldStop: () => ++n > 7 }, { settleMs: 0, sampleMs: 0 });
    expect(results.length).toBe(7);
    expect(hints.get('planet.haze')).toBe('2');
  });
});

const result = (id: string, frameMs: number, passMs: Record<string, number> = {}): StepResult => ({
  step: SWEEP_STEPS.find((s) => s.id === id)!,
  frames: 180,
  frameMs,
  passMs,
});

describe('the summary', () => {
  const results: StepResult[] = [
    result('baseline', 10, { main: 6, shadow: 2 }),
    result('clouds', 8),
    result('fog', 10.5),
    result('all', 3),
    result('baseline', 10.4, { main: 6.4, shadow: 2 }),
  ];
  it('takes the baseline as the mean of the two, with their drift', () => {
    const s = summarise(results);
    expect(s.baselineBefore).toBe(10);
    expect(s.baselineAfter).toBe(10.4);
    expect(s.baseline).toBeCloseTo(10.2);
    expect(s.drift).toBeCloseTo(0.4);
    expect(s.passes).toEqual([
      { label: 'main', ms: 6.2 },
      { label: 'shadow', ms: 2 },
    ]);
  });
  it('gives each effect’s saving against the baseline, as ms and as a share of the frame', () => {
    const s = summarise(results);
    const clouds = s.rows.find((r) => r.id === 'clouds')!;
    expect(clouds.offMs).toBe(8);
    expect(clouds.savedMs).toBeCloseTo(2.2);
    expect(clouds.pct).toBeCloseTo((2.2 / 10.2) * 100);
    // An effect that costs nothing can measure a little negative: kept as measured.
    expect(s.rows.find((r) => r.id === 'fog')!.savedMs).toBeCloseTo(-0.3);
    expect(s.rows.map((r) => r.id)).toEqual(['clouds', 'fog', 'all']);
  });
});

describe('the readout', () => {
  const summary = summarise([
    result('baseline', 10, { main: 6, 'shadowMap': 2.25 }),
    result('clouds', 8),
    result('sun-shadows', 7.5),
    result('all', 3),
    result('baseline', 10.4, { main: 6.4, 'shadowMap': 2.25 }),
  ]);
  const text = formatReadout(
    {
      engine: 'webgpu',
      adapter: 'nvidia ampere (NVIDIA GeForce RTX 3070)',
      tier: 'high',
      canvas: { width: 1920, height: 1080, cssWidth: 960, cssHeight: 540 },
      dpr: 2,
      renderScale: 1,
      timer: 'gpu-timestamps',
      timerNote: 'Chrome rounds timestamps to 0.1 ms unless WebGPU Developer Features is on',
      cameraMoved: false,
      notGivenBack: [],
      when: '2026-10-12T10:00:00.000Z',
    },
    summary,
  );
  it('names the machine, the tier, the resolution and the timer', () => {
    const lines = text.split('\n');
    expect(lines[0]).toBe('WebVerse GPU profile, 2026-10-12T10:00:00.000Z');
    expect(lines[1]).toBe('engine webgpu, adapter nvidia ampere (NVIDIA GeForce RTX 3070)');
    expect(lines[2]).toBe('tier high, canvas 1920x1080 (css 960x540), dpr 2, render scale 1');
    expect(lines[3]).toBe('timer GPU timestamps per pass; Chrome rounds timestamps to 0.1 ms unless WebGPU Developer Features is on');
    expect(lines[4]).toBe('baseline 10.20 ms (10.00 before, 10.40 after, drift +0.40), at least 180 frames a step');
    expect(lines[5]).toBe('every hint the sweep changed is back as the world set it');
  });
  it('says plainly what was not given back', () => {
    const before = hintsBefore(SWEEP_STEPS, (name) => (name === 'planet.fog' ? '0.4' : 'auto'));
    expect(before.size).toBe(12);
    const now = (name: string) => (name === 'planet.fog' ? 'none' : name === 'planet.stars' ? '0.2' : 'auto');
    const missing = hintsNotGivenBack(before, now);
    expect(missing).toEqual(['planet.fog is none, was 0.4', 'planet.stars is 0.2, was auto']);
    expect(hintsNotGivenBack(before, (name) => (name === 'planet.fog' ? '0.4' : 'auto'))).toEqual([]);
    const shown = formatReadout(
      { engine: 'webgpu', adapter: 'n/a', tier: 'high', canvas: { width: 1, height: 1, cssWidth: 1, cssHeight: 1 }, dpr: 1, renderScale: 1, timer: 'gpu-timestamps', timerNote: '', cameraMoved: false, notGivenBack: [...missing, 'sky-dome still off'], when: 'now' },
      summary,
    );
    expect(shown).toContain('NOT given back: planet.fog is none, was 0.4, planet.stars is 0.2, was auto, sky-dome still off');
    expect(shown).not.toContain('is back as the world set it');
  });
  it('lays the effects out in columns', () => {
    expect(text).toContain('effect                                               on ms   off ms   saved  % frame  frames');
    expect(text).toContain('clouds  planet.clouds=none                           10.20     8.00    2.20    21.6%     180');
    expect(text).toContain('sun shadows  planet.sun-shadows=off                  10.20     7.50    2.70    26.5%     180');
    expect(text).toContain('everything above at once                             10.20     3.00    7.20    70.6%     180');
  });
  it('has room for the longest effect’s name', () => {
    const widest = Math.max(...SWEEP_STEPS.map((s) => s.label.length));
    const header = text.split('\n').find((l) => l.startsWith('effect'))!;
    expect(header.indexOf('on ms') - 3).toBeGreaterThan(widest);
  });
  it('lists the render passes at the baseline', () => {
    expect(text).toContain('pass                                                    ms  % frame');
    expect(text).toContain('main                                                  6.20    60.8%');
    expect(text).toContain('shadowMap                                             2.25    22.1%');
  });
  it('warns when the camera moved during the sweep', () => {
    expect(text).not.toContain('camera moved');
    const moved = formatReadout(
      { engine: 'webgl2', adapter: 'n/a', tier: 'low', canvas: { width: 1, height: 1, cssWidth: 1, cssHeight: 1 }, dpr: 1, renderScale: 0.6, timer: 'cpu-frame-interval', timerNote: '', cameraMoved: true, notGivenBack: [], when: 'now' },
      summary,
    );
    expect(moved).toContain('camera moved during the sweep: the numbers mix two views');
    expect(moved).toContain('timer CPU frame interval (no GPU timer on this device): fps-bound, not GPU time');
  });
});

describe('the profiler stays out of the main bundle', () => {
  it('main.ts imports it only dynamically, behind the flag', () => {
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8');
    expect(main).not.toMatch(/^\s*(?:import(?!\s+type\b)|export)\b[^('"]*['"][^'"]*debug\/gpuProfile['"]/m);
    expect(main).toMatch(/if \(gpuProfileFlag\)[\s\S]{0,400}import\('\.\/debug\/gpuProfile'\)/);
  });
  it('the flag module, which is in the main bundle, imports nothing heavy', () => {
    const flag = readFileSync(join(SRC, 'debug', 'gpuProfileFlag.ts'), 'utf8');
    const specifiers = [...flag.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(specifiers.filter((s) => !s!.startsWith('../settings/quality'))).toEqual([]);
  });
  it('the sweep is Babylon-free', () => {
    const sweep = readFileSync(join(SRC, 'debug', 'gpuProfileSweep.ts'), 'utf8');
    expect(sweep).not.toMatch(/@babylonjs/);
  });
});
