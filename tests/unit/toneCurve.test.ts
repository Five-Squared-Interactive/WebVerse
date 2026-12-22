// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's tone curve (client-hints profile, `hints:view tone`), unit tier under NullEngine.
 *
 *  1  What a world asks resolves to a curve this engine draws: `auto` is Khronos PBR Neutral under the default look
 *     and no curve for a world with a look of its own (a planet's among them); `none`, `neutral` and `aces` are
 *     drawn as named; `agx` is reserved and drawn with the shell's default curve in any world, and says so; anything
 *     else is `auto`.
 *  2  The curve is set on the scene's image processing, and setting the same curve again changes nothing.
 *  3  Lit surfaces are drawn through the scene's curve; a surface drawn unlit (lighting switched off, as signs and
 *     panels are, or glTF's unlit marking) keeps an untoned configuration, whichever curve the scene changes to.
 *  4  Where a whole-view pass takes over the scene's image processing, the untoned configuration follows it there,
 *     so an unlit surface is not brightened twice.
 *  5  A glow over white is paled only where no curve is drawn: under a curve the curve pales it.
 *  6  The world's background (a panorama's dome, drawn with a background material) is its sky as given: no curve.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { PhotoDome } from '@babylonjs/core/Helpers/photoDome';
import { applyToneCurve, exemptUnlit, isUnlit, isUntoned, resolveTone, toneOf } from '../../src/scene/environment/toneCurve';
import { shownEmission } from '../../src/engine/emissionShown';

const scene = (): Scene => new Scene(new NullEngine());
/** The scene's own configuration class, for its curve constants. */
const ImageProcessingConfiguration = new Scene(new NullEngine()).imageProcessingConfiguration.constructor as unknown as { TONEMAPPING_ACES: number; TONEMAPPING_KHR_PBR_NEUTRAL: number };
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('1 — the curve a world asks for', () => {
  it('auto is the neutral curve under the default look, and no curve for a world with a look of its own', () => {
    expect(resolveTone('auto', { defaultLook: true })).toEqual({ curve: 'neutral' });
    expect(resolveTone(undefined, { defaultLook: true })).toEqual({ curve: 'neutral' });
    expect(resolveTone('auto', { defaultLook: false })).toEqual({ curve: 'none' });
    expect(resolveTone(undefined, { defaultLook: false })).toEqual({ curve: 'none' });
  });

  it('none, neutral and aces are drawn as named, default look or not', () => {
    for (const defaultLook of [false, true]) {
      expect(resolveTone('none', { defaultLook }).curve).toBe('none');
      expect(resolveTone('neutral', { defaultLook }).curve).toBe('neutral');
      expect(resolveTone('aces', { defaultLook }).curve).toBe('aces');
    }
  });

  it("agx is reserved: drawn with the shell's default curve in every world, and named as unavailable; an unknown word is auto", () => {
    expect(resolveTone('agx', { defaultLook: true })).toEqual({ curve: 'neutral', unavailable: 'agx' });
    expect(resolveTone('agx', { defaultLook: false })).toEqual({ curve: 'neutral', unavailable: 'agx' });
    expect(resolveTone('filmic', { defaultLook: true })).toEqual({ curve: 'neutral' });
    expect(resolveTone('filmic', { defaultLook: false })).toEqual({ curve: 'none' });
  });
});

