// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests for scene construction from a VemlDocument.
// jsdom supplies DOMParser for parseVeml; the glTF chunk
// and asset fetch are INJECTED so these run fast and deterministically
// without the real loader (gltfChunk.test.ts covers the real glb).
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { WorldLoadProgressEvent } from '../../src/scene/loadProgress';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function parse(xml: string) {
  const result = parseVeml(xml, BASE);
  if (!result.ok) throw new Error('fixture parse failed: ' + JSON.stringify(result.report.errors));
  return result.document;
}

/** A chunk loader that fabricates a 1-mesh AssetContainer (no real loader). */
function fakeChunk(scene: Scene): { loader: () => Promise<GltfChunkModule>; calls: () => number } {
  let calls = 0;
  const loader = async (): Promise<GltfChunkModule> => {
    calls++;
    return {
      async loadGlbContainer(_bytes, s) {
        const container = new AssetContainer(s);
        const mesh = CreateBox('glbmesh', { size: 1 }, s);
        const mat = new StandardMaterial('glbmat', s);
        mesh.material = mat;
        container.meshes.push(mesh);
        container.materials.push(mat);
        container.rootNodes.push(mesh);
        return container;
      },
    };
  };
  return { loader, calls: () => calls };
}

/** A fetch that returns fixed bytes with a Content-Length. */
function okFetch(bytes = new Uint8Array([1, 2, 3, 4])): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (k: string) => (k.toLowerCase() === 'content-length' ? String(bytes.length) : null) },
      body: null,
      async arrayBuffer() {
        return bytes.buffer;
      },
    }) as unknown as Response) as unknown as typeof fetch;
}

describe('buildWorld structure (Story 2.3 AC1)', () => {
  it('builds nested containers + all primitives, parented per nesting, registry per entity', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="container" tag="grp">
        <transform xsi:type="scaletransform"><position x="1" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
        <entity xsi:type="cubemesh" tag="c1"><color>#ff0000</color></entity>
        <entity xsi:type="spheremesh" tag="s1"><color>blue</color></entity>
      </entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { gltfChunkLoader: () => Promise.reject(new Error('no glb here')) });
    expect(reg.count).toBe(3);
    const grp = reg.findByTag('grp')!;
    const c1 = reg.findByTag('c1')!;
    expect(c1.type).toBe('cubemesh');
    // c1's mesh is parented to grp's container node.
    expect(c1.rootNode!.parent).toBe(grp.rootNode);
    // Primitives are collidable.
    expect(c1.ownedMeshes()[0]!.checkCollisions).toBe(true);
    w.dispose();
  });

  it('skips a buildable entity (and its subtree) when tag is missing (C.7)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="container">
        <entity xsi:type="cubemesh" tag="orphan"><color>red</color></entity>
      </entity>
      <entity xsi:type="cubemesh" tag="kept"><color>green</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.findByTag('kept')).toBeDefined();
    expect(reg.findByTag('orphan')).toBeUndefined(); // subtree skipped with parent
    expect(reg.count).toBe(1);
    warn.mockRestore();
    w.dispose();
  });

  it('skips a container with a sizetransform (containers accept scaletransform only, C.8)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="container" tag="bad">
        <transform xsi:type="sizetransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><size x="1" y="1" z="1"/></transform>
      </entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.count).toBe(0);
    warn.mockRestore();
    w.dispose();
  });

  it('builds the UI tier (text — 2.6) and skips still-degraded types (terrain — 2.5)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="text" tag="t1" text="hi" font-size="20"/>
      <entity xsi:type="terrain" tag="tr1"/>
      <entity xsi:type="cubemesh" tag="c1"><color>red</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    // text BUILDS (world-space UI); terrain degrades and is skipped.
    expect(reg.count).toBe(2);
    expect(reg.findByTag('t1')).toBeDefined();
    expect(reg.findByTag('c1')).toBeDefined();
    expect(reg.findByTag('tr1')).toBeUndefined();
    warn.mockRestore();
    w.dispose();
  });
});

