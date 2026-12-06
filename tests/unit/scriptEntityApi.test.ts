// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the script Entity/World/Camera host over a real
// NullEngine scene + a real EntityRegistry. The host is the ONLY Babylon-touching
// layer; these prove createEntity reuses the scene factories (registry-identical),
// spawns HIDDEN, entity-tree-on-demand parent/children, delete disposes, forged-id
// no-op, GetQueryParam reserved-exclusion, and the camera teleport/orientation seams.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { FreeCamera as FreeCameraClass } from '@babylonjs/core/Cameras/freeCamera';
import type { ScriptInputStateProvider } from '../../src/sandbox/sandboxTypes';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { kelvinToRgb } from '../../src/scene/lightColor';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

import type { VemlBackground } from '../../src/veml/documentModel';
import type { AppliedEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { PhysicsRig } from '../../src/scene/physics/physics';

/** A fake WORLD-owned environment recording the sky-control calls. */
function fakeEnvironment(): AppliedEnvironment & {
  solidColors: Array<{ r: number; g: number; b: number; a: number }>;
  skyTextures: string[];
  backgrounds: VemlBackground[];
} {
  const solidColors: Array<{ r: number; g: number; b: number; a: number }> = [];
  const skyTextures: string[] = [];
  const backgrounds: VemlBackground[] = [];
  return {
    backgrounds,
    setBackground(background): Promise<void> {
      backgrounds.push(background);
      return Promise.resolve();
    },
    info: {
      kind: 'color',
      clearColor: { r: 0, g: 0, b: 0, a: 1 },
      hasEnvironmentTexture: false,
      panorama: false,
      fog: { enabled: false, mode: 'none', color: { r: 0, g: 0, b: 0 }, density: 0 },
      defaultLightingProfileApplied: false,
    },
    dispose(): void {},
    setSolidColorSky(c): void {
      solidColors.push(c);
    },
    setSkyTexture(url): void {
      skyTextures.push(url);
    },
    solidColors,
    skyTextures,
  };
}

/** A fake physics rig that records what the host asks of it. */
function fakePhysics(): PhysicsRig & { calls: Array<[string, ...unknown[]]>; simulated: Set<string>; upright: Map<string, boolean> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const simulated = new Set<string>();
  const upright = new Map<string, boolean>();
  return {
    calls,
    simulated,
    upright,
    setInteraction(id, node, meshes, state, options) {
      calls.push(['setInteraction', id, node, meshes.length, state]);
      upright.set(id, options?.upright ?? false);
      if (state === 'physical') simulated.add(id);
      else simulated.delete(id);
    },
    setProperties(id, props) {
      calls.push(['setProperties', id, props]);
      if (props.gravitational === false) simulated.delete(id);
    },
    hasBody: (id) => simulated.has(id),
    prepare: () => {},
    followRemote: () => {},
    isSimulated: (id) => simulated.has(id),
    launch(id, upMps) {
      calls.push(['launch', id, upMps]);
      return simulated.has(id);
    },
    resting: () => true,
    remove(id) {
      calls.push(['remove', id]);
      simulated.delete(id);
    },
    tick() {},
    step() {},
    ready: () => Promise.resolve(),
    report: () => ({ engine: 'none' as const, dynamic: simulated.size, static: 0, animated: 0 }),
    dispose() {},
  };
}

function setup(opts?: {
  navigate?: (url: string) => void;
  worldUrl?: string;
  environment?: AppliedEnvironment;
  physics?: PhysicsRig;
}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const registry = createEntityRegistry();
  const teleportFeet = vi.fn();
  const setOrientation = vi.fn();
  // The follower seams on the fake controller.
  const setExternalPositionControl = vi.fn();
  const applyExternalCamera = vi.fn();
  const feetPosition = vi.fn(() => new Vector3(0, 0, 0));
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = {
    teleportFeet,
    setOrientation,
    setExternalPositionControl,
    applyExternalCamera,
    feetPosition,
  } as unknown as FirstPersonController;
  // Capture the on-click register/unregister seam (the worldSession-owned
  // entityOnClick map, faked here as a plain Map).
  const onClick = new Map<string, string>();
  const api = createScriptEntityApi({
    scene,
    registry,
    camera,
    controller,
    worldUrl: opts?.worldUrl ?? 'https://host/world.veml?level=3&spawn=1,2,3',
    navigate: opts?.navigate,
    environment: opts?.environment,
    onClickRegister: (id, handler) => onClick.set(id, handler),
    onClickUnregister: (id) => onClick.delete(id),
    physics: opts?.physics,
  });
  return {
    engine,
    scene,
    registry,
    api,
    camera,
    onClick,
    teleportFeet,
    setOrientation,
    setExternalPositionControl,
    applyExternalCamera,
    feetPosition,
    dispose: () => engine.dispose(),
  };
}

describe('scriptEntityApi — createEntity (Story 6.3, AC1)', () => {
  it('creates a primitive registry-identically, spawns HIDDEN, fires onLoaded', () => {
    const t = setup();
    const onLoaded = vi.fn();
    const id = t.api.createEntity(
      { kind: 'cubemesh', color: { r: 1, g: 0, b: 0, a: 1 }, position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, tag: 'c' },
      onLoaded,
    );
    // Registry-identical: a real registered cube entity owning a mesh + material.
    const entry = t.registry.get(id)!;
    expect(entry).toBeDefined();
    expect(entry.type).toBe('cubemesh');
    expect(entry.tag).toBe('c');
    expect(entry.ownedMeshes().length).toBe(1);
    // Spawned HIDDEN (setEnabled(false)) → not visible, not walkable yet.
    expect(t.api.getVisibility(id)).toBe(false);
    expect(t.registry.walkableMeshes().length).toBe(0);
    // onLoaded fired (host callback — synchronous for a primitive).
    expect(onLoaded).toHaveBeenCalledTimes(1);
    t.dispose();
  });

  it('SetVisibility(true) reveals the entity AND makes its mesh walkable', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', position: { x: 0, y: 0, z: 0 } });
    expect(t.registry.walkableMeshes().length).toBe(0);
    t.api.setVisibility(id, true);
    expect(t.api.getVisibility(id)).toBe(true);
    expect(t.registry.walkableMeshes().length).toBe(1);
    t.dispose();
  });

  it('mints a fresh id when none supplied, uses the supplied id verbatim', () => {
    const t = setup();
    const a = t.api.createEntity({ kind: 'spheremesh' });
    expect(a).toMatch(/^[0-9a-f-]{36}$/i);
    const b = t.api.createEntity({ kind: 'spheremesh', id: 'fixed' });
    expect(b).toBe('fixed');
    t.dispose();
  });

  it('creates a container and a light (registry-identical, hidden)', () => {
    const t = setup();
    const cid = t.api.createEntity({ kind: 'container', tag: 'grp' });
    expect(t.registry.get(cid)!.type).toBe('container');
    expect(t.api.getVisibility(cid)).toBe(false);
    const lid = t.api.createEntity({ kind: 'light', tag: 'sun' });
    expect(t.registry.get(lid)!.type).toBe('light');
    t.dispose();
  });
});

