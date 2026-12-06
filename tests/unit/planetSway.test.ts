// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Plants and leaves swaying in a planet's wind, on the processor: the
 * reference the sway's shader follows. A plant's foot stays where it grows
 * and its top leans the way the wind blows; leaves rustle less and more
 * slowly; gusts travel with the wind, so the sway differs from place to place
 * and moment to moment; and the whole of it is a function of position, so
 * faces that share a corner move together.
 */
import { describe, expect, it } from 'vitest';
import {
  SWAY_DEFAULTS,
  SWAY_START,
  advanceSway,
  createSway,
  gustAt,
  gustSpeed,
  swayAskOf,
  swayOffset,
  swayStateOf,
  type SwayClock,
  type SwayModule,
  type SwayState,
} from '../../src/scene/planet/sway';
import type { Vec3 } from '../../src/scene/planet/planetFrame';

const east: Vec3 = [1, 0, 0];
const north: Vec3 = [0, 0, 1];
const origin: Vec3 = [0, 0, 0];
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The clock run for `seconds`, in frames of a sixtieth of a second. */
const run = (seconds: number, speed = 1, windMs = 8): SwayClock => {
  let c = SWAY_START;
  for (let i = 0; i < seconds * 60; i++) c = advanceSway(c, 1 / 60, speed, windMs);
  return c;
};
const stateAt = (seconds: number, o: { windMs?: number; strength?: number; speed?: number } = {}): SwayState =>
  swayStateOf({ origin, east, north, windMs: o.windMs ?? 8, strength: o.strength ?? 1 }, run(seconds, o.speed ?? 1, o.windMs ?? 8));

/** Points over a field, a few metres apart. */
const field: Vec3[] = [];
for (let x = -40; x <= 40; x += 7.3) for (let z = -40; z <= 40; z += 6.1) field.push([x, 1.5, z]);

describe('plants and leaves swaying in the wind', () => {
  it('keep a plant’s foot where it grows, however hard the wind blows', () => {
    for (const t of [0, 3.3, 17]) {
      const s = stateAt(t, { strength: 4 });
      for (const p of field) expect(len(swayOffset(p, 0, 'plant', s))).toBe(0);
    }
  });

  it('move a plant’s top, leaning on the whole the way the wind blows, and the other way when it turns', () => {
    let along = 0, moved = 0;
    for (const t of [1, 2.5, 6, 11, 19]) {
      const s = stateAt(t);
      for (const p of field) {
        const d = swayOffset(p, 1, 'plant', s);
        moved = Math.max(moved, len(d));
        along += dot(d, east);
      }
    }
    expect(moved).toBeGreaterThan(0.05);
    // A plant a metre tall leans tens of centimetres at the most at the shell's strength, not a metre.
    expect(moved).toBeLessThan(0.4);
    expect(along).toBeGreaterThan(0);
    let back = 0;
    for (const t of [1, 2.5, 6, 11, 19]) {
      const s = stateAt(t, { windMs: -8 });
      for (const p of field) back += dot(swayOffset(p, 1, 'plant', s), east);
    }
    expect(back).toBeLessThan(0);
  });

  it('move faces that share a corner together: the sway is a function of where a point is, smooth across the ground', () => {
    const s = stateAt(7.7, { strength: 4 });
    for (const kind of ['plant', 'leaves'] as const) {
      for (const p of field) {
        const a = swayOffset(p, 1, kind, s);
        expect(swayOffset([p[0], p[1], p[2]], 1, kind, s)).toEqual(a);
        // A centimetre and a half away, in the strongest sway a world may ask for, it moves within two millimetres of the same.
        const b = swayOffset([p[0] + 0.01, p[1], p[2] - 0.01], 1, kind, s);
        expect(len([a[0] - b[0], a[1] - b[1], a[2] - b[2]])).toBeLessThan(0.002);
      }
    }
  });

  it('rustle leaves less than a plant’s top, and more slowly', () => {
    const s = stateAt(9);
    let plant = 0, leaves = 0;
    for (const p of field) {
      plant = Math.max(plant, len(swayOffset(p, 1, 'plant', s)));
      leaves = Math.max(leaves, len(swayOffset(p, 1, 'leaves', s)));
    }
    expect(leaves).toBeGreaterThan(0.005);
    expect(leaves).toBeLessThan(plant / 2);
    // How far each has turned through its flutter in a tenth of a second.
    const a = advanceSway(SWAY_START, 0.1, 1, 8);
    expect(a.phase[2]).toBeLessThan(a.phase[0]);
  });

  it('stop at no strength, and stand still at no speed', () => {
    const s = stateAt(5, { strength: 0 });
    for (const p of field) {
      expect(len(swayOffset(p, 1, 'plant', s))).toBe(0);
      expect(len(swayOffset(p, 1, 'leaves', s))).toBe(0);
    }
    expect(run(5, 0)).toEqual(SWAY_START);
  });

  it('blow in gusts that differ from place to place and moment to moment, not as one metronome', () => {
    const s = stateAt(4);
    const here = field.map((p) => gustAt(p, s));
    for (const g of here) expect(g >= 0 && g <= 1).toBe(true);
    expect(Math.max(...here) - Math.min(...here)).toBeGreaterThan(0.3);
    const p: Vec3 = [3, 0, 5];
    const over = [0, 2, 4, 6, 8, 10, 12, 14].map((t) => gustAt(p, stateAt(t)));
    expect(Math.max(...over) - Math.min(...over)).toBeGreaterThan(0.2);
  });

  it('carry the gusts downwind at the gusts’ speed', () => {
    const t = 6, dt = 2;
    const before = stateAt(t), after = stateAt(t + dt);
    const v = gustSpeed(8);
    expect(v).toBeGreaterThan(0);
    for (const p of field) {
      const q: Vec3 = [p[0] + v * dt, p[1], p[2]];
      expect(gustAt(q, after)).toBeCloseTo(gustAt(p, before), 3);
    }
  });

  it('read the world’s hints: planet.sway and planet.sway-speed, 0 to 4, `none` for none, `auto` for the shell’s', () => {
    const ask = (set: Record<string, string>) => swayAskOf((n) => set[n] ?? null);
    expect(ask({})).toEqual(SWAY_DEFAULTS);
    expect(ask({ 'planet.sway': 'auto', 'planet.sway-speed': 'auto' })).toEqual(SWAY_DEFAULTS);
    expect(ask({ 'planet.sway': 'none' }).strength).toBe(0);
    expect(ask({ 'planet.sway': '2.5', 'planet.sway-speed': '0.5' })).toEqual({ strength: 2.5, speed: 0.5 });
    expect(ask({ 'planet.sway': '9', 'planet.sway-speed': '-1' })).toEqual({ strength: 4, speed: 0 });
    expect(ask({ 'planet.sway': 'gale' })).toEqual(SWAY_DEFAULTS);
  });

  it('sway harder in a stronger wind, and a little in a calm', () => {
    const peak = (windMs: number) => {
      const s = stateAt(9, { windMs });
      return Math.max(...field.map((p) => len(swayOffset(p, 1, 'plant', s))));
    };
    expect(peak(16)).toBeGreaterThan(peak(8));
    expect(peak(0)).toBeGreaterThan(0);
    expect(peak(0)).toBeLessThan(peak(8));
  });
});

