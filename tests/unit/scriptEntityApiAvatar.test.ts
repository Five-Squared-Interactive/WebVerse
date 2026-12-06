// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A remote member drawn as a PERSON: the mirror factory grows an
 * avatar url, a name label, and a way to play the avatar's clips.
 *
 * The default avatar is `public/avatars/default.glb`, a rigged mannequin
 * built by `tooling/avatar/build_default_avatar.py` with two clips, `idle`
 * and `walk`. This file loads THAT file, through the real glTF chunk, under
 * NullEngine — so the asset in the repo is what is tested, not a stand-in,
 * and a regenerated asset that lost a clip or a joint fails here first.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

const AVATAR_URL = 'http://viewer.test/avatars/default.glb';
const avatarBytes = readFileSync('public/avatars/default.glb');

let engine: NullEngine;
let scene: Scene;
/**
 * Each avatar fetch waits on the next gate in this list (resolved when the
 * list is empty), so a test can hold ONE load in flight while another lands.
 */
let gates: Promise<void>[] = [];
/** Every container the real chunk loaded, in order — so a test can see a stale one was disposed. */
let containers: Array<{ meshes: Array<{ isDisposed(): boolean }> }> = [];
let registry: EntityRegistry;
let api: EntityApiHost;

beforeEach(() => {
  gates = [];
  containers = [];
  engine = new NullEngine();
  scene = new Scene(engine);
  registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = {
    teleportFeet: () => {},
    setOrientation: () => {},
    setExternalPositionControl: () => {},
    applyExternalCamera: () => {},
    feetPosition: () => new Vector3(0, 0, 0),
  } as unknown as FirstPersonController;
  api = createScriptEntityApi({
    scene,
    registry,
    camera,
    controller,
    worldUrl: 'https://host/w.veml',
    // The default avatar is the VIEWER's asset, fetched by absolute URL.
    fetchImpl: async (input) => {
      await (gates.shift() ?? Promise.resolve());
      if (String(input) !== AVATAR_URL) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(avatarBytes), { status: 200, headers: { 'content-length': String(avatarBytes.byteLength) } });
    },
    gltfChunkLoader: async () => {
      const chunk = await import('../../src/engine/gltfChunk');
      return {
        ...chunk,
        loadGlbContainer: async (...args: Parameters<typeof chunk.loadGlbContainer>) => {
          const c = await chunk.loadGlbContainer(...args);
          containers.push({ meshes: [...c.meshes] }); // the handles: a disposed container empties its own arrays
          return c;
        },
      };
    },
  });
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

async function until(predicate: () => boolean, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!predicate()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const spec = (over: Record<string, unknown> = {}) => ({
  type: 'character' as const,
  id: 'worldsync:member:1',
  tag: 'Bob',
  position: { x: 3, y: 0, z: 7 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  ...over,
});

describe('a mirror with an avatar url is that avatar', () => {
  it('loads the glb as the mirror: a character, at the pose, visible once loaded, with the asset recorded', async () => {
    expect(api.createMirror(spec({ url: AVATAR_URL }))).toBe(true);
    await until(() => api.getVisibility('worldsync:member:1') === true);
    expect(api.getType('worldsync:member:1')).toBe('character');
    expect(api.isMirror('worldsync:member:1')).toBe(true);
    expect(registry.get('worldsync:member:1')?.assetUrl).toBe(AVATAR_URL);
    expect(registry.get('worldsync:member:1')?.status).toBe('loaded');
    const p = api.getPosition('worldsync:member:1', false)!;
    expect([p.x, p.y, p.z]).toEqual([3, 0, 7]);
    // The rig came with it: the scene holds the avatar's skeleton.
    expect(scene.skeletons.length).toBe(1);
  });

  it('plays the named clip, refuses a clip the avatar does not have, and a capsule mirror has none', async () => {
    api.createMirror(spec({ url: AVATAR_URL }));
    await until(() => api.getVisibility('worldsync:member:1') === true);
    expect(api.animateMirror('worldsync:member:1', 'walk')).toBe(true);
    expect(scene.animationGroups.find((g) => g.name === 'walk')?.isPlaying).toBe(true);
    expect(scene.animationGroups.find((g) => g.name === 'idle')?.isPlaying).toBe(false);
    expect(api.animateMirror('worldsync:member:1', 'idle')).toBe(true);
    expect(scene.animationGroups.find((g) => g.name === 'walk')?.isPlaying).toBe(false);
    expect(api.animateMirror('worldsync:member:1', 'moonwalk')).toBe(false);

    api.createMirror(spec({ id: 'worldsync:member:2', tag: 'Cap' }));
    expect(api.animateMirror('worldsync:member:2', 'walk')).toBe(false);
    // And a LOCAL entity is never animated by a peer (the isolation rule) —
    // asserted on a local entity that HAS the clips, so the refusal is the
    // guard and not the absence of anything to play. A mutant that dropped
    // the guard passed the capsule version of this line.
    const local = api.createEntity({ kind: 'character', id: 'mine', tag: 'me', meshResources: [AVATAR_URL] });
    await until(() => registry.get(local)?.status === 'loaded');
    expect(api.animateMirror(local, 'walk')).toBe(false);
    expect(scene.animationGroups.filter((g) => g.name === 'walk' && g.isPlaying)).toHaveLength(0);
  });

  it('a label is drawn over the head, follows the mirror, and goes with it', async () => {
    api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }));
    await until(() => api.getVisibility('worldsync:member:1') === true);
    const label = scene.getMeshByName('label:worldsync:member:1');
    expect(label).not.toBeNull();
    // Parented under the mirror, above a 1.76 m figure.
    expect(label!.parent).toBe(registry.get('worldsync:member:1')!.rootNode);
    expect(label!.position.y).toBeGreaterThan(1.76);
    // It faces the viewer whatever way the body turns.
    expect(label!.billboardMode).toBe(7);
    api.moveMirror('worldsync:member:1', { x: 9, y: 0, z: 9 });
    label!.computeWorldMatrix(true);
    expect(label!.getAbsolutePosition().x).toBeCloseTo(9, 3);

    // The label's texture and material are owned by the label, not by the
    // registry: the mesh would die with its parent either way, but a
    // DynamicTexture would not. A mutant that dropped the explicit dispose
    // passed a mesh-only assertion here.
    const labelTextures = () => scene.textures.filter((t) => t.name.includes('label:worldsync:member:1'));
    const labelMaterials = () => scene.materials.filter((m) => m.name.includes('label:worldsync:member:1'));
    expect(labelTextures().length).toBeGreaterThan(0);
    expect(labelMaterials().length).toBeGreaterThan(0);
    expect(api.deleteMirror('worldsync:member:1')).toBe(true);
    expect(scene.getMeshByName('label:worldsync:member:1')).toBeNull();
    expect(labelTextures()).toEqual([]);
    expect(labelMaterials()).toEqual([]);
    expect(scene.animationGroups.length).toBe(0);
    expect(scene.skeletons.length).toBe(0);
  });

  it('a deleted avatar mirror can be created again under the same id — the redraw after a reconnect (#315)', async () => {
    // After a drop the session forgets the peer and deletes its mirror; the
    // peer's next pose creates it again with the same id, and that create
    // must not be refused as a duplicate.
    api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }));
    await until(() => api.getVisibility('worldsync:member:1') === true);
    expect(api.deleteMirror('worldsync:member:1')).toBe(true);
    expect(registry.get('worldsync:member:1')).toBeUndefined();
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }))).toBe(true);
    await until(() => api.getVisibility('worldsync:member:1') === true);
    expect(registry.get('worldsync:member:1')?.status).toBe('loaded');
    expect(api.isMirror('worldsync:member:1')).toBe(true);
    expect(scene.getMeshByName('label:worldsync:member:1')).not.toBeNull();
  });

  it('a mirror deleted WHILE its glb is loading leaves nothing behind, and the id can be created again (#315)', async () => {
    // A peer leaves (or we drop) a second after its first pose: the delete
    // finds no registry entry yet, and the load must not then register a
    // ghost — or every later create for that member is refused as a
    // duplicate, and `mirrors` in the session says one thing and the
    // registry another.
    let release = (): void => {};
    gates = [new Promise<void>((r) => (release = r))];
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }))).toBe(true);
    expect(api.isMirror('worldsync:member:1')).toBe(true);
    expect(api.deleteMirror('worldsync:member:1')).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(registry.get('worldsync:member:1')).toBeUndefined();
    expect(scene.skeletons.length).toBe(0);
    expect(scene.animationGroups.length).toBe(0);
    expect(scene.getMeshByName('label:worldsync:member:1')).toBeNull();
    // What loaded for nobody was disposed, not left on the engine.
    expect(containers).toHaveLength(1);
    expect(containers[0]!.meshes.length).toBeGreaterThan(0);
    expect(containers[0]!.meshes.every((m) => m.isDisposed())).toBe(true);
    // And the member's next pose draws it again.
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }))).toBe(true);
    await until(() => registry.get('worldsync:member:1')?.status === 'loaded');
    expect(api.isMirror('worldsync:member:1')).toBe(true);
  });

  it('a second create for an id whose glb is still loading wins: one entity, one rig, not two (#315)', async () => {
    // The other half of the race: the peer came back before its first glb
    // landed. The older load must not register over — or beside — the newer.
    // The FIRST load is held; the second lands at once; then the first is
    // released and must be thrown away — the order that would otherwise
    // put the older pose over the newer.
    let release = (): void => {};
    gates = [new Promise<void>((r) => (release = r)), Promise.resolve()];
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }))).toBe(true);
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob', position: { x: 8, y: 0, z: 8 } }))).toBe(true);
    await until(() => registry.get('worldsync:member:1')?.status === 'loaded');
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(scene.skeletons.length).toBe(1);
    expect(scene.animationGroups.map((g) => g.name).sort()).toEqual(['idle', 'walk']);
    const p = api.getPosition('worldsync:member:1', false)!;
    expect([p.x, p.y, p.z]).toEqual([8, 0, 8]);
    expect(scene.meshes.filter((m) => m.name.startsWith('label:worldsync:member:1'))).toHaveLength(1);
  });

  it("a LOCAL create for an id whose mirror glb is still loading reclaims it: the peer's load lands on nothing (#315)", async () => {
    // The pre-claim isolation hole, in flight: a peer's glb mirror is on
    // its way when a local script creates the same id. The local entity
    // wins, and the peer's load must not register over it.
    let release = (): void => {};
    gates = [new Promise<void>((r) => (release = r))];
    expect(api.createMirror(spec({ url: AVATAR_URL, label: 'Bob' }))).toBe(true);
    const local = api.createEntity({ kind: 'character', id: 'worldsync:member:1', tag: 'mine' });
    expect(local).toBe('worldsync:member:1');
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(registry.get('worldsync:member:1')?.tag).toBe('mine');
    expect(registry.get('worldsync:member:1')?.assetUrl).toBeUndefined();
    expect(api.isMirror('worldsync:member:1')).toBe(false);
    expect(scene.skeletons.length).toBe(0);
    expect(containers[0]!.meshes.every((m) => m.isDisposed())).toBe(true);
  });

  it('a load that FAILS after its id was deleted registers no errored ghost either (#315)', async () => {
    let release = (): void => {};
    gates = [new Promise<void>((r) => (release = r))];
    expect(api.createMirror(spec({ url: 'http://viewer.test/avatars/missing.glb' }))).toBe(true);
    expect(api.deleteMirror('worldsync:member:1')).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(registry.get('worldsync:member:1')).toBeUndefined();
    expect(api.createMirror(spec({ url: AVATAR_URL }))).toBe(true);
    await until(() => registry.get('worldsync:member:1')?.status === 'loaded');
  });

  it('a label on a capsule mirror works the same, without an avatar', () => {
    api.createMirror(spec({ label: 'member 1' }));
    const label = scene.getMeshByName('label:worldsync:member:1');
    expect(label).not.toBeNull();
    expect(label!.parent).toBe(registry.get('worldsync:member:1')!.rootNode);
  });

  // The label is sized to the name and sits just above the head.
  it('a longer name gets a wider label, at the same height just above the head (#422)', () => {
    api.createMirror(spec({ label: 'Al' }));
    api.createMirror({ ...spec({ label: 'Anonymous Beaver' }), id: 'worldsync:member:2' });
    const short = scene.getMeshByName('label:worldsync:member:1')!;
    const long = scene.getMeshByName('label:worldsync:member:2')!;
    expect(long.scaling.x).toBeGreaterThan(short.scaling.x);
    expect(long.scaling.y).toBe(short.scaling.y);
    expect(long.position.y - long.scaling.y / 2).toBeGreaterThanOrEqual(1.85);
    expect(long.position.y).toBeLessThanOrEqual(2.05);
  });

  // Eyes on the default avatar, and the tint rule (profiles/client-hints.md,
  // hints:people tint): the material named `tint` takes the person's colour;
  // everything else (the eyes) keeps its own.
  it('the default avatar has eyes, and a tint leaves them their own colour (#425 test 3)', async () => {
    api.createMirror(spec({ url: AVATAR_URL, tint: { r: 1, g: 0, b: 0 } }));
    await until(() => registry.get('worldsync:member:1')?.status === 'loaded');
    const root = registry.get('worldsync:member:1')!.rootNode!;
    type Mat = { name: string; albedoColor?: { r: number; g: number; b: number } };
    const mats = root.getChildMeshes(false).map((m) => m.material as unknown as Mat | null).filter((m): m is Mat => m !== null);
    const body = mats.filter((m) => m.name.startsWith('tint'));
    const eyes = mats.filter((m) => m.name.startsWith('eye'));
    expect(body.length).toBeGreaterThan(0);
    expect(eyes.length).toBeGreaterThanOrEqual(2);
    for (const m of body) expect(m.albedoColor).toMatchObject({ r: 1, g: 0, b: 0 });
    for (const m of eyes) expect(m.albedoColor).not.toMatchObject({ r: 1, g: 0, b: 0 });
  });

  it('a label height from the world places the label there (#425 test 12)', () => {
    api.createMirror(spec({ label: 'Bob', labelHeight: 2.5 }));
    expect(scene.getMeshByName('label:worldsync:member:1')!.position.y).toBeCloseTo(2.5, 5);
  });

  it("a world's avatar that will not load falls back to the shell's own (#425 test 12)", async () => {
    api.createMirror(spec({ url: 'http://viewer.test/avatars/missing.glb', fallbackUrl: AVATAR_URL }));
    await until(() => registry.get('worldsync:member:1')?.status === 'loaded');
    expect(api.isMirror('worldsync:member:1')).toBe(true);
  });

  it('an avatar that fails to load still registers, errored, and the mirror can still be deleted', async () => {
    api.createMirror(spec({ url: 'http://viewer.test/avatars/missing.glb' }));
    await until(() => registry.get('worldsync:member:1')?.status === 'errored');
    expect(api.isMirror('worldsync:member:1')).toBe(true);
    expect(api.deleteMirror('worldsync:member:1')).toBe(true);
  });
});