describe('scriptEntityApi — BaseEntity ops (AC2)', () => {
  it('get/getByTag/getAll read the flat registry', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 'findme' });
    expect(t.api.get(id)).toBe(id);
    expect(t.api.get('nope')).toBeNull();
    expect(t.api.getByTag('findme')).toBe(id);
    expect(t.api.getByTag('missing')).toBeNull();
    expect(t.api.getAll()).toContain(id);
    t.dispose();
  });

  it('get/set position, rotation, scale move the real node', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.setPosition(id, { x: 5, y: 6, z: 7 }, true)).toBe(true);
    expect(t.api.getPosition(id, true)).toEqual({ x: 5, y: 6, z: 7 });
    t.api.setRotation(id, { x: 0, y: 0.7071, z: 0, w: 0.7071 }, true);
    const r = t.api.getRotation(id, true)!;
    expect(r.y).toBeCloseTo(0.7071, 3);
    t.api.setScale(id, { x: 2, y: 3, z: 4 });
    expect(t.api.getScale(id)).toEqual({ x: 2, y: 3, z: 4 });
    t.dispose();
  });

  it('SetParent reparents; GetParent/GetChildren derive from the registry (no second tree); world transform preserved', () => {
    const t = setup();
    const parent = t.api.createEntity({ kind: 'container', tag: 'p' });
    const child = t.api.createEntity({ kind: 'cubemesh', tag: 'c' });
    t.api.setPosition(parent, { x: 10, y: 0, z: 0 }, true);
    t.api.setPosition(child, { x: 3, y: 0, z: 0 }, true);
    const worldBefore = t.api.getPosition(child, false)!;
    expect(t.api.setParent(child, parent)).toBe(true);
    // Entity-tree-on-demand: derived from the registry/scene hierarchy.
    expect(t.api.getParent(child)).toBe(parent);
    expect(t.api.getChildren(parent)).toContain(child);
    // World transform preserved (Babylon setParent) — child did not teleport.
    const worldAfter = t.api.getPosition(child, false)!;
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 4);
    // Detach to root.
    expect(t.api.setParent(child, null)).toBe(true);
    expect(t.api.getParent(child)).toBeNull();
    t.dispose();
  });

  it('SetParent REFUSES a cycle (self-parent or descendant-parent) — no scene-graph corruption / stack overflow', () => {
    const t = setup();
    const a = t.api.createEntity({ kind: 'cubemesh', tag: 'a' });
    const b = t.api.createEntity({ kind: 'cubemesh', tag: 'b' });
    // Self-parent is refused outright.
    expect(t.api.setParent(a, a)).toBe(false);
    // A legitimate reparent A→B, then the loop-closing B→A must be refused.
    expect(t.api.setParent(a, b)).toBe(true);
    expect(t.api.setParent(b, a)).toBe(false);
    // The graph is intact: no cycle, so every downstream op is crash-free.
    expect(t.api.getPosition(a, false)).not.toBeNull();
    expect(t.api.getPosition(b, false)).not.toBeNull();
    expect(t.api.getChildren(b)).toContain(a);
    expect(t.api.getChildren(a)).not.toContain(b);
    // A deeper descendant cycle (A→B→C then A under C) is also refused.
    const c = t.api.createEntity({ kind: 'cubemesh', tag: 'c' });
    expect(t.api.setParent(b, c)).toBe(true); // B under C: A→B→C chain
    expect(t.api.setParent(c, a)).toBe(false); // would close A→B→C→A
    t.registry.walkableMeshes(); // touches isEnabled on the whole graph — must not overflow
    t.dispose();
  });

  it('Delete removes from the registry and disposes the node (churn-clean)', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    const entry = t.registry.get(id)!;
    expect(t.api.delete(id)).toBe(true);
    expect(t.registry.get(id)).toBeUndefined();
    expect(entry.isDisposed()).toBe(true);
    expect(t.api.delete(id)).toBe(false); // already gone
    t.dispose();
  });

  it('Compare is true iff two handles name the same live entity', () => {
    const t = setup();
    const a = t.api.createEntity({ kind: 'cubemesh' });
    const b = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.compare(a, a)).toBe(true);
    expect(t.api.compare(a, b)).toBe(false);
    t.dispose();
  });

  it('highlight state round-trips', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.getHighlight(id)).toBe(false);
    t.api.setHighlight(id, true);
    expect(t.api.getHighlight(id)).toBe(true);
    t.dispose();
  });

  it('a forged/stale/foreign id degrades sanely — null/no-op, never a crash', () => {
    const t = setup();
    expect(t.api.getPosition('forged', true)).toBeNull();
    expect(t.api.setPosition('forged', { x: 1, y: 1, z: 1 }, true)).toBe(false);
    expect(t.api.getParent('forged')).toBeNull();
    expect(t.api.getChildren('forged')).toEqual([]);
    expect(t.api.setVisibility('forged', true)).toBe(false);
    expect(t.api.delete('forged')).toBe(false);
    // A `__proto__` tag is just a string — own-property-safe lookup.
    const id = t.api.createEntity({ kind: 'cubemesh', tag: '__proto__' });
    expect(t.api.getByTag('__proto__')).toBe(id);
    t.dispose();
  });
});

