// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sun's light in the eye: a flare when the sun is in view and nothing is
 * in its way, and bloom around what is brightest. The flare's pictures are
 * made, not fetched: soft glows, rings and discs.
 */
import { describe, expect, it } from 'vitest';

describe('the sun’s flare pictures', () => {
  it('are a glow bright in the middle and gone at the edge, a ring brightest at its radius, and a soft-edged disc', async () => {
    const { flareImage } = await import('../../src/scene/planet/sunEffectsChunk');
    const size = 64;
    const alphaAt = (img: Float32Array, x: number, y: number) => img[(y * size + x) * 4 + 3]!;
    const glow = flareImage('glow', size);
    expect(glow).toHaveLength(size * size * 4);
    expect(alphaAt(glow, 32, 32)).toBeGreaterThan(0.8);
    expect(alphaAt(glow, 32, 32)).toBeLessThanOrEqual(1);
    expect(alphaAt(glow, 0, 32)).toBe(0);
    expect(alphaAt(glow, 48, 32)).toBeLessThan(alphaAt(glow, 36, 32));
    const ring = flareImage('ring', size);
    expect(alphaAt(ring, 32, 32)).toBeLessThan(alphaAt(ring, 32 + 23, 32));
    expect(alphaAt(ring, 0, 32)).toBe(0);
    const disc = flareImage('disc', size);
    expect(alphaAt(disc, 32, 32)).toBeGreaterThan(0.4);
    expect(alphaAt(disc, 32 + 20, 32)).toBeGreaterThan(0.4);
    expect(alphaAt(disc, 63, 32)).toBe(0);
    // Drawn by adding to the view: each picture is in its colour, as in its alpha.
    for (const img of [glow, ring, disc]) for (let i = 0; i < img.length; i += 4) expect(img[i]).toBe(img[i + 3]);
  });

  it('are nothing at all along their border, so no picture ends at an edge on a dark sky', async () => {
    const { flareImage } = await import('../../src/scene/planet/sunEffectsChunk');
    for (const size of [64, 128]) {
      for (const kind of ['glow', 'ring', 'disc'] as const) {
        const img = flareImage(kind, size);
        for (let i = 0; i < size; i++) {
          for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]] as const) expect(img[(y * size + x) * 4 + 3], `${kind} ${size} ${x},${y}`).toBe(0);
        }
      }
    }
  });

  it('the glow fades in steps too fine to see: every texel out from the middle is dimmer than the last, down to far less than a byte can hold', async () => {
    const { flareImage } = await import('../../src/scene/planet/sunEffectsChunk');
    const size = 64;
    const glow = flareImage('glow', size);
    const row: number[] = [];
    for (let x = 32; x < size; x++) row.push(glow[(32 * size + x) * 4 + 3]!);
    const lit = row.filter((v) => v > 0);
    for (let i = 1; i < lit.length; i++) expect(lit[i], `texel ${i}`).toBeLessThan(lit[i - 1]!);
    expect(lit.length).toBeGreaterThanOrEqual(28);
    // The dimmest lit texel is far below the least a byte can hold: a picture held in bytes ends its fade on a
    // step from one byte to none, and that step is several screen levels on black once the view is drawn in
    // high dynamic range and brightened for the screen.
    expect(lit.at(-1)!).toBeLessThan(1 / 255 / 4);
    // And the last step down to nothing is no bigger than the steps before it.
    expect(lit.at(-1)!).toBeLessThan(lit.at(-2)! - lit.at(-1)! + 1e-9);
  });

  it("are kept by the engine as half-float pictures, smoothed between texels, where the device can smooth them", async () => {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { FreeCamera } = await import('@babylonjs/core/Cameras/freeCamera');
    const { Vector3 } = await import('@babylonjs/core/Maths/math.vector');
    const { createSunEffects, flareTexels } = await import('../../src/scene/planet/sunEffectsChunk');
    // Half floats, as the engine stores them: one is 0x3c00, a half 0x3800, nothing 0.
    expect([...flareTexels(new Float32Array([1, 0.5, 0, 1]))]).toEqual([0x3c00, 0x3800, 0, 0x3c00]);
    const made = (smooth: boolean) => {
      const engine = new NullEngine();
      engine.getCaps().textureHalfFloatLinearFiltering = smooth;
      const scene = new Scene(engine);
      const camera = new FreeCamera('eye', Vector3.Zero(), scene);
      const before = scene.textures.length;
      const effects = createSunEffects(scene, camera, { bloom: false });
      const textures = scene.textures.slice(before).map((t) => ({ type: t.textureType, sampling: (t as unknown as { samplingMode: number }).samplingMode }));
      effects.dispose();
      return textures;
    };
    expect(made(true)).toEqual(Array(5).fill({ type: 2, sampling: 2 }));
    // A device that cannot smooth half floats would draw them as blocks: it keeps the pictures in bytes, smoothed.
    expect(made(false)).toEqual(Array(5).fill({ type: 0, sampling: 3 }));
  });
});

