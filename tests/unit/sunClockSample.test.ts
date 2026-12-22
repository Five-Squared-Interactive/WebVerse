// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sample world in tests/fixtures/sun-clock does what it is for: it is a
 * planet world a shell can read, its terrain is one glTF tile with solid
 * ground, and its script, run in the real sandbox, sets the world's sun
 * every frame, runs the world's clock a thousand times fast, and gives one
 * box less than all of the sun's light. Nothing is drawn here.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import type { WorldSky } from '../../src/scene/worldSky';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'sun-clock');
const URL_ = 'https://worlds.example/sun-clock/world.veml';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

describe('the sun and clock sample world', () => {
  it('is a planet world with a script, two boxes, and a description that names its terrain', () => {
    const r = parseWorld40Xml(readFileSync(join(dir, 'world.veml'), 'utf8'), URL_);
    if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
    expect(r.report.warnings.map((w) => w.name)).toEqual([]);
    expect(r.document.environment.planet).toMatchObject({ radius: 25000, dayLength: 1200, time: 12 });
    expect(r.document.metadata.scripts.map((s) => s.raw)).toEqual(['world.js']);
    const description = readPlanetDescription(JSON.parse(readFileSync(join(dir, 'planet.json'), 'utf8')), 'https://worlds.example/sun-clock/planet.json');
    expect(description.ok && description.description.terrain).toBe('https://worlds.example/sun-clock/terrain/tileset.json');
    const tileset = JSON.parse(readFileSync(join(dir, 'terrain', 'tileset.json'), 'utf8'));
    expect(tileset.root.boundingVolume.sphere).toEqual([0, 0, 0, 25000]);
    expect(tileset.root.content.uri).toBe('sphere.glb');
  });

  it('has one terrain tile: a binary glTF whose material is the solid `ground`', () => {
    const glb = readFileSync(join(dir, 'terrain', 'sphere.glb'));
    expect(glb.readUInt32LE(0)).toBe(0x46546c67);
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
    expect(json.materials.map((m: { name: string }) => m.name)).toEqual(['ground']);
    expect(json.buffers[0].byteLength).toBe(glb.length - 20 - glb.readUInt32LE(12) - 8);
  });

  it('runs: its script sets the sun every frame, the clock at a thousand times, and dims the one box', () => {
    let sky: WorldSky | undefined;
    const shares: [string, number][] = [];
    const host = {
      get: (id: string) => (id === 'dimmed' || id === 'lit' ? id : null),
      entitySetSunlight: (id: string, share: number) => (shares.push([id, share]), true),
      entityGetSunlight: () => shares.at(-1)?.[1] ?? 1,
    } as unknown as EntityApiHost;
    // The visitor's time is held still and moved by hand. At a thousand times fast, each millisecond the script
    // takes to run would otherwise be a second of the world's, and how many pass depends on the machine.
    const START_MS = Date.UTC(2026, 0, 1, 9);
    vi.useFakeTimers({ toFake: ['Date', 'performance'], now: START_MS });
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: host, onWorldSky: (made) => (sky = made) });
    try {
      expect(sandbox.runScript(readFileSync(join(dir, 'world.js'), 'utf8'), 'world.js')).toBeNull();
      // The world's clock is the visitor's date as the script ran, and none of it has passed yet.
      expect(sky!.clock()).toEqual({ timeS: START_MS / 1000, rate: 1000 });
      // The sun is set from the frame callback, not before it.
      expect(sky!.sun()).toBeNull();
      for (let i = 0; i < 5; i++) sandbox.tick(16);
      const first = sky!.sun()!;
      expect(Math.hypot(first[0], first[1], first[2])).toBeCloseTo(1, 12);
      expect(first[1]).toBeGreaterThan(0);
      // A little of the visitor's time is a thousand times as much of the world's: the next frame's sun has moved.
      vi.advanceTimersByTime(30);
      expect(sky!.clock()!.timeS).toBeCloseTo(START_MS / 1000 + 30, 6);
      sandbox.tick(16);
      const next = sky!.sun()!;
      expect(Math.hypot(next[0] - first[0], next[2] - first[2])).toBeGreaterThan(1e-4);
      expect(shares).toHaveLength(6);
      for (const [id, share] of shares) {
        expect(id).toBe('dimmed');
        expect(share).toBeGreaterThanOrEqual(0);
        expect(share).toBeLessThanOrEqual(1);
      }
    } finally {
      sandbox.dispose();
      vi.useRealTimers();
    }
  });
});