describe('scriptEntityApi — World + Camera (AC3/AC4)', () => {
  it('GetQueryParam returns the world own param but NULL for a reserved name (C.20 closure)', () => {
    const t = setup({ worldUrl: 'https://host/w.veml?level=3&spawn=9,9,9&log=debug' });
    expect(t.api.worldGetQueryParam('level')).toBe('3');
    expect(t.api.worldGetQueryParam('spawn')).toBeNull(); // reserved
    expect(t.api.worldGetQueryParam('log')).toBeNull(); // reserved
    expect(t.api.worldGetQueryParam('absent')).toBeNull();
    t.dispose();
  });

  it('LoadWorld/LoadWebPage route through the injected navigate seam', () => {
    const navigate = vi.fn();
    const t = setup({ navigate });
    t.api.worldLoadWorld('https://host/b.veml');
    expect(navigate).toHaveBeenCalledWith('https://host/b.veml');
    t.api.worldLoadWebPage('https://example.com/');
    expect(navigate).toHaveBeenCalledWith('https://example.com/');
    t.dispose();
  });

  it('Camera.SetPosition teleports the feet (eye = feet + EYE_HEIGHT_M); SetRotation feeds yaw/pitch', () => {
    const t = setup();
    t.api.cameraSetPosition({ x: 5, y: 1.75, z: 5 }, false);
    expect(t.teleportFeet).toHaveBeenCalledTimes(1);
    const feet = t.teleportFeet.mock.calls[0]![0] as Vector3;
    expect(feet.y).toBeCloseTo(0, 5); // 1.75 - EYE_HEIGHT_M (1.75)
    // A yaw-only quaternion → setOrientation with matching yaw, ~0 pitch.
    t.api.cameraSetRotation({ x: 0, y: Math.sin(Math.PI / 4), z: 0, w: Math.cos(Math.PI / 4) }, false);
    expect(t.setOrientation).toHaveBeenCalledTimes(1);
    const [yaw, pitch] = t.setOrientation.mock.calls[0]!;
    expect(yaw).toBeCloseTo(Math.PI / 2, 3);
    expect(pitch).toBeCloseTo(0, 3);
    t.dispose();
  });
});

describe('scriptEntityApi — physics: interaction states and physical properties reach the rig', () => {
  it('Physical gives an entity a body, Static and Hidden take it back, Placing is kinematic; no warning about a missing engine', () => {
    const physics = fakePhysics();
    const t = setup({ physics });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 'crate', position: { x: 0, y: 2, z: 0 } });
    expect(t.api.entitySetInteractionState(id, 'physical')).toBe(true);
    expect(physics.calls.at(-1)).toMatchObject(['setInteraction', id, expect.anything(), 1, 'physical']);
    expect(t.api.entityGetInteractionState(id)).toBe('physical');
    expect(t.api.entitySetInteractionState(id, 'placing')).toBe(true);
    expect(physics.calls.at(-1)?.[4]).toBe('placing');
    expect(t.api.entitySetInteractionState(id, 'static')).toBe(true);
    expect(physics.calls.at(-1)?.[4]).toBe('static');
    expect(t.api.entitySetInteractionState(id, 'hidden')).toBe(true);
    expect(physics.calls.at(-1)?.[4]).toBe('hidden');
    expect(warn.mock.calls.some((c) => String(c[0]).includes('no physics engine'))).toBe(false);
    warn.mockRestore();
    t.dispose();
  });

  it('SetPhysicalProperties drives the body of any entity, and still records for the round trip', () => {
    const physics = fakePhysics();
    const t = setup({ physics });
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 'crate' });
    t.api.entitySetInteractionState(id, 'physical');
    expect(t.api.characterSetPhysicalProperties(id, { mass: 3, drag: 0.5, gravitational: true })).toBe(true);
    expect(physics.calls.at(-1)).toEqual(['setProperties', id, { mass: 3, drag: 0.5, gravitational: true }]);
    expect(t.api.characterGetPhysicalProperties(id)).toEqual({ mass: 3, drag: 0.5, gravitational: true });
    t.dispose();
  });

  it('a Physical character jumps through its body and is not integrated kinematically', () => {
    const physics = fakePhysics();
    const t = setup({ physics });
    const id = t.api.createEntity({ kind: 'character', tag: 'hero', position: { x: 0, y: 3, z: 0 } });
    t.api.entitySetInteractionState(id, 'physical');
    t.api.characterSetPhysicalProperties(id, { gravitational: true });
    expect(t.api.characterJump(id, 5, false)).toBe(true);
    expect(physics.calls.at(-1)).toEqual(['launch', id, 5]);
    const before = t.api.getPosition(id, false)!.y;
    t.api.updateCharacters(1000 / 60);
    t.api.updateCharacters(1000 / 60);
    expect(t.api.getPosition(id, false)!.y).toBe(before); // the engine owns gravity now
    t.dispose();
  });

  it('a Physical character asks for a body that stands upright; a crate does not', () => {
    const physics = fakePhysics();
    const t = setup({ physics });
    const hero = t.api.createEntity({ kind: 'character', tag: 'hero', position: { x: 0, y: 3, z: 0 } });
    t.api.entitySetInteractionState(hero, 'physical');
    expect(physics.upright.get(hero)).toBe(true);
    const crate = t.api.createEntity({ kind: 'cubemesh', tag: 'crate', position: { x: 2, y: 3, z: 0 } });
    t.api.entitySetInteractionState(crate, 'physical');
    expect(physics.upright.get(crate)).toBe(false);
    t.dispose();
  });

  it('deleting an entity removes its body', () => {
    const physics = fakePhysics();
    const t = setup({ physics });
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 'crate' });
    t.api.entitySetInteractionState(id, 'physical');
    expect(t.api.delete(id)).toBe(true);
    expect(physics.calls.at(-1)).toEqual(['remove', id]);
    t.dispose();
  });
});

