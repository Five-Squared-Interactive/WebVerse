// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether a world gets the shell's default look (profiles/lighting.md, "The shell's default look").
 *
 * The default look is for a world that says nothing about how it looks: the tone curve, a sun that casts shadows,
 * the graded ambient light, ambient occlusion where the device draws it, primitives with a soft highlight, and
 * surfaces drawn unlit kept out of the default sun's shadows. A world that declares any part of its own look keeps
 * the view it had before the default look existed, apart from a curve its `tone` asks for. What declares a look:
 *
 * - a light: one of the document's own, at any depth or level, or the `lighting` profile, under which its models'
 *   lights count (whether or not any arrive);
 * - an environment map, or a sky (a `background panorama`, or the `sky` profile's sky);
 * - a `hints:view` look attribute (`LOOK_HINTS`) other than `auto`; the view's other attributes (how much detail is
 *   drawn, the camera's planes and field of view, the shadows' reach) are about the device and the camera, not how
 *   the world looks, and declare nothing;
 * - a planet (the `planet` profile), whose presentation brings its own sky and sun.
 *
 * Decided from the document, before anything is built, so the curve is set before the first material compiles. A
 * light that arrives later (included content, a script) stands the default look down from then on (worldSession);
 * the world keeps the plain lighting any lightless world has.
 * Main-bundle, zero Babylon imports.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { VemlEntity, VemlEnvironment } from '../../veml/documentModel';

/** The `hints:view` attributes that say how a world looks. */
export const LOOK_HINTS = ['tone', 'exposure', 'adaptation-speed', 'exposure-min', 'exposure-max', 'bloom', 'sun-flare', 'sunbeams', 'grade'] as const;
const LOOK_KEYS: readonly string[] = LOOK_HINTS.map((name) => `view.${name}`);

interface LookDocument {
  metadata: { profiles?: string[] };
  environment: VemlEnvironment;
}

const hasLight = (entities: readonly VemlEntity[]): boolean =>
  entities.some((e) => e.type === 'light' || hasLight(e.children) || (e.lodLevels ?? []).some((level) => hasLight(level.entities)));

/** Whether the document declares any part of its own look. */
export function declaresLook(doc: LookDocument): boolean {
  if (doc.metadata.profiles?.includes('lighting')) return true;
  const env = doc.environment;
  if (env.planet !== undefined) return true;
  const bg = env.background;
  if (bg !== undefined && (bg.kind !== 'color' || bg.environmentMap !== undefined)) return true;
  for (const [name, value] of Object.entries(env.clientHints ?? {})) {
    if (LOOK_KEYS.includes(name) && value !== 'auto') return true;
  }
  return hasLight(env.entities);
}

/** The default sun's name in the shadow report (`state().shadows`). */
export const DEFAULT_SUN_SHADOW_TAG = 'default-sun';

/** A primitive's material, by what its highlight needs. */
interface Highlighted {
  specularColor: { set(r: number, g: number, b: number): unknown };
  specularPower: number;
}

/**
 * Under the default look a primitive's highlight is dim and broad, as a painted or plastic surface has, so a shape
 * reads by its light and shade rather than by a hot white spot; otherwise it is the material's own full white one.
 */
export const PRIMITIVE_SPECULAR = 0.15;
export const PRIMITIVE_SPECULAR_POWER = 32;
const FULL_SPECULAR = 1;
const FULL_SPECULAR_POWER = 64;

/** The scenes drawn with the default look, each with the primitives whose highlight it softened. */
const lookScenes = new WeakMap<Scene, Set<Highlighted>>();

/** Mark whether `scene` is drawn with the default look; standing it down gives softened primitives their full highlight. */
export function setDefaultLook(scene: Scene, on: boolean): void {
  if (on) {
    if (!lookScenes.has(scene)) lookScenes.set(scene, new Set());
    return;
  }
  for (const m of lookScenes.get(scene) ?? []) {
    m.specularColor.set(FULL_SPECULAR, FULL_SPECULAR, FULL_SPECULAR);
    m.specularPower = FULL_SPECULAR_POWER;
  }
  lookScenes.delete(scene);
}

/** Whether `scene` is drawn with the default look. */
export const hasDefaultLook = (scene: Scene): boolean => lookScenes.has(scene);

/** Give a primitive's material the default look's highlight, where its scene has the default look. */
export function softenHighlight(material: Highlighted, scene: Scene): void {
  const softened = lookScenes.get(scene);
  if (!softened) return;
  material.specularColor.set(PRIMITIVE_SPECULAR, PRIMITIVE_SPECULAR, PRIMITIVE_SPECULAR);
  material.specularPower = PRIMITIVE_SPECULAR_POWER;
  softened.add(material);
}
