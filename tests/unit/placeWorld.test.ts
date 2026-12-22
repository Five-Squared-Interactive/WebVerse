// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The choices after a model is dropped, carried all the way: the card's
 * options through the converter the tab runs, into the world's own
 * document, read back by this client's own parser and, where it is about
 * light, built into a scene. What is checked is what the saved folder holds
 * and what a fresh open of it reads.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { buildWorld as convert, type BuiltWorld } from '@fivesqd/ingest/browser';
import { AS_MADE, changePlace, placeOptions, worldOptionsOf, type PlaceChange, type PlaceChoices } from '../../src/import/placeChoices';
import { parseWorld40Xml, sunDirectionOf } from '../../src/veml/parse40';
import { spawnYawFromQuaternion } from '../../src/scene/spawnResolve';
import { buildWorld } from '../../src/scene/buildWorld';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlDocument, VemlEntity } from '../../src/veml/documentModel';
import { readGlbBytes } from '../helpers/glb';

const BASE = 'https://worlds.example/mine/index.veml';
const LOBBY = 'https://worlds.example/lobby/index.veml';
const MODEL = { name: 'box.glb', bytes: readGlbBytes('box.glb') };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

const choose = (...changes: PlaceChange[]): PlaceChoices =>
  changes.reduce<PlaceChoices>((c, change) => {
    const next = changePlace(c, change);
    if ('refused' in next) throw new Error(`refused: ${next.refused}`);
    return next;
  }, AS_MADE);

/** The world the tab builds for these choices: the converter as the import frame calls it. */
async function built(choices: PlaceChoices): Promise<BuiltWorld> {
  const options = placeOptions(choices);
  return convert({ ...MODEL, ...(options.sky ? { sky: options.sky } : {}) }, { toolVersion: 'test', title: 'Mine', forceMaterialDefaults: true, ...worldOptionsOf(options) });
}
const textOf = (world: BuiltWorld, path = 'index.veml'): string => new TextDecoder().decode(world.files.find((f) => f.path === path)!.bytes);
function parsed(world: BuiltWorld): VemlDocument {
  const result = parseWorld40Xml(textOf(world), BASE);
  if (!result.ok) throw new Error(JSON.stringify(result.report.errors));
  return result.document;
}
const tagged = (doc: VemlDocument, tag: string): VemlEntity | undefined => doc.environment.entities.find((e) => e.tag === tag);

describe('Daylight', () => {
  it('the world has the sun and the sky; as made has neither', async () => {
    const day = parsed(await built(choose({ kind: 'light', light: 'daylight' })));
    expect(tagged(day, 'sun')).toBeDefined();
    expect(day.environment.background?.kind).toBe('lite-procedural-sky');
    const made = parsed(await built(AS_MADE));
    expect(tagged(made, 'sun')).toBeUndefined();
    expect(made.environment.background?.kind).toBe('color');
  });

  it('the sun disc in the sky is where the light comes from, as this client builds the world', async () => {
    const world = await built(choose({ kind: 'light', light: 'daylight' }));
    const doc = parsed(world);
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      // Every file of the world, served from its folder as a host would.
      const fetchImpl = (async (input: unknown) => {
        const path = new URL(String(input)).pathname.replace('/mine/', '');
        const file = world.files.find((f) => f.path === path);
        if (!file) return new Response(null, { status: 404 });
        return new Response(file.bytes as BodyInit, { status: 200, headers: { 'content-length': String(file.bytes.byteLength) } });
      }) as typeof fetch;
      await buildWorld(doc, scene, createEntityRegistry(), { fetchImpl, honorEmbeddedLights: true });
      const sun = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
      expect(sun).toBeDefined();
      const travel = sun!.parent ? Vector3.TransformNormal(sun!.direction, sun!.parent.computeWorldMatrix(true)) : sun!.direction.clone();
      travel.normalize();
      // Daylight comes down from the sky, never up from under the horizon.
      expect(travel.y).toBeLessThan(-0.5);
      const bg = doc.environment.background;
      if (bg?.kind !== 'lite-procedural-sky') throw new Error('no sky');
      const disc = sunDirectionOf(bg.sky);
      // The disc is where the light comes FROM: opposite the way it travels.
      expect(disc.x).toBeCloseTo(-travel.x, 2);
      expect(disc.y).toBeCloseTo(-travel.y, 2);
      expect(disc.z).toBeCloseTo(-travel.z, 2);
    } finally {
      engine.dispose();
    }
  });
});