describe('scriptEntityApi — Story 9.1 Environment (world-level sky control)', () => {
  it('SetSolidColorSky forwards the color to the world environment (finite-guarded)', () => {
    const env = fakeEnvironment();
    const t = setup({ environment: env });
    expect(t.api.environmentSetSolidColorSky({ r: 1, g: 0, b: 0, a: 1 })).toBe(true);
    expect(env.solidColors).toEqual([{ r: 1, g: 0, b: 0, a: 1 }]);
    // A forged NaN channel degrades to the default (never crashes).
    expect(t.api.environmentSetSolidColorSky({ r: NaN, g: 0.2, b: 0.3, a: NaN } as never)).toBe(true);
    expect(env.solidColors[1]).toEqual({ r: 0.5, g: 0.2, b: 0.3, a: 1 });
    t.dispose();
  });

  it('SetSky swaps in the procedural sky with the profile’s attributes, colours as the document would spell them', () => {
    const env = fakeEnvironment();
    const t = setup({ environment: env });
    expect(
      t.api.environmentSetSky({
        zenith: { r: 0, g: 0, b: 1, a: 1 },
        blend: 0.8,
        groundEnabled: false,
        sunElevation: 20,
        sunAzimuth: 90,
        sunDiameter: 3,
      }),
    ).toBe(true);
    expect(env.backgrounds).toHaveLength(1);
    const bg = env.backgrounds[0]!;
    if (bg.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(bg.sky['daySkyColor']).toBe('#0000ffff');
    expect(bg.sky['horizonSkyBlend']).toBe(0.8);
    expect(bg.sky['groundEnabled']).toBe(false);
    expect(bg.sky['sunElevation']).toBe(20);
    expect(bg.sky['sunAzimuth']).toBe(90);
    expect(bg.sky['sunDiameter']).toBe(3);
    // What the script did not say, the profile's defaults say: absent from the bag.
    expect(bg.sky['dayHorizonColor']).toBeUndefined();
    // Out-of-range numbers are clamped as the parser clamps them; non-finite ones are dropped.
    expect(t.api.environmentSetSky({ blend: 9, sunElevation: NaN } as never)).toBe(true);
    const second = env.backgrounds[1]!;
    if (second.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(second.sky['horizonSkyBlend']).toBe(2);
    expect(second.sky['sunElevation']).toBeUndefined();
    t.dispose();
  });

  it('SetEnvironmentMap keeps the backdrop and sets the image-based environment, resolved against the world', () => {
    const env = fakeEnvironment();
    const t = setup({ environment: env, worldUrl: 'https://host/worlds/w.veml' });
    expect(t.api.environmentSetEnvironmentMap('env/studio.hdr', { intensity: 2, punctualLights: 'exclude' })).toBe(true);
    const bg = env.backgrounds[0]!;
    if (bg.kind !== 'color') throw new Error('not a colour backdrop');
    expect(bg.environmentMap?.resolved).toBe('https://host/worlds/env/studio.hdr');
    expect(bg.environmentMap?.raw).toBe('env/studio.hdr');
    expect(bg.environmentMap?.intensity).toBe(2);
    expect(bg.environmentMap?.punctualLights).toBe('exclude');
    expect(bg.environmentMap?.diffuse).toBeUndefined();
    // An empty source: false, nothing swapped.
    expect(t.api.environmentSetEnvironmentMap('', {})).toBe(false);
    expect(env.backgrounds).toHaveLength(1);
    // The profile's ranges hold for a script as for a document: a strength
    // below zero or not finite is dropped (the default applies); glazing-f0
    // above 1 is clamped to 1, below 0 dropped.
    expect(
      t.api.environmentSetEnvironmentMap('env/studio.hdr', { intensity: -10, diffuse: NaN, specular: 2, glazingBoost: -1, glazingF0: 50 } as never),
    ).toBe(true);
    const clamped = env.backgrounds[1]!;
    if (clamped.kind !== 'color') throw new Error('not a colour backdrop');
    expect(clamped.environmentMap?.intensity).toBeUndefined();
    expect(clamped.environmentMap?.diffuse).toBeUndefined();
    expect(clamped.environmentMap?.specular).toBe(2);
    expect(clamped.environmentMap?.glazingBoost).toBeUndefined();
    expect(clamped.environmentMap?.glazingF0).toBe(1);
    expect(t.api.environmentSetEnvironmentMap('env/studio.hdr', { glazingF0: -0.5 })).toBe(true);
    const third = env.backgrounds[2]!;
    if (third.kind !== 'color') throw new Error('not a colour backdrop');
    expect(third.environmentMap?.glazingF0).toBeUndefined();
    t.dispose();
  });

  it('SetSkyTexture resolves the path against the world URL and forwards it', () => {
    const env = fakeEnvironment();
    const t = setup({ environment: env, worldUrl: 'https://host/worlds/w.veml' });
    expect(t.api.environmentSetSkyTexture('Sky/pano.jpg')).toBe(true);
    expect(env.skyTextures).toEqual(['https://host/worlds/Sky/pano.jpg']);
    // Empty url → false, no forward.
    expect(t.api.environmentSetSkyTexture('')).toBe(false);
    t.dispose();
  });

  it('no environment → the sky bridges are safe no-ops returning false', () => {
    const t = setup(); // no environment dep
    expect(t.api.environmentSetSolidColorSky({ r: 1, g: 1, b: 1, a: 1 })).toBe(false);
    expect(t.api.environmentSetSkyTexture('x.jpg')).toBe(false);
    t.dispose();
  });
});

describe('scriptEntityApi — Story 9.1 LightEntity setters', () => {
  it('SetLightType swaps the live Babylon light class (directional→point→spot), preserving color/intensity', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'light', tag: 'sun' });
    // Created directional by default (createLightEntity).
    let light = t.scene.getLightByName('light:sun')!;
    expect(light.getClassName()).toBe('DirectionalLight');
    light.diffuse.set(0, 1, 0);
    light.intensity = 2;

    expect(t.api.lightSetType(id, 'point')).toBe(true);
    light = t.scene.getLightByName('light:sun')!;
    expect(light.getClassName()).toBe('PointLight');
    expect(light.diffuse.g).toBeCloseTo(1, 5);
    expect(light.intensity).toBeCloseTo(2, 5);

    expect(t.api.lightSetType(id, 'spot')).toBe(true);
    expect(t.scene.getLightByName('light:sun')!.getClassName()).toBe('SpotLight');
    // Same class → no-op true.
    expect(t.api.lightSetType(id, 'spot')).toBe(true);
    // Exactly ONE light for the entity (old disposed on each swap — no leak).
    expect(t.scene.lights.filter((l) => l.name === 'light:sun').length).toBe(1);
    t.dispose();
  });

  it('SetLightType on a non-light / forged type / forged id → false, no crash', () => {
    const t = setup();
    const cube = t.api.createEntity({ kind: 'cubemesh', tag: 'box' });
    expect(t.api.lightSetType(cube, 'point')).toBe(false); // not a light
    const light = t.api.createEntity({ kind: 'light', tag: 'l2' });
    expect(t.api.lightSetType(light, '__proto__')).toBe(false); // forged enum
    expect(t.api.lightSetType(light, 'nonsense')).toBe(false);
    expect(t.api.lightSetType('forged-id', 'point')).toBe(false);
    t.dispose();
  });

  it('SetLightProperties mutates color/intensity/range in place', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'light', tag: 'lamp' });
    t.api.lightSetType(id, 'point'); // point has a .range
    expect(
      t.api.lightSetProperties(id, { color: { r: 0.1, g: 0.2, b: 0.3, a: 1 }, intensity: 4, range: 25 }),
    ).toBe(true);
    const light = t.scene.getLightByName('light:lamp')! as unknown as { diffuse: { r: number; g: number; b: number }; intensity: number; range: number };
    expect(light.diffuse.r).toBeCloseTo(0.1, 5);
    expect(light.intensity).toBeCloseTo(4, 5);
    expect(light.range).toBeCloseTo(25, 5);
    // A non-light → false.
    const cube = t.api.createEntity({ kind: 'cubemesh', tag: 'c2' });
    expect(t.api.lightSetProperties(cube, { intensity: 9 })).toBe(false);
    t.dispose();
  });

  it('SetLightProperties applies temperature by the same Kelvin mapping as a VEML light, and the spot angles', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'light', tag: 'lamp' });
    t.api.lightSetType(id, 'spot');
    // Overload 1 shape: colour + temperature + intensity. White at 2700 K is warm.
    expect(t.api.lightSetProperties(id, { color: { r: 1, g: 1, b: 1, a: 1 }, temperature: 2700, intensity: 2 })).toBe(true);
    const light = t.scene.getLightByName('light:lamp')! as unknown as {
      diffuse: { r: number; g: number; b: number };
      intensity: number;
      angle: number;
      innerAngle: number;
    };
    const expected = kelvinToRgb(2700);
    expect(light.diffuse.r).toBeCloseTo(expected.r, 5);
    expect(light.diffuse.g).toBeCloseTo(expected.g, 5);
    expect(light.diffuse.b).toBeCloseTo(expected.b, 5);
    expect(light.intensity).toBe(2);
    // A later temperature-only call re-tints the SAME authored colour; tints do not compound.
    expect(t.api.lightSetProperties(id, { temperature: 6500 })).toBe(true);
    expect(light.diffuse.r).toBeCloseTo(1, 5);
    expect(light.diffuse.b).toBeCloseTo(1, 5);
    // Overload 2 shape: range + inner/outer spot angles (degrees, full cone) + colour + temperature + intensity.
    expect(
      t.api.lightSetProperties(id, {
        range: 30,
        innerSpotAngle: 20,
        outerSpotAngle: 60,
        color: { r: 1, g: 1, b: 1, a: 1 },
        temperature: 6500,
        intensity: 1,
      }),
    ).toBe(true);
    expect(light.angle).toBeCloseTo((60 * Math.PI) / 180, 6);
    expect(light.innerAngle).toBeCloseTo((20 * Math.PI) / 180, 6);
    t.dispose();
  });
});