describe('2 — the scene is drawn through the curve', () => {
  it('sets the image processing to the named curve, and off for none', () => {
    const s = scene();
    applyToneCurve(s, 'neutral');
    expect(s.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
    expect(s.imageProcessingConfiguration.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL);
    expect(toneOf(s)).toBe('neutral');
    applyToneCurve(s, 'aces');
    expect(s.imageProcessingConfiguration.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_ACES);
    applyToneCurve(s, 'none');
    expect(s.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(toneOf(s)).toBe('none');
  });

  it('a scene never given a curve is untoned, and setting the curve it has does not touch its configuration', () => {
    const s = scene();
    expect(toneOf(s)).toBe('none');
    applyToneCurve(s, 'neutral');
    let updates = 0;
    s.imageProcessingConfiguration.onUpdateParameters.add(() => updates++);
    applyToneCurve(s, 'neutral');
    expect(updates).toBe(0);
  });
});

describe('3 — unlit surfaces keep no curve', () => {
  it('a sign made unlit is drawn untoned; a lit surface beside it through the scene curve', async () => {
    const s = scene();
    applyToneCurve(s, 'neutral');
    const sign = new StandardMaterial('sign', s);
    sign.disableLighting = true;
    const wall = new StandardMaterial('wall', s);
    await settle();
    expect(wall.imageProcessingConfiguration).toBe(s.imageProcessingConfiguration);
    expect(sign.imageProcessingConfiguration).not.toBe(s.imageProcessingConfiguration);
    expect(sign.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    // The scene's curve changes; the sign's stays off.
    applyToneCurve(s, 'aces');
    expect(sign.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(wall.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
  });

  it("a material a loader marks unlit after making it is kept untoned once the loader says it is done", () => {
    const s = scene();
    applyToneCurve(s, 'neutral');
    const painted = new StandardMaterial('painted', s) as StandardMaterial & { unlit?: boolean };
    painted.unlit = true;
    expect(isUnlit(painted)).toBe(true);
    exemptUnlit(s, [painted]);
    expect(painted.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    expect(painted.imageProcessingConfiguration).not.toBe(s.imageProcessingConfiguration);
  });

  it('materials made before the curve are sorted the same way', () => {
    const s = scene();
    const sign = new StandardMaterial('early-sign', s);
    sign.disableLighting = true;
    applyToneCurve(s, 'neutral');
    expect(sign.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
  });
});

describe('4 — a whole-view pass takes the unlit surfaces with it', () => {
  it('the untoned configuration follows the scene into the pass, and back', async () => {
    const s = scene();
    applyToneCurve(s, 'neutral');
    const sign = new StandardMaterial('sign', s);
    sign.disableLighting = true;
    await settle();
    s.imageProcessingConfiguration.applyByPostProcess = true;
    expect(sign.imageProcessingConfiguration.applyByPostProcess).toBe(true);
    s.imageProcessingConfiguration.applyByPostProcess = false;
    expect(sign.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  });
});

describe('5 — a glow over white is paled once', () => {
  const lamp = { r: 1, g: 0.78, b: 0.5 };
  it('is left to the curve where one is drawn', () => {
    expect(shownEmission(lamp, 5, true)).toEqual({ color: lamp, intensity: 5 });
  });
  it('is paled as before under no curve', () => {
    const shown = shownEmission(lamp, 5, false);
    expect(shown.intensity).toBe(1);
    expect(shown.color.b).toBeGreaterThan(lamp.b);
    expect(new Color3(shown.color.r, shown.color.g, shown.color.b).r).toBeCloseTo(1, 5);
  });
});

describe('6 — the background is drawn through no curve', () => {
  it("a panorama's dome keeps an untoned configuration while the lit world beside it is toned", async () => {
    const s = scene();
    applyToneCurve(s, 'aces');
    const dome = new PhotoDome('sky', 'data:image/png;base64,iVBORw0KGgo=', { resolution: 8, size: 100 }, s);
    await settle();
    const material = dome.mesh.material as unknown as { imageProcessingConfiguration: Scene['imageProcessingConfiguration']; getClassName(): string };
    expect(material.getClassName()).toBe('BackgroundMaterial');
    expect(isUntoned(material)).toBe(true);
    expect(isUnlit(material)).toBe(false);
    expect(material.imageProcessingConfiguration).not.toBe(s.imageProcessingConfiguration);
    expect(material.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    const wall = new StandardMaterial('wall', s);
    await settle();
    expect(wall.imageProcessingConfiguration).toBe(s.imageProcessingConfiguration);
    expect(wall.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
  });
});
