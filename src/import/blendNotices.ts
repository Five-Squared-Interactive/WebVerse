// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a visitor should know about a `.blend` that did convert, as plain
 * lines for the card: how much of it is in the world, what was switched off
 * in Blender, what did not come with the file, and what a world has no way
 * to carry. Each of these makes a world that looks wrong with nothing to say
 * why, and most are something the visitor can put right in Blender.
 *
 * Read from the report the export script writes. Pure.
 */

/** The part of Blender's report these lines are made from. */
export interface BlendFindings {
  visibility?: { shown: number; leftOut: number };
  deadReferences?: readonly string[];
  missingLibraries?: readonly string[];
  warnings?: readonly string[];
  leftOutKinds?: Readonly<Record<string, number>>;
  volumeObjects?: readonly string[];
  emptyObjects?: readonly string[];
  tiledImages?: readonly string[];
  shapeKeysLost?: ReadonlyArray<{ name: string }>;
  alphaLost?: readonly string[];
  bakeFailures?: ReadonlyArray<{ name: string }>;
  lightCount?: number;
}

/** How many names a line lists before it says "and n more". */
const NAMED = 3;
/** More lights than this and the card says a browser will not light the scene as Blender does. */
export const MANY_LIGHTS = 8;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** A file's name without the folders it was in: the report may hold the path it had on the artist's computer. */
const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

function named(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const rest = unique.length - NAMED;
  return unique.slice(0, NAMED).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

/** The kinds of object a world cannot carry, as the export script names them, in the singular and the plural. */
const KINDS: Readonly<Record<string, readonly [string, string]>> = {
  'grease pencil': ['grease pencil drawing', 'grease pencil drawings'],
  volume: ['volume', 'volumes'],
  'point cloud': ['point cloud', 'point clouds'],
  'hair curves': ['set of hair curves', 'sets of hair curves'],
  'particle hair': ['object with particle hair', 'objects with particle hair'],
};

/** Warnings the export script writes when the sky the file has could not be made into a picture. */
const SKY_LOST = /^the sky could not be rendered|^world env texture save failed|^lookdev HDRI .* could not be saved/;

export function blenderNotices(report: BlendFindings): string[] {
  const lines: string[] = [];
  const seen = report.visibility;
  if (seen && seen.shown === 0) {
    lines.push(
      seen.leftOut > 0
        ? `Nothing in this file is switched on in Blender, so the world is empty. ${count(seen.leftOut, 'object is', 'objects are')} hidden or in a collection that is switched off. Show them in Blender, save, and open the file again.`
        : 'This file has no objects to show, so the world is empty.',
    );
  } else if (seen && seen.leftOut > 0) {
    lines.push(
      `Only what is switched on in Blender is in the world: ${count(seen.shown, 'object')}. ${count(seen.leftOut, 'more is', 'more are')} hidden or in a collection that is switched off, and left out.`,
    );
  } else if (seen) {
    lines.push(`${count(seen.shown, 'object')} from the file ${seen.shown === 1 ? 'is' : 'are'} in the world.`);
  }
  const textures = (report.deadReferences ?? []).map(fileName);
  if (textures.length > 0) {
    lines.push(
      `${count(new Set(textures).size, 'texture was', 'textures were')} not found: ${named(textures)}. What uses them is pink, as in Blender. Pack them into the file (File, External Data, Pack Resources) and open it again.`,
    );
  }
  const libraries = [...new Set((report.missingLibraries ?? []).map(fileName))];
  if (libraries.length > 0) {
    lines.push(
      `This file links ${count(libraries.length, 'library', 'libraries')} that did not come with it: ${named(libraries)}. What it takes from there is not in the world. Make it local in Blender (Object, Relations, Make Local, All) and open the file again.`,
    );
  }
  const kinds = Object.entries(report.leftOutKinds ?? {})
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => count(n, ...(KINDS[kind] ?? [kind, kind])));
  const fog = (report.volumeObjects ?? []).length;
  if (fog > 0) kinds.push(count(fog, 'object made only of fog or smoke', 'objects made only of fog or smoke'));
  if (kinds.length > 0) lines.push(`Left out, because a world has no way to carry them: ${kinds.join(', ')}.`);
  const empty = report.emptyObjects ?? [];
  if (empty.length > 0) {
    lines.push(`${count(empty.length, 'object', 'objects')} came out with no shape: ${named(empty)}. Geometry Nodes that end in a volume, points or curves cannot be carried.`);
  }
  const tiled = report.tiledImages ?? [];
  if (tiled.length > 0) lines.push(`${count(tiled.length, 'image is', 'images are')} kept in tiles (UDIM): ${named(tiled)}. Only the first tile is carried.`);
  const keys = (report.shapeKeysLost ?? []).map((k) => k.name);
  if (keys.length > 0) lines.push(`The shape keys of ${count(keys.length, 'object', 'objects')} could not be kept through its modifiers: ${named(keys)}.`);
  const alpha = report.alphaLost ?? [];
  if (alpha.length > 0) {
    lines.push(`${count(alpha.length, 'material', 'materials')} lost ${alpha.length === 1 ? 'its' : 'their'} transparency, which is made by nodes and not a picture: ${named(alpha)}.`);
  }
  const unbaked = (report.bakeFailures ?? []).map((b) => b.name);
  if (unbaked.length > 0) lines.push(`${count(unbaked.length, 'material', 'materials')} could not be baked and may look plain: ${named(unbaked)}.`);
  const warnings = report.warnings ?? [];
  if (warnings.some((w) => SKY_LOST.test(w))) lines.push("The file's sky could not be made into a picture here, so the world has a plain background.");
  const silent = warnings.filter((w) => w.endsWith('this Blender cannot convert sound')).length;
  if (silent > 0) lines.push(`${count(silent, 'speaker is', 'speakers are')} silent in the world: the converter cannot convert sound.`);
  if ((report.lightCount ?? 0) > MANY_LIGHTS) {
    lines.push(`This file has ${report.lightCount} lights. A world in the browser lights each surface with only a few of them, so it will not be lit as it is in Blender.`);
  }
  return lines;
}