describe('scriptEntityApi — Story 9.1 SetInteractionState (tolerant, no-physics degrade)', () => {
  it('Hidden hides the node; Static shows it; both round-trip via GetInteractionState', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 'scene' });
    t.api.setVisibility(id, true);
    expect(t.api.entitySetInteractionState(id, 'hidden')).toBe(true);
    expect(t.api.getVisibility(id)).toBe(false);
    expect(t.api.entityGetInteractionState(id)).toBe('hidden');
    expect(t.api.entitySetInteractionState(id, 'static')).toBe(true);
    expect(t.api.getVisibility(id)).toBe(true);
    expect(t.api.entityGetInteractionState(id)).toBe('static');
    t.dispose();
  });

  it('Physical and Placing are accepted + recorded but degrade to visible (no physics, no throw)', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 's2' });
    expect(t.api.entitySetInteractionState(id, 'physical')).toBe(true);
    expect(t.api.getVisibility(id)).toBe(true);
    expect(t.api.entityGetInteractionState(id)).toBe('physical');
    expect(t.api.entitySetInteractionState(id, 'placing')).toBe(true);
    expect(t.api.entityGetInteractionState(id)).toBe('placing');
    t.dispose();
  });

  it('a forged/__proto__/unknown state → false, no crash, no pollution; unrecorded derives from visibility', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', tag: 's3' });
    expect(t.api.entitySetInteractionState(id, '__proto__')).toBe(false);
    expect(t.api.entitySetInteractionState(id, 'constructor')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // Unrecorded → derived from visibility (hidden by default until SetVisibility).
    expect(t.api.entityGetInteractionState(id)).toBe('hidden');
    t.api.setVisibility(id, true);
    expect(t.api.entityGetInteractionState(id)).toBe('static');
    // Forged id → null.
    expect(t.api.entityGetInteractionState('forged')).toBeNull();
    t.dispose();
  });
});

