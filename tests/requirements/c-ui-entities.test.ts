// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// @vitest-environment jsdom
// Requirements tier — world-space UI entities, keyed to conformance
// clauses C.14-C.18. Behavior-asserting; the world-space rendering is a
// REGISTERED DEVIATION (v4 renders UI in world space rather than as a
// screen-space overlay; 4.0's 2D UI is the html entity), and on-click-event
// is recorded at build and executed by the script input dispatcher; both are
// asserted here as expected.
// Line comments ONLY (the Vite 8 block-comment clause-id trap).
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Texture, DynamicTexture } from '../../src/engine/shaderImports';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createCapabilityRegistry } from '../../src/capabilities/capabilityRegistry';
import {
  createTextPlane,
  createImagePlane,
  createButtonPlane,
  placeUiChild,
} from '../../src/scene/uiEntity';
import type {
  VemlButtonEntity,
  VemlImageEntity,
  VemlResourceRef,
  VemlTextEntity,
} from '../../src/veml/documentModel';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}
function parse(xml: string) {
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

describe('C.14 canvas construction + world-space deviation', () => {
  it('C.14 a canvas builds a world-space frame node (no mesh), registered', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    await buildWorld(
      parse(`<veml><environment><entity xsi:type="canvas" tag="c"></entity></environment></veml>`),
      w.scene,
      reg,
      { capabilityRegistry: createCapabilityRegistry() },
    );
    const canvas = reg.findByTag('c');
    expect(canvas?.type).toBe('canvas');
    // world-space frame: a TransformNode rootNode, and NO walkable mesh.
    expect(canvas?.rootNode).toBeDefined();
    expect(reg.walkableMeshes().length).toBe(0);
    warn.mockRestore();
    w.dispose();
  });

  it('C.14 a canvastransform ON a canvas is rejected (Unity parity: skip)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    await buildWorld(
      parse(`<veml><environment><entity xsi:type="canvas" tag="c">
        <transform xsi:type="canvastransform">
          <position-percent x="0" y="0"></position-percent>
          <size-percent x="1" y="1"></size-percent>
        </transform></entity></environment></veml>`),
      w.scene,
      reg,
      { capabilityRegistry: createCapabilityRegistry() },
    );
    expect(reg.count).toBe(0);
    warn.mockRestore();
    w.dispose();
  });
});

describe('C.15 UI element placement via canvas-transform', () => {
  it('C.15 position-percent/size-percent honored as proportional placement', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(
      plane,
      {
        kind: 'canvastransform',
        positionPercent: { x: 0.25, y: 0.75 },
        sizePercent: { x: 0.5, y: 0.3 },
      },
      0,
    );
    expect(plane.scaling.x).toBeCloseTo(0.5);
    expect(plane.scaling.y).toBeCloseTo(0.3);
    expect(plane.position.x).toBeCloseTo(-0.25); // 0.25 - 0.5
    expect(plane.position.y).toBeCloseTo(-0.25); // 0.5 - 0.75
    w.dispose();
  });

  it('C.15 stretch-to-parent fills the parent rect', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(
      plane,
      {
        kind: 'canvastransform',
        positionPercent: { x: 0.9, y: 0.1 },
        sizePercent: { x: 0.1, y: 0.1 },
        stretchToParent: true,
      },
      0,
    );
    expect(plane.scaling.x).toBeCloseTo(1);
    expect(plane.scaling.y).toBeCloseTo(1);
    expect(plane.position.x).toBeCloseTo(0);
    expect(plane.position.y).toBeCloseTo(0);
    w.dispose();
  });
});

describe('C.16 text construction', () => {
  it('C.16 a text entity yields a DynamicTexture on an unlit emissive plane', () => {
    const w = makeScene();
    const entity: VemlTextEntity = {
      type: 'text',
      tag: 't',
      text: 'Hello',
      fontSize: 40,
      color: '#00ff00ff',
      textAlignHorizontal: 'center',
      children: [],
      placementSockets: [],
    };
    const build = createTextPlane(entity, w.scene);
    expect(build.texture).toBeInstanceOf(DynamicTexture);
    expect(build.material.disableLighting).toBe(true);
    w.dispose();
  });
});

describe('C.17 image construction', () => {
  it('C.17 an image entity textures its plane from the resolved image-file URL', () => {
    const w = makeScene();
    const imageFile: VemlResourceRef = {
      raw: 'assets/ui-label.png',
      resolved: 'https://worlds.example.com/demo/assets/ui-label.png',
    };
    const entity: VemlImageEntity = {
      type: 'image',
      tag: 'i',
      imageFile,
      children: [],
      placementSockets: [],
    };
    // The client fetches the picture itself (Babylon is never given a world's
    // address to fetch), so the address it asks for is what the clause is about.
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(null, { status: 404 });
    });
    const build = createImagePlane(entity, w.scene);
    expect(build.texture).toBeInstanceOf(Texture);
    // The address asked for is the RESOLVED url (A.9), not the raw one.
    expect(asked).toEqual(['https://worlds.example.com/demo/assets/ui-label.png']);
    vi.unstubAllGlobals();
    w.dispose();
  });
});

describe('C.18 button construction + on-click deferred', () => {
  it('C.18 a button is pickable and records on-click-event without executing it', () => {
    const w = makeScene();
    const entity: VemlButtonEntity = {
      type: 'button',
      tag: 'b',
      onClickEvent: 'doThing()',
      color: '#3c7ad2ff',
      children: [],
      placementSockets: [],
    };
    const build = createButtonPlane(entity, w.scene);
    expect(build.mesh.isPickable).toBe(true);
    // recorded for the scripting layer; the plane builder never executes it.
    expect(build.onClickEvent).toBe('doThing()');
    w.dispose();
  });
});
