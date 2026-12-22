// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's tone curve: how light brighter than the screen's white is brought back within it
 * (client-hints profile, `hints:view tone`).
 *
 * Lit surfaces are drawn through the curve, so a sunlit wall or a strong lamp pales toward white instead of being
 * cut off at it and changing color. A surface drawn unlit (glTF's `KHR_materials_unlit`, the shell's signs and
 * panels) already shows what is to be seen, light painted into its picture included, and the world's background
 * (its panorama, drawn with a background material) is its sky as given: both keep an untoned configuration of
 * their own. The curve is set on the scene before anything is built in it, so no material is compiled twice; if a
 * world's look changes later (a script's hint, a light arriving), every lit material compiles once more.
 *
 * `auto` is the shell's default look's curve, Khronos PBR Neutral, for a world that declares no look of its own
 * (defaultLook.ts): under neutral light a surface keeps its base color, hue and saturation, and only what would pass
 * white is compressed. For any other world, a world with planets among them, `auto` is no curve. AgX is reserved:
 * the engine draws none, so `agx` is drawn with the shell's default curve, in any world, and says so.
 *
 * The exposure a world asks for (`hints:view exposure`) is drawn over the finished view, after the curve: the eye
 * that adapts reads the picture as drawn.
 *
 * Main-bundle and small, and it imports no material code: the configuration's class is the scene's own (every
 * scene carries one), reached through the scene, so nothing is added to first paint. The image-processing shader
 * code is already in every lit shader.
 */
import type { Scene } from '@babylonjs/core/scene';

/** A scene's material, and its image-processing configuration, by the scene's own types. */
type Material = Scene['materials'][number];
type ImageProcessingConfiguration = Scene['imageProcessingConfiguration'];
/** The scene's own configuration class, with its curve constants. */
interface ConfigurationClass {
  new (): ImageProcessingConfiguration;
  readonly TONEMAPPING_ACES: number;
  readonly TONEMAPPING_KHR_PBR_NEUTRAL: number;
}
const classOf = (scene: Scene): ConfigurationClass => scene.imageProcessingConfiguration.constructor as unknown as ConfigurationClass;

/** The curves a world may name; `auto` resolves to one of the others. */
export type ToneChoice = 'auto' | 'none' | 'neutral' | 'aces' | 'agx';
/** The curves this engine draws. */
export type ToneCurve = 'none' | 'neutral' | 'aces';

export interface ResolvedTone {
  curve: ToneCurve;
  /** The world asked for a curve this engine cannot draw; it is drawn with `curve` instead. */
  unavailable?: ToneChoice;
}

const CHOICES: readonly string[] = ['auto', 'none', 'neutral', 'aces', 'agx'];

/**
 * The curve drawn for what a world asked (`hints:view tone`); anything not a curve's name is `auto`, which is the
 * neutral curve under the default look and no curve otherwise.
 */
export function resolveTone(asked: string | null | undefined, world: { defaultLook: boolean }): ResolvedTone {
  const choice = (CHOICES.includes(asked ?? '') ? asked : 'auto') as ToneChoice;
  if (choice === 'auto') return { curve: world.defaultLook ? 'neutral' : 'none' };
  if (choice === 'agx') return { curve: 'neutral', unavailable: 'agx' };
  return { curve: choice };
}

interface ToneState {
  curve: ToneCurve;
  /** The configuration unlit surfaces are drawn through: no curve, whatever the scene's is. */
  untoned: ImageProcessingConfiguration;
}

const states = new WeakMap<Scene, ToneState>();

/** The curve the scene is drawn with; `none` for a scene never given one. */
export function toneOf(scene: Scene): ToneCurve {
  return states.get(scene)?.curve ?? 'none';
}

/**
 * Draw `scene`'s lit surfaces through `curve`, and keep every unlit surface, now and later, untoned. Setting the
 * curve it already has changes nothing (a material recompiles when its curve changes).
 */
export function applyToneCurve(scene: Scene, curve: ToneCurve): void {
  const config = scene.imageProcessingConfiguration;
  let state = states.get(scene);
  if (state === undefined) {
    const untoned = new (classOf(scene))();
    untoned.toneMappingEnabled = false;
    // Where a whole-view pass draws the scene's image processing (a bloom drawn in high dynamic range), every
    // surface writes linear light into it; an unlit one drawing its own would be brightened twice.
    const follow = (): void => {
      untoned.applyByPostProcess = config.applyByPostProcess;
    };
    follow();
    config.onUpdateParameters.add(follow);
    state = { curve: 'none', untoned };
    states.set(scene, state);
    const keep = state;
    // A sign or panel is marked unlit as it is made; a glTF material is marked by its loader a little later,
    // which asks again once the file is in (exemptUnlit).
    scene.onNewMaterialAddedObservable.add((material) => queueMicrotask(() => exemptIfUnlit(material, keep.untoned)));
    for (const material of scene.materials) exemptIfUnlit(material, untoned);
  }
  if (state.curve === curve) return;
  state.curve = curve;
  config.toneMappingEnabled = curve !== 'none';
  const Configuration = classOf(scene);
  if (curve === 'aces') config.toneMappingType = Configuration.TONEMAPPING_ACES;
  else if (curve === 'neutral') config.toneMappingType = Configuration.TONEMAPPING_KHR_PBR_NEUTRAL;
}

/** Keep `materials` untoned where they are drawn unlit; for a loader that marks them after making them. */
export function exemptUnlit(scene: Scene, materials: readonly Material[]): void {
  const state = states.get(scene);
  if (state === undefined) return;
  for (const material of materials) exemptIfUnlit(material, state.untoned);
}

/** Whether a material is drawn unlit: glTF's unlit marking, or lighting switched off. */
export function isUnlit(material: unknown): boolean {
  const m = material as { unlit?: boolean; disableLighting?: boolean } | null | undefined;
  return m?.unlit === true || m?.disableLighting === true;
}

/** Whether a material is drawn through no curve: unlit, or the world's background (a panorama's dome). */
export function isUntoned(material: unknown): boolean {
  return isUnlit(material) || (material as { getClassName?: () => string } | null)?.getClassName?.() === 'BackgroundMaterial';
}

function exemptIfUnlit(material: Material, untoned: ImageProcessingConfiguration): void {
  const m = material as Material & { imageProcessingConfiguration?: ImageProcessingConfiguration };
  if (!isUntoned(m) || !('imageProcessingConfiguration' in m) || m.imageProcessingConfiguration === untoned) return;
  m.imageProcessingConfiguration = untoned;
}