describe('Ground to stand on', () => {
  it('the world has the walkable plane, and the start stands on it', async () => {
    const world = await built(choose({ kind: 'ground', on: true }));
    const xml = textOf(world);
    const plane = /<primitive tag="ground" shape="plane"[^>]*>[\s\S]*?<position x="([-\d.e]+)" y="([-\d.e]+)" z="([-\d.e]+)"\/>[\s\S]*?<scale x="([-\d.e]+)" y="[-\d.e]+" z="([-\d.e]+)"\/>/.exec(xml);
    expect(plane, xml).not.toBeNull();
    const [px, py, pz, sx, sz] = plane!.slice(1).map(Number) as [number, number, number, number, number];
    const spawn = parsed(world).environment.spawn!;
    expect(Math.abs(spawn.position.x - px)).toBeLessThan(sx / 2);
    expect(Math.abs(spawn.position.z - pz)).toBeLessThan(sz / 2);
    // Standing on it: at the plane, never under it.
    expect(spawn.position.y).toBeGreaterThanOrEqual(py - 1e-6);
    expect(tagged(parsed(await built(AS_MADE)), 'ground')).toBeUndefined();
  });
});

describe('Start here', () => {
  it('the saved world starts where the visitor stood, facing their way, and a fresh open of it reads that', async () => {
    for (const pose of [
      { x: 2.5, y: 0.25, z: -7, yawDeg: 90 },
      { x: -1, y: 3, z: 4, yawDeg: -135 },
      { x: 0, y: 0, z: 0, yawDeg: 0 },
    ]) {
      const world = await built(choose({ kind: 'ground', on: true }, { kind: 'start', pose }));
      const spawn = parsed(world).environment.spawn!;
      expect(spawn.position).toEqual({ x: pose.x, y: pose.y, z: pose.z });
      const yaw = (spawnYawFromQuaternion(spawn.rotation) * 180) / Math.PI;
      // The document writes numbers to a fixed precision: a hundredth of a degree is far below what a visitor sees.
      expect(Math.abs(((yaw - pose.yawDeg + 540) % 360) - 180), String(pose.yawDeg)).toBeLessThan(0.01);
    }
  });

  it('Reset gives the start back to the framed view', async () => {
    const framed = parsed(await built(AS_MADE)).environment.spawn;
    const reset = parsed(await built(choose({ kind: 'start', pose: { x: 9, y: 9, z: 9, yawDeg: 9 } }, { kind: 'reset' }))).environment.spawn;
    expect(reset).toEqual(framed);
  });
});

describe('Doors', () => {
  it('each door is in the document with its link and its label', async () => {
    const doc = parsed(await built(choose({ kind: 'add-door', url: LOBBY, label: 'Home base' }, { kind: 'add-door', url: 'https://other.example/w/index.veml' })));
    const doors = doc.environment.entities.filter((e) => e.link);
    expect(doors.map((d) => ({ href: d.link!.href, label: d.link!.label }))).toEqual([
      { href: LOBBY, label: 'Home base' },
      { href: 'https://other.example/w/index.veml', label: 'https://other.example/w/index.veml' },
    ]);
  });
});

describe('My own sky', () => {
  it('a PNG and a JPEG each show as the background, from a file in the folder', async () => {
    for (const [name, bytes] of [['dusk.png', PNG], ['dusk.jpg', JPEG]] as const) {
      const world = await built(choose({ kind: 'sky', image: { name, bytes } }));
      const bg = parsed(world).environment.background;
      expect(bg?.kind, name).toBe('panorama');
      const raw = bg?.kind === 'panorama' ? bg.panorama.raw : '';
      expect(world.files.find((f) => f.path === raw)?.bytes, name).toEqual(bytes);
    }
  });

  it('an .hdr changes nothing: the choice is refused before anything is rebuilt', () => {
    const before = choose({ kind: 'light', light: 'daylight' });
    expect(changePlace(before, { kind: 'sky', image: { name: 'studio.hdr', bytes: PNG } })).toEqual({ refused: 'sky-kind' });
  });
});
