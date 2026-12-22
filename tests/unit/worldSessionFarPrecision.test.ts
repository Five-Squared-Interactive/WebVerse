// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Every world's scene is drawn about the eye (draft §4.2, Precision), through
 * the session that makes it: a world with no planet, a world that is a
 * planet with the visitor on its ground and a craft in orbit, and the next
 * world after a navigation. A craft 7,000 km from the origin, with the main
 * view attached to it by the script interface, is drawn within 1 mm; in a
 * scene made the old way it is most of a metre off.
 */
import '../helpers/doublePrecision';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { ENGINE_PRECISION_OPTIONS } from '../../src/engine/engineChoice';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { EntityApiHost, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { add, corners, dist, drawnAt, drawsDuring, probeMaterial, probeReady, scale, trulyAt, turn, unit, type Q4, type V3 } from '../helpers/drawn';

const LEO_M = 7_000_000;
const EARTH_RADIUS_M = 6_371_000;
const MM = 1e-3;
const DIR = unit([0.62, 0.35, 0.7]);
const ALONG = unit([DIR[2], 0, -DIR[0]]);
const JUNK: V3 = [0.123456789, 0.987654321, 0.555555555];
const OFFSET: V3 = [0, 2, -15];
const CRAFT_AT = add(scale(DIR, LEO_M), JUNK);
const STATION_AT = add(add(CRAFT_AT, scale(ALONG, 40)), scale(DIR, 5));

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

const things = `
    <primitive tag="craft" shape="cube"><transform><position x="0" y="1" z="5"/><scale x="4" y="3" z="10"/></transform></primitive>
    <primitive tag="station" shape="cube"><transform><position x="9" y="1" z="5"/><scale x="6" y="6" z="6"/></transform></primitive>`;

const plain = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title><script src="a.js"/></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>${things}
  </environment>
</veml>`;

const planet = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet" version="4.0">
  <metadata><title>p</title><profile>planet</profile><script src="a.js"/></metadata>
  <environment>
    <planet:planet src="planet.json" radius="${EARTH_RADIUS_M}"/>${things}
  </environment>
</veml>`;

function routed(routes: Record<string, string>): typeof fetch {
  return (async (req: RequestInfo | URL) => {
    const url = String(req).split('#')[0]!;
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

/** The hosts the session hands the sandbox, captured; the script itself is not run. */
function capturingSandbox() {
  const captured: { options?: SandboxOptions } = {};
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions) => {
      captured.options = options;
      return { runScript: () => null, evaluate: () => ({ ok: true, value: null }), dispatch: () => null, expose: () => {}, deferResume: () => {}, tick: () => {}, dispose: () => {} };
    },
  };
  return { captured, loader: async () => module };
}

/** The frame a planet that holds the visitor gives the root world: turned, and shifted by the planet's radius. */
const FRAME_TURN_Q = Quaternion.RotationYawPitchRoll(1.1, -0.4, 0.25);
const FRAME_TURN: Q4 = [FRAME_TURN_Q.x, FRAME_TURN_Q.y, FRAME_TURN_Q.z, FRAME_TURN_Q.w];
/** The visitor stands on the ground about ten degrees from under the craft. */
const FEET_WAY = unit(add(DIR, scale(ALONG, 0.17)));
const FRAME_SHIFT = scale(turn(FRAME_TURN, scale(FEET_WAY, EARTH_RADIUS_M)), -1);
const toScene = (p: V3): V3 => add(turn(FRAME_TURN, p), FRAME_SHIFT);

/** A planet system that does what the real one does to the root world's entities and nothing else. */
function anchoredPlanets() {
  let node: TransformNode | undefined;
  const loader = async () => ({
    createPlanetSystem: async (o: { scene: Scene; worldNodes?: () => readonly TransformNode[] }) => {
      node = new TransformNode('planet-world', o.scene);
      node.rotationQuaternion = FRAME_TURN_Q.clone();
      node.position.set(FRAME_SHIFT[0], FRAME_SHIFT[1], FRAME_SHIFT[2]);
      const frame = node;
      const adopt = (): void => {
        for (const n of o.worldNodes?.() ?? []) if (!n.parent && n !== frame) n.parent = frame;
      };
      adopt();
      return {
        arrival: { feet: new Vector3(0, 0, 0), yaw: 0, pitch: 0 },
        attachController: () => {},
        walkableMeshes: () => [],
        waterAt: () => null,
        tick: adopt,
        wheel: () => {},
        idle: async () => {},
        dispose: () => frame.dispose(),
        addPlanet: async () => {},
        settled: () => {},
        seeking: () => false,
        flySpeed: () => 5,
        gravity: () => 9.81,
        worldFrame: () => frame,
      };
    },
  });
  return { loader: loader as never };
}

const engines: NullEngine[] = [];
const sessions: WorldSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
  for (const e of engines.splice(0)) e.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function session(o: { planetLoader?: never; floatingOrigin?: boolean } = {}) {
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const noWorld: ActiveView = { scene: noScene, camera, controller: createFirstPersonController(noScene, camera, input, Vector3.Zero(), () => []) };
  const sandbox = capturingSandbox();
  const s = createWorldSession({
    engine,
    input,
    noWorld,
    sandboxLoader: sandbox.loader,
    ...(o.planetLoader ? { planetLoader: o.planetLoader } : {}),
    ...(o.floatingOrigin === undefined ? {} : { floatingOrigin: o.floatingOrigin }),
  });
  sessions.push(s);
  return { s, host: () => sandbox.captured.options!.entityApi as EntityApiHost };
}

/**
 * In the world now loaded: the craft and the station put 7,000 km out, the
 * main view attached to the craft, one frame drawn. Answers how far off the
 * worst corner of either is drawn. `frame` is where the world's coordinates
 * lie in the scene (a planet world's are turned and shifted).
 */
async function farOff(s: WorldSession, host: EntityApiHost, frame: (p: V3) => V3 = (p) => p): Promise<number> {
  const scene = s.active().scene;
  const probe = probeMaterial(scene);
  const craft = host.getByTag('craft')!;
  const station = host.getByTag('station')!;
  const wear = (tag: string): void => {
    const mesh = scene.meshes.find((m) => m.name.includes(tag)) as AbstractMesh;
    mesh.name = tag;
    mesh.material = probe;
    mesh.alwaysSelectAsActiveMesh = true;
  };
  wear('craft');
  wear('station');
  // In the entity's parent's axes, which for a top-level entity are the world's.
  expect(host.setPosition(craft, { x: CRAFT_AT[0], y: CRAFT_AT[1], z: CRAFT_AT[2] }, true)).toBe(true);
  expect(host.setPosition(station, { x: STATION_AT[0], y: STATION_AT[1], z: STATION_AT[2] }, true)).toBe(true);
  expect(host.cameraAttachToEntity!(craft, { x: OFFSET[0] / 4, y: OFFSET[1] / 3, z: OFFSET[2] / 10 })).toBe(true);
  s.updateFollowers();
  await probeReady(scene, probe);
  s.updateFollowers();
  const eye = frame(add(CRAFT_AT, OFFSET));
  let most = 0;
  const draws = drawsDuring(scene, probe, () => scene.render());
  expect(draws.map((d) => d.mesh).sort()).toEqual(['craft', 'station']);
  for (const d of draws) {
    const centre = d.mesh === 'craft' ? CRAFT_AT : STATION_AT;
    const size: V3 = d.mesh === 'craft' ? [4, 3, 10] : [6, 6, 6];
    for (const c of corners(1, 1, 1)) {
      const truly = frame(add(centre, [c[0] * size[0], c[1] * size[1], c[2] * size[2]]));
      most = Math.max(most, dist(drawnAt(d, c), trulyAt(d, truly, eye)));
    }
  }
  return most;
}

describe("a world's scene is drawn about the eye", () => {
  it('in a world with no planet, and in the next world after a navigation', async () => {
    vi.stubGlobal('fetch', routed({ 'one/index.veml': plain, 'two/index.veml': plain, 'a.js': '1;' }));
    const { s, host } = session();
    expect((await s.loadWorld('https://w.example/one/index.veml')).ok).toBe(true);
    const first = s.active().scene;
    expect(first.floatingOriginMode).toBe(true);
    expect(await farOff(s, host())).toBeLessThan(MM);
    expect((await s.loadWorld('https://w.example/two/index.veml')).ok).toBe(true);
    expect(s.active().scene).not.toBe(first);
    expect(s.active().scene.floatingOriginMode).toBe(true);
    expect(await farOff(s, host())).toBeLessThan(MM);
  });

  it('in a planet world, the visitor on the ground of an Earth-sized planet and the craft 7,000 km from its centre', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': planet, 'a.js': '1;' }));
    const { s, host } = session({ planetLoader: anchoredPlanets().loader });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(s.active().scene.floatingOriginMode).toBe(true);
    expect(s.active().scene.getTransformNodeByName('planet-world')).not.toBeNull();
    expect(await farOff(s, host(), toScene)).toBeLessThan(MM);
    // A script is told the craft's place in the world, and moves it by one: the scene's, about the visitor on the
    // ground, are millions of metres from either.
    const craft = host().getByTag('craft')!;
    const told = host().getPosition(craft, false)!;
    expect(dist([told.x, told.y, told.z], CRAFT_AT)).toBeLessThan(1e-6);
    const on = add(CRAFT_AT, scale(ALONG, 128));
    expect(host().setPosition(craft, { x: on[0], y: on[1], z: on[2] }, false)).toBe(true);
    const mesh = s.active().scene.meshes.find((m) => m.name === 'craft')!;
    mesh.computeWorldMatrix(true);
    const drawnAtPlace = mesh.getAbsolutePosition();
    expect(dist([drawnAtPlace.x, drawnAtPlace.y, drawnAtPlace.z], toScene(on))).toBeLessThan(1e-6);
    expect(dist([drawnAtPlace.x, drawnAtPlace.y, drawnAtPlace.z], on)).toBeGreaterThan(1_000_000);
  });

  it('a scene made without it draws the same craft most of a metre off', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': plain, 'a.js': '1;' }));
    const { s, host } = session({ floatingOrigin: false });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(s.active().scene.floatingOriginMode).toBe(false);
    expect(await farOff(s, host())).toBeGreaterThan(0.5);
  });
});