describe('scriptEntityApi — Story 9.2 transform completion (GetTransform/Size/Euler/Delete-cascade)', () => {
  it('GetTransform returns a plain-data snapshot {position,rotation,scale,forward,right,up}', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh', position: { x: 2, y: 3, z: 4 } });
    const tr = t.api.getTransform(id)!;
    expect(tr).not.toBeNull();
    // Plain data only — every field is a plain {x,y,z}/{x,y,z,w}, no live node.
    for (const k of ['position', 'scale', 'forward', 'right', 'up'] as const) {
      expect(typeof tr[k].x).toBe('number');
      expect(Object.getPrototypeOf(tr[k])).toBe(Object.prototype);
    }
    expect(tr.position.x).toBeCloseTo(2, 5);
    expect(tr.position.y).toBeCloseTo(3, 5);
    expect(tr.rotation.w).toBeCloseTo(1, 5); // identity rotation
    // Identity rotation → the canonical LH Y-up basis.
    expect(tr.forward.z).toBeCloseTo(1, 5);
    expect(tr.right.x).toBeCloseTo(1, 5);
    expect(tr.up.y).toBeCloseTo(1, 5);
    expect(t.api.getTransform('forged')).toBeNull();
    t.dispose();
  });

  it('HANDEDNESS PIN: a +90° yaw about Y → forward=(1,0,0), right=(0,0,-1), up=(0,1,0) [LH Y-up]', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    // Rotate +90° about the up (Y) axis, world-space.
    expect(t.api.setEulerRotation(id, { x: 0, y: 90, z: 0 }, false)).toBe(true);
    const tr = t.api.getTransform(id)!;
    // The Phase-G proof: forward swings +Z → +X, right swings +X → -Z, up unchanged.
    expect(tr.forward.x).toBeCloseTo(1, 4);
    expect(tr.forward.y).toBeCloseTo(0, 4);
    expect(tr.forward.z).toBeCloseTo(0, 4);
    expect(tr.right.x).toBeCloseTo(0, 4);
    expect(tr.right.z).toBeCloseTo(-1, 4);
    expect(tr.up.x).toBeCloseTo(0, 4);
    expect(tr.up.y).toBeCloseTo(1, 4);
    t.dispose();
  });

  it('SetEulerRotation → GetEulerRotation round-trips known eulers (degrees)', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    // Single-axis yaw round-trips exactly.
    t.api.setEulerRotation(id, { x: 0, y: 90, z: 0 }, false);
    let e = t.api.getEulerRotation(id, false)!;
    expect(e.y).toBeCloseTo(90, 3);
    expect(e.x).toBeCloseTo(0, 3);
    expect(e.z).toBeCloseTo(0, 3);
    // Single-axis pitch.
    t.api.setEulerRotation(id, { x: 30, y: 0, z: 0 }, false);
    e = t.api.getEulerRotation(id, false)!;
    expect(e.x).toBeCloseTo(30, 3);
    // A multi-axis euler round-trips to an EQUIVALENT quaternion (Babylon's own
    // FromEulerAngles/toEulerAngles pair are inverses).
    const set = { x: 20, y: 35, z: 10 };
    t.api.setEulerRotation(id, set, true);
    const q1 = t.api.getRotation(id, true)!;
    const back = t.api.getEulerRotation(id, true)!;
    t.api.setEulerRotation(id, back, true);
    const q2 = t.api.getRotation(id, true)!;
    // Same orientation (dot ≈ ±1).
    const dot = Math.abs(q1.x * q2.x + q1.y * q2.y + q1.z * q2.z + q1.w * q2.w);
    expect(dot).toBeCloseTo(1, 4);
    expect(t.api.setEulerRotation('forged', set, true)).toBe(false);
    expect(t.api.getEulerRotation('forged', true)).toBeNull();
    t.dispose();
  });

  it('GetSize/SetSize are real-world bounds; SetSize is ABSOLUTE-dimensional, distinct from a Scale multiplier', () => {
    const t = setup();
    // A unit cube primitive has ~1m bounds at identity scale.
    const id = t.api.createEntity({ kind: 'cubemesh' });
    const size0 = t.api.getSize(id)!;
    expect(size0.x).toBeCloseTo(1, 2);
    // GetSize reflects the raw scale multiplier applied to real bounds.
    t.api.setScale(id, { x: 5, y: 5, z: 5 });
    expect(t.api.getSize(id)!.x).toBeCloseTo(5, 2); // 1m bounds * 5 scale = 5m
    // THE DISTINCTION: SetSize is ABSOLUTE (drives real-world dimensions), NOT a
    // multiplier — after a 5x scale, SetSize(2) yields 2m bounds (not 5*2=10).
    expect(t.api.setSize(id, { x: 2, y: 2, z: 2 })).toBe(true);
    expect(t.api.getSize(id)!.x).toBeCloseTo(2, 2);
    expect(t.api.getSize(id)!.y).toBeCloseTo(2, 2);
    // Idempotent: re-SetSize to the same size keeps the bounds stable (no compounding).
    t.api.setSize(id, { x: 2, y: 2, z: 2 });
    expect(t.api.getSize(id)!.x).toBeCloseTo(2, 2);
    expect(t.api.setSize('forged', { x: 1, y: 1, z: 1 })).toBe(false);
    expect(t.api.getSize('forged')).toBeNull();
    t.dispose();
  });

  it('SetSize on a carrier-less entity (container) degrades to scale', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'container', tag: 'g' });
    expect(t.api.setSize(id, { x: 4, y: 4, z: 4 })).toBe(true);
    // No meshes → size == scale.
    expect(t.api.getSize(id)!.x).toBeCloseTo(4, 5);
    expect(t.api.getScale(id)!.x).toBeCloseTo(4, 5);
    t.dispose();
  });

  it('Delete CASCADES: parent + all descendants gone from the registry, nodes disposed, churn-clean', () => {
    const t = setup();
    const base = t.registry.count;
    const parent = t.api.createEntity({ kind: 'container', tag: 'p' });
    const childA = t.api.createEntity({ kind: 'cubemesh', tag: 'a' });
    const childB = t.api.createEntity({ kind: 'container', tag: 'b' });
    const grandC = t.api.createEntity({ kind: 'spheremesh', tag: 'c' });
    t.api.setParent(childA, parent);
    t.api.setParent(childB, parent);
    t.api.setParent(grandC, childB); // parent → childB → grandC (depth 2)
    expect(t.registry.count).toBe(base + 4);
    const entries = [parent, childA, childB, grandC].map((id) => t.registry.get(id)!);
    // Delete the parent → the WHOLE subtree cascades.
    expect(t.api.delete(parent)).toBe(true);
    for (const id of [parent, childA, childB, grandC]) {
      expect(t.registry.get(id)).toBeUndefined(); // no stale registry entry
    }
    for (const e of entries) expect(e.isDisposed()).toBe(true); // every node disposed
    // Churn-clean: the registry returns to its prior count (no orphans).
    expect(t.registry.count).toBe(base);
    // No live nodes orphaned (the parent + descendant TransformNodes are gone).
    t.dispose();
  });

  it('Delete of a leaf still works (cascade degenerates to the single entity)', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.delete(id)).toBe(true);
    expect(t.registry.get(id)).toBeUndefined();
    t.dispose();
  });
});

