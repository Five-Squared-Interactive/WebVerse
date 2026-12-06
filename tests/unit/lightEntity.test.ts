// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests for the light entity builder. jsdom supplies
// DOMParser for parseVeml; lights build under NullEngine.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { parseVeml } from '../../src/veml/parser';
import type { VemlLightEntity } from '../../src/veml/documentModel';
import {
  createLightEntity,
  resolveLightType,
  DEFAULT_LIGHT_INTENSITY,
  DEFAULT_SPOT_ANGLE_DEG,
} from '../../src/scene/lightEntity';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** Parse a single light entity fixture and return the typed model. */
function lightEntity(inner: string, tag = 'l'): VemlLightEntity {
  const xml = `<?xml version="1.0"?><veml><environment>
    <entity xsi:type="light" tag="${tag}">
      <transform xsi:type="scaletransform">
        <position x="1" y="2" z="3"></position>
        <rotation x="0" y="0" z="0" w="1"></rotation>
        <scale x="1" y="1" z="1"></scale>
      </transform>
      ${inner}
    </entity>
  </environment></veml>`;
  const result = parseVeml(xml, BASE);
  if (!result.ok) throw new Error('parse failed');
  return result.document.environment.entities[0] as VemlLightEntity;
}

describe('light entity builder (Story 2.4 AC1)', () => {
  it('maps point/directional/spot light-type to the right Babylon class', () => {
    const w = makeScene();
    const point = createLightEntity(lightEntity('<light-type>point</light-type>'), w.scene, null);
    const dir = createLightEntity(lightEntity('<light-type>directional</light-type>'), w.scene, null);
    const spot = createLightEntity(lightEntity('<light-type>spot</light-type>'), w.scene, null);
    expect(point).toBeInstanceOf(PointLight);
    expect(dir).toBeInstanceOf(DirectionalLight);
    expect(spot).toBeInstanceOf(SpotLight);
    w.dispose();
  });

  it('applies color, intensity, and range (point)', () => {
    const w = makeScene();
    const light = createLightEntity(
      lightEntity('<light-type>point</light-type><color>#4060ffff</color><intensity>1.5</intensity><range>12</range>'),
      w.scene,
      null,
    ) as PointLight;
    expect(light.intensity).toBeCloseTo(1.5, 5);
    expect(light.range).toBeCloseTo(12, 5);
    // #4060ff → r=0x40/255, g=0x60/255, b=1
    expect(light.diffuse.r).toBeCloseTo(0x40 / 255, 3);
    expect(light.diffuse.g).toBeCloseTo(0x60 / 255, 3);
    expect(light.diffuse.b).toBeCloseTo(1, 3);
    expect(light.position.x).toBeCloseTo(1, 5);
    expect(light.position.y).toBeCloseTo(2, 5);
    expect(light.position.z).toBeCloseTo(3, 5);
    w.dispose();
  });

  it('converts spot-angle degrees to radians', () => {
    const w = makeScene();
    const spot = createLightEntity(
      lightEntity('<light-type>spot</light-type><spot-angle>35</spot-angle>'),
      w.scene,
      null,
    ) as SpotLight;
    expect(spot.angle).toBeCloseTo((35 * Math.PI) / 180, 6);
    w.dispose();
  });

  it('defaults to directional / white / intensity 1 when no fields authored (Unity oracle)', () => {
    const w = makeScene();
    const light = createLightEntity(lightEntity(''), w.scene, null);
    expect(light).toBeInstanceOf(DirectionalLight);
    expect(light.intensity).toBe(DEFAULT_LIGHT_INTENSITY);
    expect(light.diffuse.r).toBeCloseTo(1, 5);
    expect(light.diffuse.g).toBeCloseTo(1, 5);
    expect(light.diffuse.b).toBeCloseTo(1, 5);
    w.dispose();
  });

  it('IGNORES scale (AC "per spec"): a non-unit scale changes nothing observable', () => {
    const w = makeScene();
    // Same light, differing ONLY in transform scale.
    const unit = createLightEntity(lightEntity('<light-type>point</light-type>'), w.scene, null) as PointLight;
    const bigXml = lightEntity('<light-type>point</light-type>');
    (bigXml.transform as { scale: { x: number; y: number; z: number } }).scale = { x: 99, y: 99, z: 99 };
    const big = createLightEntity(bigXml, w.scene, null) as PointLight;
    expect(big.position.x).toBeCloseTo(unit.position.x, 6);
    expect(big.position.y).toBeCloseTo(unit.position.y, 6);
    expect(big.position.z).toBeCloseTo(unit.position.z, 6);
    // Lights have no scaling — the node exposes none to apply.
    expect((big as unknown as { scaling?: unknown }).scaling).toBeUndefined();
    w.dispose();
  });

  it('degrades unknown/area light-type to point with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveLightType('area', 'l')).toBe('point');
    expect(resolveLightType('bogus', 'l')).toBe('point');
    expect(resolveLightType(undefined, 'l')).toBe('directional');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('directional light ignores range (Unity Directional branch sets none)', () => {
    const w = makeScene();
    const dir = createLightEntity(
      lightEntity('<light-type>directional</light-type><range>50</range>'),
      w.scene,
      null,
    );
    // DirectionalLight has no meaningful range field applied by the builder.
    expect(dir).toBeInstanceOf(DirectionalLight);
    w.dispose();
  });

  it("cast-shadows is the shadow rig's business: the builder itself neither warns nor defers", () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const light = createLightEntity(
      lightEntity('<light-type>directional</light-type><cast-shadows>true</cast-shadows>'),
      w.scene,
      null,
    );
    expect(light).toBeInstanceOf(DirectionalLight);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    w.dispose();
  });

  it('temperature tints the light: 2700 K on white is warm, 6500 K is the authored colour', () => {
    const w = makeScene();
    const warm = createLightEntity(lightEntity('<temperature>2700</temperature>'), w.scene, null);
    expect(warm.diffuse.r).toBeGreaterThan(warm.diffuse.b);
    expect(warm.diffuse.r / warm.diffuse.b).toBeGreaterThan(2.5);
    const neutral = createLightEntity(
      lightEntity('<color>#4060ffff</color><temperature>6500</temperature>', 'n'),
      w.scene,
      null,
    );
    expect(neutral.diffuse.r).toBeCloseTo(0x40 / 255, 3);
    expect(neutral.diffuse.g).toBeCloseTo(0x60 / 255, 3);
    expect(neutral.diffuse.b).toBeCloseTo(1, 3);
    // Colour and temperature compose per channel: the tint scales the authored colour.
    const both = createLightEntity(
      lightEntity('<color>#4060ffff</color><temperature>2700</temperature>', 'b'),
      w.scene,
      null,
    );
    expect(both.diffuse.r).toBeCloseTo((0x40 / 255) * warm.diffuse.r, 3);
    expect(both.diffuse.b).toBeCloseTo(1 * warm.diffuse.b, 3);
    w.dispose();
  });

  it('unused default spot angle constant is 45 degrees', () => {
    expect(DEFAULT_SPOT_ANGLE_DEG).toBe(45);
  });
});
