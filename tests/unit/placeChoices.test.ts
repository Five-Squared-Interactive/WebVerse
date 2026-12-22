// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The few choices that make a dropped model a place: sky and light, ground,
 * where visitors start, doors. Each one is a converter option and nothing
 * else, so the world is rebuilt with exactly the options chosen, and what
 * is saved or published carries them in its own document.
 *
 * Also what passes between the page and the frame for them: a rebuild
 * request, a question for the visitor's place, and its answer, each read as
 * a stranger's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AS_MADE,
  MAX_DOORS,
  askPose,
  changePlace,
  isPoseAsk,
  placeOptions,
  placeRequest,
  poseAnswer,
  readPlaceRequest,
  readPoseAnswer,
  worldOptionsOf,
  type PlaceChange,
  type PlaceChoices,
} from '../../src/import/placeChoices';
import { importHandoff, readImportHandoff, readImportModels } from '../../src/import/importHandoff';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const PNG = { name: 'dusk.png', bytes: bytes('PNG') };
const POSE = { x: 1.5, y: 0, z: -4.25, yawDeg: 90 };
const LOBBY = 'https://worlds.example/lobby/index.veml';

/** Apply changes in order, failing the test on a refusal. */
const after = (...changes: PlaceChange[]): PlaceChoices =>
  changes.reduce<PlaceChoices>((c, change) => {
    const next = changePlace(c, change);
    if ('refused' in next) throw new Error(`refused: ${next.refused}`);
    return next;
  }, AS_MADE);

describe('each control asks the converter for exactly its option', () => {
  it('as made asks for nothing', () => {
    expect(placeOptions(AS_MADE)).toEqual({});
  });

  it('Daylight asks for the outdoor sun and its sky; As made takes both away again', () => {
    expect(placeOptions(after({ kind: 'light', light: 'daylight' }))).toEqual({ lighting: 'outdoor', proceduralSky: true });
    expect(placeOptions(after({ kind: 'light', light: 'daylight' }, { kind: 'light', light: 'as-made' }))).toEqual({});
  });

  it('My own sky asks for the picture, and no daylight with it', () => {
    expect(placeOptions(after({ kind: 'light', light: 'daylight' }, { kind: 'sky', image: PNG }))).toEqual({ sky: PNG });
    // Back to daylight: the picture is not sent.
    expect(placeOptions(after({ kind: 'sky', image: PNG }, { kind: 'light', light: 'daylight' }))).toEqual({ lighting: 'outdoor', proceduralSky: true });
  });

  it('the tick asks for the ground, and only while it is ticked', () => {
    expect(placeOptions(after({ kind: 'ground', on: true }))).toEqual({ ground: true });
    expect(placeOptions(after({ kind: 'ground', on: true }, { kind: 'ground', on: false }))).toEqual({});
  });

  it('Start here asks for the entry where the visitor stood, facing their way; Reset asks for none', () => {
    expect(placeOptions(after({ kind: 'start', pose: POSE }))).toEqual({ entry: { position: { x: 1.5, y: 0, z: -4.25 }, yawDeg: 90 } });
    expect(placeOptions(after({ kind: 'start', pose: POSE }, { kind: 'reset' }))).toEqual({});
  });

  it('each door asks for a link with its label; removing one asks for the rest, in order', () => {
    const two = after({ kind: 'add-door', url: LOBBY, label: 'Lobby' }, { kind: 'add-door', url: 'https://a.example/w/' });
    expect(placeOptions(two)).toEqual({ links: [{ url: LOBBY, label: 'Lobby' }, { url: 'https://a.example/w/' }] });
    expect(placeOptions(after({ kind: 'add-door', url: LOBBY, label: 'Lobby' }, { kind: 'add-door', url: 'https://a.example/w/' }, { kind: 'remove-door', index: 0 }))).toEqual({
      links: [{ url: 'https://a.example/w/' }],
    });
    expect(placeOptions(after({ kind: 'add-door', url: LOBBY }, { kind: 'remove-door', index: 0 }))).toEqual({});
  });

  it('every combination asks for each option exactly when it is chosen', () => {
    const lights: PlaceChange[][] = [[], [{ kind: 'light', light: 'daylight' }], [{ kind: 'sky', image: PNG }]];
    for (const light of lights)
      for (const ground of [false, true])
        for (const start of [false, true])
          for (const doors of [0, 1, MAX_DOORS]) {
            const changes: PlaceChange[] = [...light];
            if (ground) changes.push({ kind: 'ground', on: true });
            if (start) changes.push({ kind: 'start', pose: POSE });
            for (let i = 0; i < doors; i++) changes.push({ kind: 'add-door', url: `https://d${i}.example/`, label: `Door ${i}` });
            const o = placeOptions(after(...changes));
            const name = JSON.stringify({ light: light[0]?.kind ?? 'as-made', ground, start, doors });
            expect('lighting' in o, name).toBe(light[0]?.kind === 'light');
            expect('proceduralSky' in o, name).toBe(light[0]?.kind === 'light');
            expect('sky' in o, name).toBe(light[0]?.kind === 'sky');
            expect('ground' in o, name).toBe(ground);
            expect('entry' in o, name).toBe(start);
            expect(o.links?.length ?? 0, name).toBe(doors);
          }
  });

  it('a change never alters the choices it was made from', () => {
    const before = after({ kind: 'add-door', url: LOBBY });
    const copy = JSON.parse(JSON.stringify(before));
    changePlace(before, { kind: 'remove-door', index: 0 });
    changePlace(before, { kind: 'ground', on: true });
    expect(JSON.parse(JSON.stringify(before))).toEqual(copy);
  });
});

