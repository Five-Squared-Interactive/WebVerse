// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Which worlds get the shell's default look (profiles/lighting.md): a world that declares no look of its own.
 *
 *  1  A world of floors and models, with fog and other hints, and `tone="auto"` said outright, declares no look.
 *  2  Any of these declares one: a light at any depth or in a level, the `lighting` profile, a panorama, the `sky`
 *     profile's sky, an environment map, a `hints:view` look attribute other than `auto` (`tone` among them), a
 *     planet. The view's detail and camera attributes declare nothing.
 *  3  The look is marked per scene, and standing it down unmarks it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { declaresLook, hasDefaultLook, LOOK_HINTS, setDefaultLook } from '../../src/scene/environment/defaultLook';
import { VIEW_LOOK_HINTS } from '../../src/veml/clientHintsVocabulary';
import { parseWorld40Xml } from '../../src/veml/parse40';
import type { VemlEntity, VemlEnvironment } from '../../src/veml/documentModel';

type Doc = Parameters<typeof declaresLook>[0];

const entity = (type: string, extra: Partial<VemlEntity> = {}): VemlEntity => ({ type, tag: type, children: [], ...extra }) as unknown as VemlEntity;
const doc = (environment: Partial<VemlEnvironment> = {}, profiles: string[] = []): Doc => ({
  metadata: { profiles },
  environment: { entities: [entity('cubemesh'), entity('mesh')], ...environment } as VemlEnvironment,
});

describe('1 — a world that declares no look', () => {
  it('floors and models, a color backdrop, fog, other hints and tone="auto" declare nothing', () => {
    expect(declaresLook(doc())).toBe(false);
    expect(declaresLook(doc({ background: { kind: 'color', color: '#c9d6e2ff' } }))).toBe(false);
    expect(declaresLook(doc({ fog: { amount: 0.15 } as never }, ['fog', 'client-hints']))).toBe(false);
    expect(declaresLook(doc({ clientHints: { 'placements.src': 'placements.json', 'view.tone': 'auto', 'view.exposure': 'auto' } }))).toBe(false);
  });

  it('a grid with a colour backdrop, a haze and a placements hint, read by the parser, declares nothing', () => {
    const text = `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" xmlns:fog="http://www.fivesqd.com/schemas/veml/4.0/profiles/fog" version="4.0">
  <metadata><title>My world</title><profile>client-hints</profile><profile>fog</profile></metadata>
  <environment>
    <background color="#c9d6e2ff"/>
    <entry-point id="default"><position x="0" y="1.8" z="6"/></entry-point>
    <fog:fog amount="0.15" color="#c9d6e2ff" haze="1"/>
    <asset tag="ground" src="ground/grid.glb"/>
    <hints:hints><hints:placements src="placements.json"/></hints:hints>
  </environment>
</veml>`;
    const read = parseWorld40Xml(text, 'https://worlds.example/blank/index.veml');
    if (!read.ok) throw new Error(read.report.errors.map((e) => e.message).join('; '));
    expect(declaresLook(read.document)).toBe(false);
  });
});

describe('2 — what declares a look', () => {
  it('a light, wherever it stands: at the top, inside another entity, or in a level of detail', () => {
    expect(declaresLook(doc({ entities: [entity('light')] }))).toBe(true);
    expect(declaresLook(doc({ entities: [entity('container', { children: [entity('container', { children: [entity('light')] })] })] }))).toBe(true);
    expect(declaresLook(doc({ entities: [entity('lod', { lodLevels: [{ range: 10, entities: [] }, { range: 50, entities: [entity('light')] }] })] }))).toBe(true);
  });

  it("the lighting profile, whose models' lights count whether or not any arrive", () => {
    expect(declaresLook(doc({}, ['lighting']))).toBe(true);
  });

  it('a sky: a panorama, or the sky profile', () => {
    expect(declaresLook(doc({ background: { kind: 'panorama', panorama: { raw: 'sky.png', resolved: 'https://w/sky.png' } } }))).toBe(true);
    expect(declaresLook(doc({ background: { kind: 'lite-procedural-sky', sky: {} } as never }))).toBe(true);
  });

  it('an environment map behind a color backdrop', () => {
    expect(declaresLook(doc({ background: { kind: 'color', color: '#000000ff', environmentMap: { src: 'studio.hdr' } } as never }))).toBe(true);
  });

  it('a hints:view look attribute other than auto, each of them, a tone among them', () => {
    expect([...LOOK_HINTS]).toEqual(['tone', ...VIEW_LOOK_HINTS]);
    const values: Record<string, string> = { tone: 'none', exposure: '1.5', 'adaptation-speed': '2', 'exposure-min': '0.5', 'exposure-max': '2', bloom: '0.4', 'sun-flare': '0.5', sunbeams: '0.5', grade: 'grade.cube' };
    for (const name of LOOK_HINTS) {
      expect(declaresLook(doc({ clientHints: { [`view.${name}`]: values[name]! } })), name).toBe(true);
    }
    expect(declaresLook(doc({ clientHints: { 'view.tone': 'agx' } }))).toBe(true);
  });

  it("the view's other attributes do not: detail, and the camera's planes, field of view and shadow reach", () => {
    for (const [name, value] of [['view.detail-error', '2'], ['view.near', '0.1'], ['view.far', '2000'], ['view.fov', '70'], ['view.shadow-reach', '80']]) {
      expect(declaresLook(doc({ clientHints: { [name!]: value! } })), `${name}=${value}`).toBe(false);
    }
  });

  it('a planet, whose presentation brings its own sky and sun', () => {
    expect(declaresLook(doc({ planet: {} as never }))).toBe(true);
  });
});

describe('3 — marked per scene', () => {
  it('is marked, and unmarked when it stands down', () => {
    const a = new Scene(new NullEngine());
    const b = new Scene(new NullEngine());
    setDefaultLook(a, true);
    expect(hasDefaultLook(a)).toBe(true);
    expect(hasDefaultLook(b)).toBe(false);
    setDefaultLook(a, false);
    expect(hasDefaultLook(a)).toBe(false);
  });
});