describe('what stands between the eye and the sun', () => {
  const EYE = { x: 0, y: 0, z: 0 };
  const SUNWARD = { x: 0, y: 0, z: 1 };

  async function world() {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { CreateBox } = await import('@babylonjs/core/Meshes/Builders/boxBuilder');
    const { StandardMaterial } = await import('../../src/engine/shaderImports');
    const { sunInSight } = await import('../../src/scene/planet/sunEffectsChunk');
    const scene = new Scene(new NullEngine());
    /** A slab across the line to the sun, `z` metres out. */
    const slab = (name: string, z: number) => {
      const mesh = CreateBox(name, { width: 4, height: 4, depth: 0.1 }, scene);
      mesh.position.z = z;
      mesh.material = new StandardMaterial(name, scene);
      mesh.computeWorldMatrix(true);
      return mesh;
    };
    /** As the model loader leaves a material whose file marks it: the file's extras, kept beside it. */
    const marked = (mesh: ReturnType<typeof slab>, extras: Record<string, unknown>) => {
      mesh.material!.metadata = { gltf: { extras } };
    };
    return { scene, slab, marked, clear: () => sunInSight(scene, EYE, SUNWARD, 1000) };
  }

  it('nothing in the way: the sun is in sight', async () => {
    const w = await world();
    expect(w.clear()).toBe(true);
  });

  it('a wall hides it, and a wall off to the side does not', async () => {
    const w = await world();
    const wall = w.slab('wall', 5);
    expect(w.clear()).toBe(false);
    wall.position.x = 50;
    wall.computeWorldMatrix(true);
    expect(w.clear()).toBe(true);
  });

  it('window glass does not: a material drawn blended is seen through', async () => {
    const w = await world();
    // As a model's blended material arrives, and as one made see-through by its alpha alone.
    w.slab('pane', 3).material!.transparencyMode = 2;
    w.slab('tinted', 4).material!.alpha = 0.3;
    expect(w.clear()).toBe(true);
  });

  it('a wall beyond the glass still hides it', async () => {
    const w = await world();
    w.slab('pane', 3).material!.transparencyMode = 2;
    w.slab('wall', 8);
    expect(w.clear()).toBe(false);
  });

  it('a cut-out material hides it: its holes are not asked about', async () => {
    const w = await world();
    w.slab('leaves', 3).material!.transparencyMode = 1;
    expect(w.clear()).toBe(false);
  });

  it('a material its model marks as backdrop does not: it is a picture of what lies beyond, the sun with it', async () => {
    const w = await world();
    w.marked(w.slab('sky', 400), { veml_backdrop: true });
    expect(w.clear()).toBe(true);
    // Blender writes a ticked custom property as 1.
    w.marked(w.slab('ground far below', 600), { veml_backdrop: 1 });
    expect(w.clear()).toBe(true);
  });

  it('a mark that is off, or some other mark, leaves the material in the way', async () => {
    const w = await world();
    const sky = w.slab('sky', 400);
    w.marked(sky, { veml_backdrop: false });
    expect(w.clear()).toBe(false);
    w.marked(sky, { veml_glazing: true });
    expect(w.clear()).toBe(false);
  });

  it('a post in front of the backdrop still hides it', async () => {
    const w = await world();
    w.marked(w.slab('sky', 400), { veml_backdrop: true });
    w.slab('pane', 3).material!.transparencyMode = 2;
    w.slab('post', 6);
    expect(w.clear()).toBe(false);
  });

  it('what cannot be picked, is hidden or is switched off was never in the way', async () => {
    const w = await world();
    w.slab('unpickable', 3).isPickable = false;
    w.slab('hidden', 4).isVisible = false;
    w.slab('off', 5).setEnabled(false);
    expect(w.clear()).toBe(true);
  });
});