// The Input polling host methods. GetMove/GetLook/GetKey/IsVR read
// the injected ScriptInputStateProvider (absent → zero/false); GetPointerRaycast
// reuses the portal/input pickEntity over the host's camera + registry (handle-as-id
// — the entity crosses as an id + a plain-data hit point).
describe('scriptEntityApi — Input polling (Story 9.4)', () => {
  function inputSetup(provider?: ScriptInputStateProvider) {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const registry = createEntityRegistry();
    // A REAL FreeCamera at the origin looking down +Z (Babylon default forward).
    const camera = new FreeCameraClass('cam', new Vector3(0, 0, 0), scene);
    camera.setTarget(new Vector3(0, 0, 1));
    const controller = { teleportFeet: vi.fn(), setOrientation: vi.fn() } as unknown as FirstPersonController;
    const api = createScriptEntityApi({
      scene,
      registry,
      camera,
      controller,
      worldUrl: 'https://host/world.veml',
      scriptInput: provider,
    });
    return { engine, scene, registry, camera, api, dispose: () => engine.dispose() };
  }

  it('GetMoveValue/GetLookValue return the provider vectors; absent → zero', () => {
    const withProvider = inputSetup({
      getMoveValue: () => ({ x: 0.5, y: -1 }),
      getLookValue: () => ({ x: 8, y: -3 }),
      isKeyDown: () => false,
      isVR: () => false,
    });
    expect(withProvider.api.inputGetMoveValue()).toEqual({ x: 0.5, y: -1 });
    expect(withProvider.api.inputGetLookValue()).toEqual({ x: 8, y: -3 });
    withProvider.dispose();

    const noProvider = inputSetup();
    expect(noProvider.api.inputGetMoveValue()).toEqual({ x: 0, y: 0 });
    expect(noProvider.api.inputGetLookValue()).toEqual({ x: 0, y: 0 });
    noProvider.dispose();
  });

  it('GetKeyValue / IsVR reflect the provider; a forged/absent → false', () => {
    const t = inputSetup({
      getMoveValue: () => ({ x: 0, y: 0 }),
      getLookValue: () => ({ x: 0, y: 0 }),
      isKeyDown: (k) => k === 'w',
      isVR: () => true,
    });
    expect(t.api.inputGetKeyValue('w')).toBe(true);
    expect(t.api.inputGetKeyValue('q')).toBe(false);
    expect(t.api.inputGetKeyValue('__proto__')).toBe(false); // forged → false
    expect(t.api.inputIsVR()).toBe(true); // sourced from the xr state
    t.dispose();

    const none = inputSetup();
    expect(none.api.inputGetKeyValue('w')).toBe(false);
    expect(none.api.inputIsVR()).toBe(false);
    none.dispose();
  });

  it('GetPointerRaycast hits a cube on the crosshair → its id + a finite point; null on empty', () => {
    const t = inputSetup();
    // Empty scene → the crosshair ray hits nothing.
    expect(t.api.inputGetPointerRaycast()).toBeNull();
    // A cube 5m directly ahead (camera looks down +Z), made visible (walkable/pickable).
    const id = t.api.createEntity({ kind: 'cubemesh', id: 'target', position: { x: 0, y: 0, z: 5 } });
    t.api.setVisibility(id, true);
    const hit = t.api.inputGetPointerRaycast();
    expect(hit).not.toBeNull();
    expect(hit!.entity).toBe('target'); // handle-as-id — the entity crosses as its id
    // The host itself always gives both points; only the consent gate (positionGate.ts) withholds them.
    const hitPoint = hit!.hitPoint!;
    const origin = hit!.origin!;
    expect(Number.isFinite(hitPoint.x)).toBe(true);
    expect(Number.isFinite(hitPoint.z)).toBe(true);
    expect(hitPoint.z).toBeGreaterThan(0); // the hit is ahead along +Z
    // The origin is the camera position (finite; the camera is at the origin).
    expect(Number.isFinite(origin.x)).toBe(true);
    expect(Number.isFinite(origin.z)).toBe(true);
    t.dispose();
  });

  it('is picker-consistent: a status-loaded entity is hit regardless of visibility (like pickScriptEntityAt)', () => {
    const t = inputSetup();
    // The raycast REUSES the 4.4/6.4 pickEntity candidate set (status-loaded
    // entities), NOT a visibility filter — the SAME set pickScriptEntityAt uses
    // for the 6.4 click. So a spawn-hidden (not-yet-SetVisibility(true)) entity
    // IS a valid pointer hit (consistent with the click picker; no divergence).
    const id = t.api.createEntity({ kind: 'cubemesh', id: 'hidden', position: { x: 0, y: 0, z: 5 } });
    const hit = t.api.inputGetPointerRaycast();
    expect(hit).not.toBeNull();
    expect(hit!.entity).toBe(id);
    t.dispose();
  });
});

