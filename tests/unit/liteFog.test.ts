// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Lite fog, unit tier under NullEngine. Asserts: enabled fog
// → Scene.FOGMODE_EXP + parsed color/density; disabled/absent → FOGMODE_NONE;
// out-of-range density → clamp + warn + still EXP; reset() → FOGMODE_NONE and
// plateaus across reused-scene cycles (churn baseline).
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { applyLiteFog } from '../../src/scene/environment/liteFog';
import type { VemlLiteFog } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

describe('applyLiteFog — exponential fog (Story 3.3 AC1)', () => {
  it('enabled fog → FOGMODE_EXP with parsed color + density', () => {
    const w = makeScene();
    const fog: VemlLiteFog = { fogEnabled: true, color: '#808080ff', density: 0.03 };
    const handle = applyLiteFog(fog, w.scene);

    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP); // exponential, NOT EXP2
    expect(w.scene.fogColor.r).toBeCloseTo(0x80 / 255, 4);
    expect(w.scene.fogColor.g).toBeCloseTo(0x80 / 255, 4);
    expect(w.scene.fogColor.b).toBeCloseTo(0x80 / 255, 4);
    expect(w.scene.fogDensity).toBe(0.03);

    handle.reset();
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    w.dispose();
  });

  it('the XSD default color "gray" resolves via parseVemlColorValue (no second parser)', () => {
    const w = makeScene();
    applyLiteFog({ fogEnabled: true, color: 'gray', density: 0.5 }, w.scene);
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(w.scene.fogColor.r).toBeCloseTo(0.5, 6);
    expect(w.scene.fogColor.g).toBeCloseTo(0.5, 6);
    expect(w.scene.fogColor.b).toBeCloseTo(0.5, 6);
    w.dispose();
  });

  it('fog-enabled=false → no fog (FOGMODE_NONE)', () => {
    const w = makeScene();
    applyLiteFog({ fogEnabled: false, color: 'gray', density: 0.5 }, w.scene);
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    w.dispose();
  });

  it('absent lite-fog → no fog (FOGMODE_NONE)', () => {
    const w = makeScene();
    applyLiteFog(undefined, w.scene);
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    w.dispose();
  });

  it('out-of-range density → clamp to [0,1] + warn, STILL EXP fog (v4 never-fail; Unity drops it)', () => {
    const w = makeScene();
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    applyLiteFog({ fogEnabled: true, color: 'gray', density: 5 }, w.scene);
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(w.scene.fogDensity).toBe(1); // clamped high

    applyLiteFog({ fogEnabled: true, color: 'gray', density: -2 }, w.scene);
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(w.scene.fogDensity).toBe(0); // clamped low

    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    w.dispose();
  });

  it('a malformed color never throws — uses the parseVemlColorValue gray fallback', () => {
    const w = makeScene();
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() =>
      applyLiteFog({ fogEnabled: true, color: 'notacolor', density: 0.2 }, w.scene),
    ).not.toThrow();
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(w.scene.fogColor.r).toBeCloseTo(0.5, 6);
    spy.mockRestore();
    w.dispose();
  });

  it('reset() returns a reused scene to the no-fog baseline across cycles (churn)', () => {
    const w = makeScene();
    const baseline = w.scene.fogMode; // fresh scene = FOGMODE_NONE
    expect(baseline).toBe(Scene.FOGMODE_NONE);

    for (let i = 0; i < 3; i++) {
      const handle = applyLiteFog({ fogEnabled: true, color: 'gray', density: 0.04 }, w.scene);
      expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP); // grew
      handle.reset();
      expect(w.scene.fogMode).toBe(baseline); // returned
    }
    w.dispose();
  });
});
