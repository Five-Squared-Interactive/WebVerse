// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The html surface's DOM half: the iframe follows the quad's projection onto
 * the canvas each frame, hides when the quad is behind the viewer or off the
 * canvas, and gives up pointer events while the pointer is locked (so
 * mouse-look over the panel keeps working). A message is recognised by its
 * source window, nothing else.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import { createHtmlSurface } from '../../src/scene/htmlEntity';
import type { VemlHtmlEntity } from '../../src/veml/documentModel';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

const ENTITY: VemlHtmlEntity = {
  type: 'html',
  tag: 'panel',
  id: 'panel-1',
  url: { raw: 'panel/index.html', resolved: 'http://worlds.example/w/panel/index.html' },
  onMessage: 'panel.event',
  children: [],
  placementSockets: [],
};

function setup() {
  const engine = new NullEngine({
    renderWidth: 800,
    renderHeight: 600,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  const scene = new Scene(engine);
  const camera = new FreeCamera('cam', new Vector3(0, 1.6, -3), scene);
  camera.setTarget(new Vector3(0, 1.6, 0));
  scene.activeCamera = camera;
  const surface = createHtmlSurface(ENTITY, scene, { document });
  surface.mesh.position.set(0, 1.6, 0);
  scene.render(); // computes the view/projection matrices
  return { engine, scene, camera, surface };
}

describe('projection', () => {
  it('a quad in front of the viewer gets an on-canvas rectangle', () => {
    const { engine, scene, camera, surface } = setup();
    surface.project(camera, 800, 600);
    const s = surface.iframe.style;
    expect(s.display).not.toBe('none');
    const left = parseFloat(s.left);
    const top = parseFloat(s.top);
    const width = parseFloat(s.width);
    const height = parseFloat(s.height);
    expect(width).toBeGreaterThan(10);
    expect(height).toBeGreaterThan(10);
    // Centred horizontally, around the middle of the canvas.
    expect(left + width / 2).toBeCloseTo(400, -1);
    expect(top + height / 2).toBeCloseTo(300, -1);
    surface.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('a quad behind the viewer is hidden', () => {
    const { engine, scene, camera, surface } = setup();
    camera.setTarget(new Vector3(0, 1.6, -10)); // turn around
    scene.render();
    surface.project(camera, 800, 600);
    expect(surface.iframe.style.display).toBe('none');
    surface.dispose();
    scene.dispose();
    engine.dispose();
  });
});

describe('interaction and identity', () => {
  it('pointer events are the page\'s while the pointer is free, and the canvas\'s while it is locked', () => {
    const { engine, scene, surface } = setup();
    surface.setInteractive(true);
    expect(surface.iframe.style.pointerEvents).toBe('auto');
    surface.setInteractive(false);
    expect(surface.iframe.style.pointerEvents).toBe('none');
    surface.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('recognises a message by its source window only', () => {
    const { engine, scene, surface } = setup();
    expect(surface.isFrom(surface.iframe.contentWindow)).toBe(true);
    expect(surface.isFrom(window)).toBe(false);
    expect(surface.isFrom(null)).toBe(false);
    surface.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('a world script global installed by the sandbox is not reachable from the iframe (the capability boundary)', () => {
    // Two realms. The world API lives in QuickJS: `world`, `MeshEntity`,
    // `Logging` are real there. The embedded page lives in a browsing context
    // that has none of them and no way to any of them — its only outward
    // call is postMessage, which the session turns into an action.
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {});
    const typeOf = (expr: string): unknown => {
      const r = sandbox.evaluate(`typeof ${expr}`);
      return r.ok ? r.value : `error: ${r.error.message}`;
    };
    expect(typeOf('world')).toBe('object');
    expect(typeOf('world.actions.fire')).toBe('function');
    expect(typeOf('MeshEntity')).toBe('function');

    const { engine, scene, surface } = setup();
    const frame = surface.iframe.contentWindow as (Window & { eval(code: string): unknown }) | null;
    expect(frame).not.toBeNull();
    for (const name of ['world', 'MeshEntity', 'Logging', 'Entity', '__cb', '__actionsFire']) {
      expect(frame!.eval(`typeof ${name}`)).toBe('undefined');
    }
    // And the direction a page would try: nothing of the world is on its parent either.
    expect(frame!.eval('typeof parent.world')).toBe('undefined');
    surface.dispose();
    scene.dispose();
    engine.dispose();
    sandbox.dispose();
  });

  it('dispose removes the iframe and the quad', () => {
    const { engine, scene, surface } = setup();
    expect(document.contains(surface.iframe)).toBe(true);
    surface.dispose();
    expect(document.contains(surface.iframe)).toBe(false);
    expect(surface.mesh.isDisposed()).toBe(true);
    scene.dispose();
    engine.dispose();
  });
});
