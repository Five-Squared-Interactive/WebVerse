// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The world's fog:fog drawn as even fog: what every device draws, and what a
// device keeps that cannot draw height and patches (profiles/fog.md).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { applyWorldFog } from '../../src/scene/environment/liteFog';
import { evenFogPerMetre } from '../../src/scene/fog/fogMaths';

const colour = { r: 0.79, g: 0.81, b: 0.84, a: 1 };

describe('the world\'s fog, as even fog', () => {
  it('its thickness at its floor and its haze, in its colour', () => {
    const scene = new Scene(new NullEngine());
    const fog = { amount: 0.4, height: 3, floor: 0, color: colour, patchiness: 0.5, haze: 1 };
    applyWorldFog(fog, scene);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(scene.fogDensity).toBeCloseTo(evenFogPerMetre(fog), 9);
    expect(scene.fogColor.g).toBeCloseTo(0.81, 5);
  });

  it('no amount and no haze is no fog, and reset clears it', () => {
    const scene = new Scene(new NullEngine());
    applyWorldFog({ amount: 0, height: null, floor: 0, color: colour, patchiness: 0, haze: 0 }, scene);
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);
    const handle = applyWorldFog({ amount: 1, height: null, floor: 0, color: colour, patchiness: 0, haze: 0 }, scene);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP);
    handle.reset();
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);
  });
});
