// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * An asset's alternatives by quality level (VEML §4.4): a world may name
 * lighter files for a model, and the client loads the one the visitor's
 * level calls for. A world that names none is loaded exactly as before.
 * When the level changes, only the assets whose file changes are loaded
 * again, in place: the entity, its node and its children stay.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createAssetLevels, type QualityLevel } from '../../src/scene/assetLevels';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { VemlMeshEntity } from '../../src/veml/documentModel';

const BASE = 'https://worlds.example.com/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world = (body: string): string => `<veml xmlns="${NS}" version="4.0"><metadata><title>t</title></metadata><environment>${body}</environment></veml>`;

const HALL = `<asset tag="hall" id="hall" src="hall.glb">
  <primitive tag="plinth" shape="cube"/>
  <source quality="medium" src="hall-light.glb"/>
</asset>`;

function parse(xml: string) {
  const result = parseWorld40Xml(xml, BASE);
  if (!result.ok) throw new Error('fixture parse failed: ' + JSON.stringify(result.report.errors));
  return result.document;
}

/** A chunk that makes one box and one material per file it is handed. */
function fakeChunk(): () => Promise<GltfChunkModule> {
  return async () => ({
    async loadGlbContainer(_bytes, s, name) {
      const container = new AssetContainer(s);
      const mesh = CreateBox(`mesh of ${name}`, { size: 1 }, s);
      const mat = new StandardMaterial(`material of ${name}`, s);
      mesh.material = mat;
      container.meshes.push(mesh);
      container.materials.push(mat);
      container.rootNodes.push(mesh);
      return container;
    },
  });
}

/** A fetch that records what was asked for and answers 404 for the addresses in `missing`. */
function recordingFetch(asked: string[], missing: string[] = []): typeof fetch {
  return (async (input: unknown) => {
    const url = String(input);
    asked.push(url.slice(url.lastIndexOf('/') + 1));
    const gone = missing.some((m) => url.endsWith(m));
    const bytes = new Uint8Array([1, 2, 3, 4]);
    return {
      ok: !gone,
      status: gone ? 404 : 200,
      statusText: gone ? 'Not Found' : 'OK',
      headers: { get: (k: string) => (k.toLowerCase() === 'content-length' ? String(bytes.length) : null) },
      body: null,
      async arrayBuffer() {
        return bytes.buffer;
      },
    } as unknown as Response;
  }) as unknown as typeof fetch;
}

async function build(body: string, level: QualityLevel | null, missing: string[] = []) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const registry = createEntityRegistry();
  const asked: string[] = [];
  let now = level ?? 'ultra';
  const levels = createAssetLevels(() => now);
  await buildWorld(parse(world(body)), scene, registry, {
    gltfChunkLoader: fakeChunk(),
    fetchImpl: recordingFetch(asked, missing),
    ...(level !== null ? { assetLevels: levels } : {}),
  });
  return { scene, registry, asked, levels, setLevel: (l: QualityLevel) => void (now = l), dispose: () => engine.dispose() };
}

describe('the document says which lighter files a model has', () => {
  it('each alternative arrives with its level and its address beside the world', () => {
    const hall = parse(world(HALL)).environment.entities[0] as VemlMeshEntity;
    expect(hall.meshResources.map((r) => r.resolved)).toEqual(['https://worlds.example.com/hall/hall.glb']);
    expect(hall.meshAlternatives).toEqual([{ quality: 'medium', resource: { raw: 'hall-light.glb', resolved: 'https://worlds.example.com/hall/hall-light.glb' } }]);
  });

  it('a model with none says nothing about alternatives', () => {
    const lamp = parse(world(`<asset tag="lamp" src="lamp.glb"/>`)).environment.entities[0] as VemlMeshEntity;
    expect(lamp.meshAlternatives).toBeUndefined();
  });
});

describe('the client loads the file the visitor’s level calls for', () => {
  it('at or below an alternative’s level, that file; above it, the model’s own', async () => {
    for (const [level, file] of [['low', 'hall-light.glb'], ['medium', 'hall-light.glb'], ['high', 'hall.glb'], ['ultra', 'hall.glb']] as const) {
      const w = await build(HALL, level);
      expect(w.asked, level).toEqual([file]);
      expect(w.registry.get('hall')!.assetUrl, level).toBe(`https://worlds.example.com/hall/${file}`);
      w.dispose();
    }
  });

  it('with several, the lowest that is not below the level', async () => {
    const chair = `<asset tag="chair" src="chair.glb"><source quality="high" src="chair-mid.glb"/><source quality="low" src="chair-small.glb"/></asset>`;
    for (const [level, file] of [['low', 'chair-small.glb'], ['medium', 'chair-mid.glb'], ['high', 'chair-mid.glb'], ['ultra', 'chair.glb']] as const) {
      const w = await build(chair, level);
      expect(w.asked, level).toEqual([file]);
      w.dispose();
    }
  });

  it('a caller that states no level gets the model’s own file', async () => {
    const w = await build(HALL, null);
    expect(w.asked).toEqual(['hall.glb']);
    w.dispose();
  });

  it('a world that names no alternatives is asked for exactly what it was before, and nothing is kept to watch', async () => {
    const plain = `<asset tag="a" src="a.glb"/><asset tag="b" src="b.glb"/>`;
    const before = await build(plain, null);
    const after = await build(plain, 'low');
    expect(after.asked).toEqual(before.asked);
    expect(after.levels.watched).toBe(0);
    before.dispose();
    after.dispose();
  });

  it('an alternative that cannot be fetched gives way to the model’s own file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const w = await build(HALL, 'low', ['hall-light.glb']);
    expect(w.asked).toEqual(['hall-light.glb', 'hall.glb']);
    const hall = w.registry.get('hall')!;
    expect(hall.status).toBe('loaded');
    expect(hall.assetUrl).toBe('https://worlds.example.com/hall/hall.glb');
    warn.mockRestore();
    w.dispose();
  });
});

