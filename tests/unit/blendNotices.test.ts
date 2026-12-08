// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the card says of a .blend that did convert: how much of it is in the
 * world, what was switched off in Blender, what did not come with the file,
 * and what a world has no way to carry.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MANY_LIGHTS, blenderNotices } from '../../src/import/blendNotices';

describe('what was switched on in Blender', () => {
  it('a file with everything shown says how many objects are in the world, and nothing else', () => {
    expect(blenderNotices({ visibility: { shown: 12, leftOut: 0 }, deadReferences: [], missingLibraries: [], warnings: [], leftOutKinds: {}, lightCount: 3 })).toEqual([
      '12 objects from the file are in the world.',
    ]);
    expect(blenderNotices({ visibility: { shown: 1, leftOut: 0 } })).toEqual(['1 object from the file is in the world.']);
  });

  it('a report from an older export, with none of this in it, says nothing', () => {
    expect(blenderNotices({})).toEqual([]);
  });

  it('nothing shown and much left out: the world is empty, why, and what to do', () => {
    expect(blenderNotices({ visibility: { shown: 0, leftOut: 912 } })).toEqual([
      'Nothing in this file is switched on in Blender, so the world is empty. 912 objects are hidden or in a collection that is switched off. Show them in Blender, save, and open the file again.',
    ]);
  });

  it('one hidden object is said in the singular', () => {
    expect(blenderNotices({ visibility: { shown: 0, leftOut: 1 } })[0]).toContain('1 object is hidden or in a collection that is switched off.');
  });

  it('nothing shown and nothing left out: the file has nothing to show', () => {
    expect(blenderNotices({ visibility: { shown: 0, leftOut: 0 } })).toEqual(['This file has no objects to show, so the world is empty.']);
  });

  it('some shown and some left out: how many of each', () => {
    expect(blenderNotices({ visibility: { shown: 15, leftOut: 850 } })).toEqual([
      'Only what is switched on in Blender is in the world: 15 objects. 850 more are hidden or in a collection that is switched off, and left out.',
    ]);
    expect(blenderNotices({ visibility: { shown: 1, leftOut: 1 } })[0]).toBe(
      'Only what is switched on in Blender is in the world: 1 object. 1 more is hidden or in a collection that is switched off, and left out.',
    );
  });
});

