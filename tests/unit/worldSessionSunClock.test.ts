// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's sun and clock through the session. The script engine keeps
 * them and hands them to the session as it starts; what a script then sets
 * is what the world's planets read, each world has its own, and a world
 * whose script sets neither hands its planets none. The engine is stood in
 * for here: it makes the sun and clock and hands them over, as the real
 * one does (worldApiSunClock.test.ts), and runs no script.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import { createWorldSky, type WorldSky } from '../../src/scene/worldSky';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

const planetWorld = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet" version="4.0">
  <metadata><title>p</title><profile>planet</profile><script src="a.js"/></metadata>
  <environment>
    <planet:planet src="planet.json" radius="25000"/>
    <primitive tag="craft" shape="cube"><transform><position x="0" y="1" z="5"/></transform></primitive>
  </environment>
</veml>`;

function routed(routes: Record<string, string>): typeof fetch {
  return (async (req: RequestInfo | URL) => {
    const url = String(req).split('#')[0]!;
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

interface Created {
  worldSun?: () => readonly [number, number, number] | null;
  worldClock?: () => { timeS: number; rate: number } | null;
}

/** A planet system that keeps what the session made it with. */
function recordingPlanets() {
  const created: Created[] = [];
  const loader = async () => ({
    createPlanetSystem: async (o: Created) => {
      created.push(o);
      return {
        arrival: { feet: new Vector3(0, 0, 0), yaw: 0, pitch: 0 },
        attachController: () => {},
        walkableMeshes: () => [],
        waterAt: () => null,
        tick: () => {},
        wheel: () => {},
        idle: async () => {},
        dispose: () => {},
        addPlanet: async () => {},
        settled: () => {},
        seeking: () => false,
        flySpeed: () => 5,
        gravity: () => 9.81,
        worldFrame: () => null,
      };
    },
  });
  return { created, loader: loader as never };
}

const engines: NullEngine[] = [];
const sessions: WorldSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
  for (const e of engines.splice(0)) e.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function session() {
  const engine = new NullEngine();
  engines.push(engine);
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const noWorld: ActiveView = { scene: noScene, camera, controller: createFirstPersonController(noScene, camera, input, Vector3.Zero(), () => []) };
  /** The sun and clock each world's script engine made, in the order the worlds opened. */
  const skies: WorldSky[] = [];
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions) => {
      const sky = createWorldSky(() => 0);
      skies.push(sky);
      options?.onWorldSky?.(sky);
      return { runScript: () => null, evaluate: () => ({ ok: true, value: null }), dispatch: () => null, expose: () => {}, deferResume: () => {}, tick: () => {}, dispose: () => {} };
    },
  };
  const planets = recordingPlanets();
  const s = createWorldSession({ engine, input, noWorld, sandboxLoader: async () => module, planetLoader: planets.loader });
  sessions.push(s);
  return { s, planets, skies };
}

/** The sun and clock of the `count`th world opened, once its script engine has started. */
async function skyOf(skies: WorldSky[], count: number): Promise<WorldSky> {
  const until = Date.now() + 2000;
  while (skies.length < count) {
    if (Date.now() > until) throw new Error('the script engine never started');
    await new Promise((r) => setTimeout(r, 5));
  }
  return skies[count - 1]!;
}

describe('a world’s sun and clock, from its script to its planets', () => {
  it('hands the planets none until the script sets them, then what it set, and none again after null', async () => {
    vi.stubGlobal('fetch', routed({ 'world.veml': planetWorld, 'a.js': '' }));
    const t = session();
    await t.s.loadWorld('https://worlds.example/p/world.veml');
    const made = t.planets.created[0]!;
    const sky = await skyOf(t.skies, 1);
    expect(made.worldSun!()).toBeNull();
    expect(made.worldClock!()).toBeNull();

    expect(sky.setSun({ x: 0, y: 0, z: 4 })).toBe(true);
    expect(made.worldSun!()).toEqual([0, 0, 1]);

    expect(sky.setClock(1_800_000_000, 1000)).toBe(true);
    expect(made.worldClock!()).toEqual({ timeS: 1_800_000_000, rate: 1000 });

    expect(sky.setSun(null)).toBe(true);
    expect(sky.setClock(null)).toBe(true);
    expect(made.worldSun!()).toBeNull();
    expect(made.worldClock!()).toBeNull();
  });

  it('gives each world its own: the next starts with neither, and setting one does not set the other', async () => {
    vi.stubGlobal('fetch', routed({ 'world.veml': planetWorld, 'a.js': '' }));
    const t = session();
    await t.s.loadWorld('https://worlds.example/p/world.veml');
    const first = await skyOf(t.skies, 1);
    first.setSun({ x: 1, y: 0, z: 0 });
    first.setClock(5, 1000);
    await t.s.loadWorld('https://worlds.example/q/world.veml');
    const second = await skyOf(t.skies, 2);
    expect(t.planets.created).toHaveLength(2);
    expect(second).not.toBe(first);
    expect(t.planets.created[1]!.worldSun!()).toBeNull();
    expect(t.planets.created[1]!.worldClock!()).toBeNull();
    second.setSun({ x: 0, y: 1, z: 0 });
    expect(t.planets.created[1]!.worldSun!()).toEqual([0, 1, 0]);
    expect(t.planets.created[0]!.worldSun!()).toEqual([1, 0, 0]);
  });
});