describe('when the visitor’s level changes', () => {
  it('an asset whose file changes is loaded again in place: same entity, same node, its children untouched', async () => {
    const w = await build(HALL, 'ultra');
    const hall = w.registry.get('hall')!;
    const node = hall.rootNode!;
    const plinth = w.registry.findByTag('plinth')!;
    const oldMesh = hall.ownedMeshes()[0]!;
    const oldMaterial = oldMesh.material!;
    const version = w.registry.version;

    w.setLevel('low');
    await w.levels.refresh();

    expect(w.asked).toEqual(['hall.glb', 'hall-light.glb']);
    const again = w.registry.get('hall')!;
    expect(again).toBe(hall);
    expect(again.rootNode).toBe(node);
    expect(node.isDisposed()).toBe(false);
    expect(again.assetUrl).toBe('https://worlds.example.com/hall/hall-light.glb');
    expect(again.ownedMeshes()).toHaveLength(1);
    expect(again.ownedMeshes()[0]).not.toBe(oldMesh);
    expect(again.ownedMeshes()[0]!.parent).toBe(node);
    expect(again.ownedMeshes()[0]!.checkCollisions).toBe(true);
    // What the old file brought is gone, mesh and material both.
    expect(oldMesh.isDisposed()).toBe(true);
    expect(w.scene.materials).not.toContain(oldMaterial);
    // The child the document put under the model is still there, under the same node.
    expect(plinth.isDisposed()).toBe(false);
    expect(plinth.rootNode!.parent).toBe(node);
    expect(w.registry.count).toBe(2);
    // Whoever watches the set of meshes hears of it.
    expect(w.registry.version).toBeGreaterThan(version);
    w.dispose();
  });

  it('an asset whose file does not change is left alone', async () => {
    const w = await build(`${HALL}<asset tag="lamp" id="lamp" src="lamp.glb"/>`, 'low');
    const mesh = w.registry.get('hall')!.ownedMeshes()[0]!;
    w.setLevel('medium');
    await w.levels.refresh();
    expect(w.asked).toEqual(['hall-light.glb', 'lamp.glb']);
    expect(w.registry.get('hall')!.ownedMeshes()[0]).toBe(mesh);
    w.dispose();
  });

  it('a new file that cannot be loaded leaves what was drawn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const w = await build(HALL, 'ultra', ['hall-light.glb']);
    const mesh = w.registry.get('hall')!.ownedMeshes()[0]!;
    w.setLevel('low');
    await w.levels.refresh();
    expect(w.registry.get('hall')!.ownedMeshes()[0]).toBe(mesh);
    expect(mesh.isDisposed()).toBe(false);
    expect(w.registry.get('hall')!.assetUrl).toBe('https://worlds.example.com/hall/hall.glb');
    warn.mockRestore();
    w.dispose();
  });

  it('a level that changes back and forth settles on the last one', async () => {
    const w = await build(HALL, 'ultra');
    w.setLevel('low');
    const first = w.levels.refresh();
    w.setLevel('ultra');
    await Promise.all([first, w.levels.refresh()]);
    expect(w.registry.get('hall')!.assetUrl).toBe('https://worlds.example.com/hall/hall.glb');
    w.dispose();
  });

  it('an entity the world has since removed is forgotten, not loaded', async () => {
    const w = await build(HALL, 'ultra');
    w.registry.get('hall')!.dispose();
    w.setLevel('low');
    await w.levels.refresh();
    expect(w.asked).toEqual(['hall.glb']);
    expect(w.levels.watched).toBe(0);
    w.dispose();
  });

  it('a model that carries the world’s sun: the new sun is offered shadows only once the old sun is gone', async () => {
    const { DirectionalLight } = await import('@babylonjs/core/Lights/directionalLight');
    const { Vector3 } = await import('@babylonjs/core/Maths/math.vector');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const registry = createEntityRegistry();
    let now: QualityLevel = 'ultra';
    const levels = createAssetLevels(() => now);
    /** How many suns stood in the scene each time one was offered shadows. */
    const sunsAtOffer: number[] = [];
    const counted: number[] = [];
    await buildWorld(parse(world(`<asset tag="lights" id="lights" src="lights.glb"><source quality="medium" src="lights-light.glb"/></asset>`)), scene, registry, {
      gltfChunkLoader: async () => ({
        async loadGlbContainer(_bytes, s) {
          const container = new AssetContainer(s);
          container.lights.push(new DirectionalLight('Sun', new Vector3(0, -1, 0), s));
          return container;
        },
      }),
      fetchImpl: recordingFetch([]),
      honorEmbeddedLights: true,
      onAssetLights: (n) => void counted.push(n),
      shadows: {
        attach: async () => void sunsAtOffer.push(new Set(scene.lights.filter((l) => !l.isDisposed())).size),
        track: () => undefined,
        report: () => ({ mapSize: 1024, generators: [], declined: [] }),
        setMapSize: async () => undefined,
        setCasterCap: () => undefined,
        detach: () => undefined,
        setDefaultLook: () => undefined,
        setDetail: () => undefined,
        dispose: () => undefined,
      },
      assetLevels: levels,
    });
    expect(sunsAtOffer).toEqual([1]);

    now = 'low';
    await levels.refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(sunsAtOffer).toEqual([1, 1]);
    expect(new Set(scene.lights.filter((l) => !l.isDisposed())).size).toBe(1);
    // The world's lights are counted once, however often their file is replaced.
    expect(counted).toEqual([1]);
    engine.dispose();
  });
});