describe('what a control refuses, and changes nothing for', () => {
  it('an .hdr or .exr sky: browsers cannot read them', () => {
    for (const name of ['studio.hdr', 'forest.EXR', 'notes.txt', 'sky']) {
      expect(changePlace(AS_MADE, { kind: 'sky', image: { name, bytes: bytes('x') } }), name).toEqual({ refused: 'sky-kind' });
    }
    for (const name of ['dusk.png', 'dusk.jpg', 'dusk.JPEG']) {
      expect('refused' in changePlace(AS_MADE, { kind: 'sky', image: { name, bytes: bytes('x') } }), name).toBe(false);
    }
  });

  it('a door that does not lead to a web address', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///c/world.veml', 'lobby', '', 'https://']) {
      expect(changePlace(AS_MADE, { kind: 'add-door', url }), url).toEqual({ refused: 'door-address' });
    }
  });

  it(`a door past the ${MAX_DOORS}th`, () => {
    const full = after(...Array.from({ length: MAX_DOORS }, (_, i): PlaceChange => ({ kind: 'add-door', url: `https://d${i}.example/` })));
    expect(changePlace(full, { kind: 'add-door', url: LOBBY })).toEqual({ refused: 'doors-full' });
  });

  it('a pose that is not a place', () => {
    expect(changePlace(AS_MADE, { kind: 'start', pose: { x: Number.NaN, y: 0, z: 0, yawDeg: 0 } })).toEqual({ refused: 'pose' });
  });
});