describe('the planet view’s sway', () => {
  const fake = () => {
    const log = { loads: 0, states: [] as SwayState[], disposed: 0 };
    const module: SwayModule = {
      createSwayOn: () => ({ update: (s) => void log.states.push(structuredClone(s)), dispose: () => void log.disposed++ }),
    };
    return { log, load: async () => (log.loads++, module) };
  };
  const frame = { origin, east, north, windMs: 8, deltaMs: 16 };
  const track = <T,>(p: Promise<T>) => p;
  const scene = {} as never;

  it('fetches its chunk once, feeds it each frame with the clock running, and lets it go', async () => {
    const f = fake();
    const sway = createSway({ scene, load: f.load, ask: () => SWAY_DEFAULTS, track, warn: () => {} });
    sway.frame(frame);
    await Promise.resolve();
    await Promise.resolve();
    sway.frame(frame);
    sway.frame(frame);
    expect(f.log.loads).toBe(1);
    expect(f.log.states.length).toBe(2);
    expect(f.log.states[1]!.phase[0]).toBeGreaterThan(f.log.states[0]!.phase[0]);
    expect(f.log.states[1]!.strength).toBeGreaterThan(0);
    sway.dispose();
    expect(f.log.disposed).toBe(1);
  });

  it('never fetches it where the world asks for none, or the visitor’s tier draws none', async () => {
    const none = fake();
    const off = createSway({ scene, load: none.load, ask: () => ({ strength: 0, speed: 1 }), track, warn: () => {} });
    off.frame(frame);
    const tier = fake();
    const low = createSway({ scene, load: tier.load, ask: () => SWAY_DEFAULTS, track, warn: () => {}, allowed: false });
    low.frame(frame);
    await Promise.resolve();
    expect(none.log.loads).toBe(0);
    expect(tier.log.loads).toBe(0);
  });

  it('stills the plants once a script turns the sway off, keeping the chunk', async () => {
    const f = fake();
    let ask = SWAY_DEFAULTS;
    const sway = createSway({ scene, load: f.load, ask: () => ask, track, warn: () => {} });
    sway.frame(frame);
    await Promise.resolve();
    await Promise.resolve();
    sway.frame(frame);
    ask = { strength: 0, speed: 1 };
    sway.frame(frame);
    expect(f.log.states.at(-1)!.strength).toBe(0);
  });
});