describe('scriptEntityApi — camera & rig followers (Story 9.5)', () => {
  // Helper: create a VISIBLE cube at a world position (registry-real node).
  function makeCube(t: ReturnType<typeof setup>, pos: { x: number; y: number; z: number }, id = 'cube') {
    const eid = t.api.createEntity({ kind: 'cubemesh', id, position: pos });
    t.api.setVisibility(eid, true);
    return eid;
  }

  it('AttachToEntity/PlaceCameraOn enters external-position-control; a forged id → false', () => {
    const t = setup();
    const id = makeCube(t, { x: 5, y: 0, z: 3 });
    expect(t.api.cameraAttachToEntity(id)).toBe(true);
    expect(t.setExternalPositionControl).toHaveBeenCalledWith(true);
    // A forged/foreign id → false (deny-by-default), no external control change.
    t.setExternalPositionControl.mockClear();
    expect(t.api.cameraAddFollower('__proto__')).toBe(false);
    expect(t.api.cameraAttachToEntity('nonexistent')).toBe(false);
    // PlaceCameraOn == AttachToEntity(entity) with no offset.
    expect(t.api.entityPlaceCameraOn(id)).toBe(true);
    t.dispose();
  });

  it('camera-follows-entity: updateFollowers drives the camera to entity world pose + local offset (through the controller)', () => {
    const t = setup();
    const id = makeCube(t, { x: 5, y: 0, z: 3 });
    t.api.cameraAttachToEntity(id);
    // The corpus sets the offset via Camera.SetPosition WHILE attached.
    t.api.cameraSetPosition({ x: 0, y: 1, z: -2 }, true);
    t.api.updateFollowers(false); // not presenting
    // TransformCoordinates((0,1,-2), node@ (5,0,3) identity) = (5,1,1).
    expect(t.applyExternalCamera).toHaveBeenCalled();
    const calls = t.applyExternalCamera.mock.calls;
    const [pos] = calls[calls.length - 1]!;
    expect(pos.x).toBeCloseTo(5, 4);
    expect(pos.y).toBeCloseTo(1, 4);
    expect(pos.z).toBeCloseTo(1, 4);
    t.dispose();
  });

  it('camera-follows-entity HANDEDNESS: a yawed entity orbits the camera to stay BEHIND its facing (not in front/mirrored)', () => {
    const t = setup();
    const id = makeCube(t, { x: 0, y: 0, z: 0 });
    t.api.cameraAttachToEntity(id);
    t.api.cameraSetPosition({ x: 0, y: 1, z: -2 }, true); // behind + above
    // Identity: forward is +Z, so behind = -Z → camera z < 0.
    t.api.updateFollowers(false);
    let [pos] = t.applyExternalCamera.mock.calls.at(-1)!;
    expect(pos.z).toBeLessThan(0);
    // Yaw the entity +90° about Y; the offset must rotate WITH the facing so the
    // camera stays behind (dot(offsetVec, forward) < 0), at horizontal range ~2.
    t.applyExternalCamera.mockClear();
    t.api.setEulerRotation(id, { x: 0, y: 90, z: 0 }, false);
    t.api.updateFollowers(false);
    [pos] = t.applyExternalCamera.mock.calls.at(-1)!;
    const tr = t.api.getTransform(id)!;
    const dotFwd = pos.x * tr.forward.x + pos.z * tr.forward.z;
    expect(dotFwd).toBeLessThan(-1.5); // clearly behind (~-2), never in front (+2)
    expect(Math.hypot(pos.x, pos.z)).toBeCloseTo(2, 3); // orbited, not stuck on -Z
    expect(Math.abs(pos.x)).toBeGreaterThan(1.5); // moved onto the X axis (yaw 90)
    t.dispose();
  });

  it('VR-vs-attach precedence: while presenting, the camera-attach does NOT drive the camera', () => {
    const t = setup();
    const id = makeCube(t, { x: 5, y: 0, z: 3 });
    t.api.cameraAttachToEntity(id);
    t.applyExternalCamera.mockClear();
    t.api.updateFollowers(true); // presenting — WebXRCamera owns the view
    expect(t.applyExternalCamera).not.toHaveBeenCalled();
    t.dispose();
  });

  it('detach (AttachToEntity(null)) restores free-look', () => {
    const t = setup();
    const id = makeCube(t, { x: 5, y: 0, z: 3 });
    t.api.cameraAttachToEntity(id);
    t.setExternalPositionControl.mockClear();
    expect(t.api.cameraAttachToEntity(null)).toBe(true);
    expect(t.setExternalPositionControl).toHaveBeenCalledWith(false);
    t.dispose();
  });

  it('a Deleted camera-attach target is dropped + free-look restored (disposed-guard)', () => {
    const t = setup();
    const id = makeCube(t, { x: 5, y: 0, z: 3 });
    t.api.cameraAttachToEntity(id);
    t.api.delete(id);
    t.setExternalPositionControl.mockClear();
    t.api.updateFollowers(false); // resolves the id → gone → detach
    expect(t.setExternalPositionControl).toHaveBeenCalledWith(false);
    // No crash on a subsequent tick (target already dropped).
    t.api.updateFollowers(false);
    t.dispose();
  });

  it('entity-follows-camera: AddCameraFollower drives the ENTITY to the camera each frame; RemoveCameraFollower stops', () => {
    const t = setup();
    const id = makeCube(t, { x: 0, y: 0, z: 0 });
    expect(t.api.cameraAddFollower(id)).toBe(true);
    // Fake camera is at (0, 1.75, 0).
    t.api.updateFollowers(false);
    const p = t.api.getPosition(id, false)!;
    expect(p.x).toBeCloseTo(0, 4);
    expect(p.y).toBeCloseTo(1.75, 4);
    expect(p.z).toBeCloseTo(0, 4);
    // Remove → no further tracking (move the camera, entity stays).
    expect(t.api.cameraRemoveFollower(id)).toBe(true);
    (t.camera.position as { x: number; y: number; z: number }).x = 9;
    t.api.updateFollowers(false);
    expect(t.api.getPosition(id, false)!.x).toBeCloseTo(0, 4);
    t.dispose();
  });

  it('the follower loop is ALLOCATION-FREE: a follower node keeps the SAME rotationQuaternion object across ticks (written in-place, not replaced)', () => {
    const t = setup();
    const id = makeCube(t, { x: 0, y: 0, z: 0 });
    t.api.cameraAddFollower(id);
    t.api.updateFollowers(false);
    const node = t.registry.get(id)!.rootNode!;
    const q0 = node.rotationQuaternion;
    expect(q0).not.toBeNull();
    // A second tick must WRITE INTO the same quaternion (RotationYawPitchRollToRef),
    // never allocate + reassign a fresh one.
    (t.camera.rotation as { x: number; y: number; z: number }).y = 1;
    t.api.updateFollowers(false);
    expect(node.rotationQuaternion).toBe(q0); // same object reference → no per-tick alloc
    t.dispose();
  });

  it('entity-follows-rig: AddRigFollower drives the ENTITY to the rig feet; RemoveRigFollower stops', () => {
    const t = setup();
    const id = makeCube(t, { x: 3, y: 3, z: 3 });
    t.feetPosition.mockReturnValue(new Vector3(7, 0, 4));
    expect(t.api.inputAddRigFollower(id)).toBe(true);
    t.api.updateFollowers(false);
    const p = t.api.getPosition(id, false)!;
    expect(p.x).toBeCloseTo(7, 4);
    expect(p.y).toBeCloseTo(0, 4);
    expect(p.z).toBeCloseTo(4, 4);
    expect(t.api.inputRemoveRigFollower(id)).toBe(true);
    t.dispose();
  });

  it('a Deleted entity-follower is dropped from the loop (no crash, no leak)', () => {
    const t = setup();
    const id = makeCube(t, { x: 0, y: 0, z: 0 });
    t.api.cameraAddFollower(id);
    t.api.inputAddRigFollower(id);
    t.api.delete(id);
    // The loop resolves the id → gone → drops it; a second tick is inert.
    t.api.updateFollowers(false);
    t.api.updateFollowers(false);
    // Re-adding a fresh entity still works after the churn.
    const id2 = makeCube(t, { x: 1, y: 0, z: 1 }, 'cube2');
    expect(t.api.cameraAddFollower(id2)).toBe(true);
    t.dispose();
  });

  it('forged/null follower ids degrade sanely (no throw, no pollution)', () => {
    const t = setup();
    expect(t.api.cameraAddFollower('__proto__')).toBe(false);
    expect(t.api.inputAddRigFollower('constructor')).toBe(false);
    expect(t.api.cameraRemoveFollower('__proto__')).toBe(false);
    expect(t.api.inputRemoveRigFollower('nope')).toBe(false);
    // The loop over an empty follower set is inert.
    expect(() => t.api.updateFollowers(false)).not.toThrow();
    // No prototype pollution from a __proto__ id.
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    t.dispose();
  });
});
