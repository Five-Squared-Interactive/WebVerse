// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for EntityRegistry.portals(). The entity↔mesh↔
// link mapping the portal picker consumes: LOADED, non-disposed, link-carrying
// entities that own ≥1 mesh; cache invalidated on register/dispose.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlLink } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

const LINK: VemlLink = {
  href: '../world-b/index.veml',
  resolvedHref: 'https://host/world-b/index.veml',
  label: 'To World B',
};

describe('EntityRegistry.portals() (Story 4.4)', () => {
  it('includes a loaded link-carrying entity with its meshes; carries the link', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const mesh = CreateBox('portal', { size: 1 }, w.scene);
    const e = reg.register({ tag: 'portal-b', type: 'cubemesh', rootNode: mesh, meshes: [mesh], link: LINK });
    const portals = reg.portals();
    expect(portals).toHaveLength(1);
    expect(portals[0]!.entity).toBe(e);
    expect(portals[0]!.link).toBe(LINK);
    expect(portals[0]!.meshes).toContain(mesh);
    w.dispose();
  });

  it('EXCLUDES an entity without a link', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const mesh = CreateBox('plain', { size: 1 }, w.scene);
    reg.register({ tag: 'cube', type: 'cubemesh', rootNode: mesh, meshes: [mesh] });
    expect(reg.portals()).toHaveLength(0);
    w.dispose();
  });

  it('EXCLUDES a link-carrying entity that owns NO mesh (container/UI shape)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const node = new TransformNode('container', w.scene);
    reg.register({ tag: 'group', type: 'container', rootNode: node, link: LINK });
    expect(reg.portals()).toHaveLength(0);
    w.dispose();
  });

  it('cache invalidates on register and on dispose', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const m1 = CreateBox('p1', { size: 1 }, w.scene);
    const e1 = reg.register({ tag: 'p1', type: 'cubemesh', rootNode: m1, meshes: [m1], link: LINK });
    expect(reg.portals()).toHaveLength(1);
    const m2 = CreateBox('p2', { size: 1 }, w.scene);
    reg.register({ tag: 'p2', type: 'cubemesh', rootNode: m2, meshes: [m2], link: LINK });
    expect(reg.portals()).toHaveLength(2); // register invalidated the cache
    e1.dispose();
    const after = reg.portals();
    expect(after).toHaveLength(1); // dispose invalidated the cache
    expect(after[0]!.entity.tag).toBe('p2');
    w.dispose();
  });

  it('a disposed entity is absent from portals()', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const mesh = CreateBox('portal', { size: 1 }, w.scene);
    const e = reg.register({ tag: 'portal', type: 'cubemesh', rootNode: mesh, meshes: [mesh], link: LINK });
    e.dispose();
    expect(reg.portals()).toHaveLength(0);
    w.dispose();
  });
});
