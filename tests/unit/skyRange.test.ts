// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The sky is drawn behind everything whatever planes a world asks for: a dome
 * that fits between the planes is left as it is, and one that would be cut off
 * is brought just inside the far plane before the camera draws.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { drawSkyFirst, fitSkiesFor, keepSkyInRange, skyScaleFor } from '../../src/scene/environment/skyRange';

describe('a sky dome between the planes', () => {
  it('leaves a dome that already fits exactly as it was', () => {
    // The panorama dome as built today: 9000 across under a 10000 far plane.
    expect(skyScaleFor(4500, 1, 0.05, 10000)).toBe(1);
    // The procedural dome: 2000 across.
    expect(skyScaleFor(1000, 1, 0.05, 10000)).toBe(1);
  });

  it('brings a dome cut off by a near far plane just inside it', () => {
    const s = skyScaleFor(4500, 1, 0.05, 1);
    expect(4500 * s).toBeCloseTo(0.9, 9);
  });

  it('pushes a dome out past a far-off near plane', () => {
    const s = skyScaleFor(1000, 1, 5000, 1_000_000);
    expect(1000 * s).toBeGreaterThan(5000);
    expect(1000 * s).toBeLessThan(1_000_000);
  });

  it('scales the dome before a camera with a near far plane draws, and gives the observer back', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 0, 0), scene);
    camera.minZ = 0.05;
    camera.maxZ = 1;
    const dome = CreateSphere('dome', { diameter: 2000 }, scene);
    const leave = keepSkyInRange(dome, scene);
    scene.render();
    expect(dome.scaling.x * 1000).toBeCloseTo(0.9, 6);
    leave();
    camera.maxZ = 0.5;
    scene.render();
    expect(dome.scaling.x * 1000).toBeCloseTo(0.9, 6);
    scene.dispose();
    engine.dispose();
  });

  it("fits the domes to a camera that draws into a picture, which the scene's cameras do not announce", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera('main', Vector3.Zero(), scene);
    const picture = new FreeCamera('picture', Vector3.Zero(), scene);
    picture.minZ = 0.001;
    picture.maxZ = 2;
    const dome = CreateSphere('dome', { diameter: 2000 }, scene);
    const leave = keepSkyInRange(dome, scene);
    fitSkiesFor(scene, picture);
    expect(dome.scaling.x * 1000).toBeCloseTo(1.8, 6);
    leave();
    picture.maxZ = 1;
    fitSkiesFor(scene, picture);
    expect(dome.scaling.x * 1000).toBeCloseTo(1.8, 6);
    engine.dispose();
  });
});

describe('a sky drawn first', () => {
  it('is drawn before every other solid thing, whenever it was made; the rest keep their order, and blended things still come last', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 0, -20), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    const made = (name: string, alpha = 1) => {
      const mesh = CreateBox(name, { size: 1 }, scene);
      const material = new StandardMaterial(name, scene);
      material.alpha = alpha;
      mesh.material = material;
      return mesh;
    };
    const glass = made('glass', 0.5);
    const wall = made('wall');
    const floor = made('floor');
    const sky = made('sky');
    const drawn: string[] = [];
    for (const m of [glass, wall, floor, sky]) m.onBeforeRenderObservable.add(() => void drawn.push(m.name));
    scene.render();
    // As the engine orders them unasked: solid things by their materials' age, then the blended.
    expect(drawn).toEqual(['wall', 'floor', 'sky', 'glass']);

    const undo = drawSkyFirst(sky, scene);
    drawn.length = 0;
    scene.render();
    expect(drawn).toEqual(['sky', 'wall', 'floor', 'glass']);

    undo();
    drawn.length = 0;
    scene.render();
    expect(drawn).toEqual(['wall', 'floor', 'sky', 'glass']);
    engine.dispose();
  });
});