describe('what did not come with the file', () => {
  it('missing textures are counted and named by file name, never by the path they had', () => {
    const [line] = blenderNotices({ deadReferences: ['G:\\3d_Assets\\wood\\oak.png', '//textures/tile.jpg'] });
    expect(line).toBe(
      '2 textures were not found: oak.png, tile.jpg. What uses them is pink, as in Blender. Pack them into the file (File, External Data, Pack Resources) and open it again.',
    );
    expect(line).not.toMatch(/G:|3d_Assets|\/\//);
  });

  it('more than three are named by the first three and a count', () => {
    const [line] = blenderNotices({ deadReferences: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'] });
    expect(line).toContain('5 textures were not found: a.png, b.png, c.png and 2 more.');
  });

  it('one texture is said in the singular, and the same file twice is one', () => {
    expect(blenderNotices({ deadReferences: ['C:/a/oak.png', 'D:/b/oak.png'] })[0]).toContain('1 texture was not found: oak.png.');
  });

  it('a missing library is named, with what it means and what to do', () => {
    expect(blenderNotices({ missingLibraries: ['furniture.blend'] })).toEqual([
      'This file links 1 library that did not come with it: furniture.blend. What it takes from there is not in the world. Make it local in Blender (Object, Relations, Make Local, All) and open the file again.',
    ]);
    expect(blenderNotices({ missingLibraries: ['a.blend', 'b.blend'] })[0]).toContain('This file links 2 libraries that did not come with it: a.blend, b.blend.');
  });

  it('a library the file links twice is one library', () => {
    expect(blenderNotices({ missingLibraries: ['kit.blend', 'C:/assets/kit.blend'] })[0]).toContain('This file links 1 library that did not come with it: kit.blend.');
  });
});

describe('what a world has no way to carry', () => {
  it('kinds of object with no place in a world are counted by kind, with fog and smoke', () => {
    expect(blenderNotices({ leftOutKinds: { volume: 2, 'point cloud': 1, 'hair curves': 1, 'grease pencil': 3, 'particle hair': 1 }, volumeObjects: ['FogBox'] })).toEqual([
      'Left out, because a world has no way to carry them: 2 volumes, 1 point cloud, 1 set of hair curves, 3 grease pencil drawings, 1 object with particle hair, 1 object made only of fog or smoke.',
    ]);
  });

  it('a kind this page has no words for is still said, as the script named it', () => {
    expect(blenderNotices({ leftOutKinds: { lattice: 2, volume: 0 } })).toEqual(['Left out, because a world has no way to carry them: 2 lattice.']);
  });

  it('objects that came out with no shape are named, with why', () => {
    expect(blenderNotices({ emptyObjects: ['BecomesVolume'] })).toEqual([
      '1 object came out with no shape: BecomesVolume. Geometry Nodes that end in a volume, points or curves cannot be carried.',
    ]);
  });

  it('images kept in tiles are said to be carried by their first tile', () => {
    expect(blenderNotices({ tiledImages: ['Hull'] })).toEqual(['1 image is kept in tiles (UDIM): Hull. Only the first tile is carried.']);
  });

  it('lost shape keys, lost transparency and failed bakes are each said, by name', () => {
    expect(blenderNotices({ shapeKeysLost: [{ name: 'Face' }], alphaLost: ['Leaf', 'Fence'], bakeFailures: [{ name: 'Rust' }] })).toEqual([
      'The shape keys of 1 object could not be kept through its modifiers: Face.',
      '2 materials lost their transparency, which is made by nodes and not a picture: Leaf, Fence.',
      '1 material could not be baked and may look plain: Rust.',
    ]);
  });

  it('a sky that could not be made into a picture is said once, whichever way it failed', () => {
    for (const warning of ['the sky could not be rendered: no', 'world env texture save failed: Could not write image', "lookdev HDRI 'forest.exr' could not be saved: x"]) {
      expect(blenderNotices({ warnings: [warning, warning] })).toEqual(["The file's sky could not be made into a picture here, so the world has a plain background."]);
    }
  });

  it('speakers this Blender could not convert are said to be silent; a speaker with no sound of its own is not', () => {
    expect(
      blenderNotices({
        warnings: [
          "speaker 'Radio' makes no sound in the world: this Blender cannot convert sound",
          "speaker 'Spare' makes no sound in the world: it has no sound",
          'something else',
        ],
      }),
    ).toEqual(['1 speaker is silent in the world: the converter cannot convert sound.']);
  });

  it('many lights are said; a few are not', () => {
    expect(blenderNotices({ lightCount: MANY_LIGHTS })).toEqual([]);
    expect(blenderNotices({ lightCount: 126 })).toEqual([
      'This file has 126 lights. A world in the browser lights each surface with only a few of them, so it will not be lit as it is in Blender.',
    ]);
  });

  it('says them in one order: what is shown, textures, libraries, what cannot be carried, speakers', () => {
    const lines = blenderNotices({
      visibility: { shown: 2, leftOut: 3 },
      deadReferences: ['a.png'],
      missingLibraries: ['kit.blend'],
      leftOutKinds: { volume: 1 },
      warnings: ["speaker 'S' makes no sound in the world: this Blender cannot convert sound"],
    });
    expect(lines.map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual(['Only what', '1 texture', 'This file', 'Left out,', '1 speaker']);
  });
});

describe('where the lines are said', () => {
  const read = (name: string): string => readFileSync(new URL(`../../src/import/${name}`, import.meta.url), 'utf8');

  it('the page reads them from what Blender reported, keeps them with the world, and tells the window', () => {
    const source = read('blendImport.ts');
    expect(source).toContain('notices = blenderNotices(converted.report);');
    expect(source).toContain('lines: [...summarizeImport(built), ...notices]');
    expect(source).toContain('found?.(notices);');
  });

  it('the converting window says them on the card that says the file is ready', () => {
    expect(read('blendWindow.ts')).toContain("['Go back to WebVerse and press Open it.', ...notices, 'You can close this window.']");
  });
});