describe('the rebuild request, the frame’s question and its answer', () => {
  const MODELS = [
    { name: 'loft.glb', bytes: bytes('glTF') },
    { name: 'wall.png', bytes: bytes('PNG') },
  ];
  const everything = placeOptions(
    after({ kind: 'sky', image: PNG }, { kind: 'ground', on: true }, { kind: 'start', pose: POSE }, { kind: 'add-door', url: LOBBY, label: 'Lobby' }),
  );

  it('carries the models as any model hand-over does, and the options and name beside them', () => {
    const sent = placeRequest(MODELS, everything, 'My Loft');
    expect(readImportModels(sent)).toEqual(MODELS);
    expect(readPlaceRequest(sent)).toEqual({ options: everything, title: 'My Loft' });
  });

  it('Start here and Reset ask for the view to be kept: the world is made again, and nothing on screen changes', () => {
    expect(readPlaceRequest(placeRequest(MODELS, everything, 'My Loft', undefined, true))).toEqual({ options: everything, title: 'My Loft', keepView: true });
    expect(readPlaceRequest(placeRequest(MODELS, everything, 'My Loft'))).toEqual({ options: everything, title: 'My Loft' });
    expect(readPlaceRequest({ ...(placeRequest(MODELS, everything, 'My Loft') as Record<string, unknown>), keepView: 'yes' })).toBeNull();
  });

  it('a hand-over of models with no place in it is not a rebuild', () => {
    expect(readPlaceRequest({ worldImport: 1, models: MODELS })).toBeNull();
  });

  it('Blender’s output rides with a .blend, so the frame can build it again with no Blender', () => {
    const blender = [
      { path: '/out/scene.glb', bytes: bytes('glTF') },
      { path: '/out/report.json', bytes: bytes('{}') },
    ];
    const sent = placeRequest([{ name: 'room.blend', bytes: new Uint8Array(0) }], {}, 'Room', blender);
    expect(readPlaceRequest(sent)?.blender).toEqual({ '/out/scene.glb': blender[0]!.bytes, '/out/report.json': blender[1]!.bytes });
    for (const path of ['/etc/passwd', '/out/../x', 'out/scene.glb', '/out/a\\b', '/out/']) {
      expect(readPlaceRequest(placeRequest([{ name: 'room.blend', bytes: new Uint8Array(0) }], {}, 'Room', [{ path, bytes: bytes('x') }])), path).toBeNull();
    }
  });

  it('a world handed back from Blender’s window may carry that output; a world without it reads as before', () => {
    const files = [{ path: 'index.veml', bytes: bytes('<veml/>') }];
    const blender = [{ path: '/out/scene.glb', bytes: bytes('glTF') }];
    expect(readImportHandoff(importHandoff('Room', files, blender))).toEqual({ title: 'Room', files, blender });
    expect(readImportHandoff(importHandoff('Room', files))).toEqual({ title: 'Room', files });
  });

  it('refuses options a page could not have made: a door to a script, a fifth door, an .hdr sky, a pose that is no place', () => {
    const base = placeRequest(MODELS, {}, 'x') as Record<string, unknown>;
    const bad: unknown[] = [
      { links: [{ url: 'javascript:alert(1)' }] },
      { links: Array.from({ length: MAX_DOORS + 1 }, (_, i) => ({ url: `https://d${i}.example/` })) },
      { sky: { name: 'studio.hdr', bytes: bytes('x') } },
      { sky: { name: 'dusk.png', bytes: 'not bytes' } },
      { entry: { position: { x: 1, y: Number.POSITIVE_INFINITY, z: 0 }, yawDeg: 0 } },
      { lighting: 'night' },
      { ground: 'yes' },
      'everything',
    ];
    for (const place of bad) expect(readPlaceRequest({ ...base, place }), JSON.stringify(place)).toBeNull();
  });

  it('what is read back holds only the options, never anything else the sender put in', () => {
    const sent: Record<string, unknown> = { ...placeRequest(MODELS, { ground: true }, 'x'), token: 'secret' };
    (sent.place as Record<string, unknown>).script = 'x';
    expect(readPlaceRequest(sent)).toEqual({ options: { ground: true }, title: 'x' });
  });

  it('never throws on a hostile object', () => {
    const hostile = new Proxy({}, { get: () => { throw new Error('no'); } });
    expect(readPlaceRequest(hostile)).toBeNull();
    expect(readPlaceRequest({ worldImport: 1, models: MODELS, place: hostile })).toBeNull();
    expect(readPoseAnswer(hostile)).toBeUndefined();
    expect(isPoseAsk(hostile)).toBe(false);
  });

  it('asks where the visitor is, and reads the answer: a pose, or none when they are not in the world', () => {
    expect(isPoseAsk(askPose())).toBe(true);
    expect(isPoseAsk({ worldImport: 1, ask: 'name' })).toBe(false);
    expect(readPoseAnswer(poseAnswer(POSE))).toEqual(POSE);
    expect(readPoseAnswer(poseAnswer(null))).toBeNull();
    expect(readPoseAnswer({ worldImport: 1, pose: { x: 'a', y: 0, z: 0, yawDeg: 0 } })).toBeUndefined();
    expect(readPoseAnswer(importHandoff('x', [{ path: 'index.veml', bytes: bytes('x') }]))).toBeUndefined();
  });

  it('gives the converter its options with the sky picture taken out, since a picture is an input and not an option', () => {
    expect(worldOptionsOf(everything)).toEqual({ ground: true, entry: everything.entry, links: everything.links });
  });
});

describe('nothing of it loads before the first render', () => {
  const source = (path: string): string => readFileSync(join(__dirname, '../../src', path), 'utf8');
  const staticImports = (text: string): string[] => [...text.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].filter((m) => !/^import\s+type\s/.test(m[0])).map((m) => m[1]!);

  it('the page around the world fetches the section, and its words, only when a file’s card is shown', () => {
    const outer = source('outer/outerPage.ts');
    expect(staticImports(outer).filter((p) => /place/i.test(p))).toEqual([]);
    expect(outer).toContain("import('./placeSection')");
  });

  it('StraightFour reaches the choices only through the import chunk, which it fetches after boot', () => {
    const main = source('main.ts');
    expect(main).not.toMatch(/placeChoices/);
    expect(staticImports(main)).not.toContain('./import/importEntry');
    expect(main).toContain("import('./import/importEntry')");
  });
});
