// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A Blender Sun must not arrive as a floodlight.
 *
 * Honoured point and spot lights are divided down from candela before they
 * reach Babylon, because the shell has no exposure or tone mapping and a
 * real-world photometric value blows the frame to white. Directional lights
 * were left raw on the grounds that lux values "are already small".
 *
 * They are not. Blender's exporter writes a sun's strength in lux —
 * strength × 683 — so a timid sun at 0.3 arrives as intensity 204.9 and a
 * normal one at 3.5 as 2390.5. Every surface facing it renders pure white,
 * which is what a published outdoor scene looked like: white at sun 3.5,
 * white at 1.2, still white at 0.3, and correct with no sun at all.
 *
 * A Sun lamp is the most ordinary way to light a Blender scene, so this is
 * what the first stranger to publish an outdoor world would have seen.
 *
 * The fixture is built by rewriting the JSON chunk of the existing
 * point-light glb (tests/helpers/glb.ts), because what matters is the exact
 * shape the exporter emits: `"type": "directional"` carrying strength × 683.
 */
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { describe, expect, it } from 'vitest';
import { glbWithLight } from '../helpers/glb';

const importGltfChunk = () => import('../../src/engine/gltfChunk');

/** Blender's exporter: a sun of strength `s` is written as `s × 683` lux. */
const LUX_PER_BLENDER_WATT = 683;

async function loadHonouredLight(light: Record<string, unknown>) {
  const { loadGlbContainer } = await importGltfChunk();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const container = await loadGlbContainer(glbWithLight(light), scene, 'sun.glb', undefined, {
      honorEmbeddedLights: true,
    });
    expect(container.lights.length).toBe(1);
    const only = container.lights[0]!;
    return { kind: only.getClassName(), intensity: only.intensity };
  } finally {
    engine.dispose();
  }
}

describe('a honoured directional light from Blender', () => {
  it('arrives at the strength it was authored at, not in lux', async () => {
    const { DIRECTIONAL_LUX_TO_BABYLON } = await importGltfChunk();
    const strength = 3.5;
    const { kind, intensity } = await loadHonouredLight({
      type: 'directional',
      name: 'Sun',
      color: [1, 1, 1],
      intensity: strength * LUX_PER_BLENDER_WATT,
    });
    expect(kind).toBe('DirectionalLight');
    expect(intensity).toBeCloseTo(strength * LUX_PER_BLENDER_WATT * DIRECTIONAL_LUX_TO_BABYLON, 5);
    // The point of the fix: nowhere near the saturating value it used to be.
    expect(intensity).toBeLessThan(10);
  });

  it('scales a timid sun too, rather than only the bright ones', async () => {
    const { DIRECTIONAL_LUX_TO_BABYLON } = await importGltfChunk();
    const { intensity } = await loadHonouredLight({
      type: 'directional',
      name: 'Sun',
      color: [1, 1, 1],
      intensity: 0.3 * LUX_PER_BLENDER_WATT,
    });
    expect(intensity).toBeCloseTo(0.3 * LUX_PER_BLENDER_WATT * DIRECTIONAL_LUX_TO_BABYLON, 5);
    expect(intensity).toBeLessThan(1);
  });

  it('leaves point lights on their own, separately calibrated scale', async () => {
    // Two divisors, two reasons: candela carries a 4π solid angle that lux
    // does not, and the point scale has an empirical factor tuned against a
    // Blender reference. Sharing one constant would be wrong for both.
    const { PUNCTUAL_CANDELA_TO_BABYLON, DIRECTIONAL_LUX_TO_BABYLON } = await importGltfChunk();
    expect(PUNCTUAL_CANDELA_TO_BABYLON).not.toBe(DIRECTIONAL_LUX_TO_BABYLON);
    const { kind, intensity } = await loadHonouredLight({
      type: 'point',
      name: 'Bulb',
      color: [1, 1, 1],
      intensity: 50,
    });
    expect(kind).toBe('PointLight');
    expect(intensity).toBeCloseTo(50 * PUNCTUAL_CANDELA_TO_BABYLON, 6);
  });

  it('still strips a sun entirely when the world did not honour embedded lights', async () => {
    // The lighting profile is the opt-in; without it the world owns lighting
    // and a glb's sun must never reach the scene, scaled or not.
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const container = await loadGlbContainer(
        glbWithLight({ type: 'directional', name: 'Sun', color: [1, 1, 1], intensity: 2390.5 }),
        scene,
        'sun.glb',
      );
      expect(container.lights.length).toBe(0);
      container.addAllToScene();
      expect(scene.lights.length).toBe(0);
    } finally {
      engine.dispose();
    }
  });
});