describe('buildWorld glb mesh entities (Story 2.3 AC1/AC3/AC5)', () => {
  it('loads a glb mesh, applies sizetransform from container bounds, registers it', async () => {
    const w = makeScene();
    const { loader, calls } = fakeChunk(w.scene);
    const events: WorldLoadProgressEvent[] = [];
    const doc = parse(`<veml><environment>
      <entity xsi:type="mesh" tag="floor">
        <transform xsi:type="sizetransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><size x="40" y="0.2" z="40"/></transform>
        <mesh-name>floor</mesh-name>
        <mesh-resource>assets/box.glb</mesh-resource>
      </entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {
      gltfChunkLoader: loader,
      fetchImpl: okFetch(),
      onProgress: (e) => events.push(e),
    });
    expect(calls()).toBe(1);
    const floor = reg.findByTag('floor')!;
    expect(floor.status).toBe('loaded');
    expect(floor.ownedMeshes().length).toBeGreaterThan(0);
    expect(floor.ownedMeshes()[0]!.checkCollisions).toBe(true); // collidable
    // sizetransform: fake box is unit-ish -> scale factor ~40 on X.
    expect(floor.rootNode!.scaling.x).toBeCloseTo(40, 0);
    // The asset URL resolved against the world doc URL, progress emitted.
    const started = events.find((e) => e.kind === 'asset-started');
    expect(started!.url).toBe('https://worlds.example.com/demo/assets/box.glb');
    expect(events.some((e) => e.kind === 'asset-completed')).toBe(true);
    w.dispose();
  });

  it('tells the loader where the glb came from, so a file the glb names is found beside it', async () => {
    const w = makeScene();
    const fake = fakeChunk(w.scene);
    const bases: (string | undefined)[] = [];
    const loader = async (): Promise<GltfChunkModule> => {
      const chunk = await fake.loader();
      return {
        loadGlbContainer(bytes, s, name, engineKind, options) {
          bases.push(options?.baseUrl);
          return chunk.loadGlbContainer(bytes, s, name, engineKind, options);
        },
      };
    };
    const doc = parse(`<veml><environment>
      <entity xsi:type="mesh" tag="lounge">
        <transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
        <mesh-name>lounge</mesh-name>
        <mesh-resource>rooms/lounge.glb</mesh-resource>
      </entity>
    </environment></veml>`);
    await buildWorld(doc, w.scene, createEntityRegistry(), { gltfChunkLoader: loader, fetchImpl: okFetch() });
    expect(bases).toEqual(['https://worlds.example.com/demo/rooms/lounge.glb']);
    w.dispose();
  });

  it('AC3: a failed glb download registers the entity errored, world still loads', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const events: WorldLoadProgressEvent[] = [];
    const failFetch = (async () =>
      ({ ok: false, status: 404, statusText: 'Not Found', headers: { get: () => null }, body: null, async arrayBuffer() { return new ArrayBuffer(0); } }) as unknown as Response) as unknown as typeof fetch;
    const doc = parse(`<veml><environment>
      <entity xsi:type="mesh" tag="broken">
        <mesh-name>b</mesh-name>
        <mesh-resource>assets/missing.glb</mesh-resource>
      </entity>
      <entity xsi:type="cubemesh" tag="ok"><color>red</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { fetchImpl: failFetch, onProgress: (e) => events.push(e) });
    const broken = reg.findByTag('broken')!;
    expect(broken.status).toBe('errored');
    expect(broken.assetUrl).toBe('https://worlds.example.com/demo/assets/missing.glb');
    expect(reg.findByTag('ok')).toBeDefined(); // world still built the rest
    expect(events.some((e) => e.kind === 'asset-failed')).toBe(true);
    warn.mockRestore();
    w.dispose();
  });

  it('a pure-primitive world never invokes the glTF chunk loader (NFR2 negative)', async () => {
    const w = makeScene();
    const loader = vi.fn(() => Promise.reject(new Error('should not load')));
    const doc = parse(`<veml><environment>
      <entity xsi:type="cubemesh" tag="c1"><color>red</color></entity>
      <entity xsi:type="planemesh" tag="floor"><color>green</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { gltfChunkLoader: loader });
    expect(loader).not.toHaveBeenCalled();
    expect(reg.count).toBe(2);
    w.dispose();
  });
});
