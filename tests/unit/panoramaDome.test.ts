// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// A world's panorama sky is drawn behind the whole world, however far it
// reaches: the dome follows the visitor and spans most of the camera's own
// range, so geometry hundreds of metres out is never behind the sky.

import { describe, expect, it, vi } from 'vitest';
import { ANY_ORIGIN, OWN_ORIGIN_REFUSED, createWorldRules, setWorldAccess } from '../../src/net/worldRequests';
import { log } from '../../src/logging/runtimeLog';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('the panorama dome', () => {
  it('follows the camera and reaches most of its range, so a tower 650 m away stays in front of the sky', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', new Vector3(0, 2, 0), scene);
    camera.maxZ = 10_000;
    scene.activeCamera = camera;
    // A code-split chunk, loaded as the shell loads it: dynamically.
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
    const handle = await createPanoramaDome(PIXEL, scene);
    const mesh = scene.getMeshByName('panoramaDome_mesh')!;
    mesh.computeWorldMatrix(true);
    const radius = mesh.getBoundingInfo().boundingSphere.radiusWorld;
    expect(mesh.infiniteDistance).toBe(true);
    expect(radius).toBeGreaterThan(2_000);
    expect(radius).toBeLessThan(camera.maxZ);
    handle.dispose();
    engine.dispose();
  });

  it('writes no depth, so what a world draws farther off than the dome stands is still in front of the sky', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
    const handle = await createPanoramaDome(PIXEL, scene);
    // The world then asks to be drawn out to 50 km, and has a planet 40 km off: ten times the dome's own radius.
    camera.maxZ = 50_000;
    scene.render();
    const mesh = scene.getMeshByName('panoramaDome_mesh')!;
    mesh.computeWorldMatrix(true);
    const e = mesh.getBoundingInfo().boundingBox.extendSizeWorld;
    expect(Math.max(e.x, e.y, e.z)).toBeLessThan(40_000);
    // A dome that wrote its depth would hide everything past its own radius.
    expect(mesh.material!.disableDepthWrite).toBe(true);
    handle.dispose();
    engine.dispose();
  });

  it('is drawn before solid things, even ones made before it, and is itself solid: never among the cut-outs, which are drawn after', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', new Vector3(0, 2, -10), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    // A world's wall, made first: its material is older than the dome's, and solid things are otherwise drawn
    // oldest material first.
    const wall = CreateBox('wall', { size: 2 }, scene);
    wall.material = new StandardMaterial('wall', scene);
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
    const handle = await createPanoramaDome(PIXEL, scene);
    const sky = scene.getMeshByName('panoramaDome_mesh')!;
    const drawn: string[] = [];
    for (const m of [sky, wall]) (m as Mesh).onBeforeRenderObservable.add(() => void drawn.push(m.name));
    scene.render();
    expect(drawn).toEqual(['panoramaDome_mesh', 'wall']);
    expect(sky.material!.needAlphaTestingForMesh(sky)).toBe(false);
    expect(sky.material!.needAlphaBlendingForMesh(sky)).toBe(false);
    handle.dispose();
    engine.dispose();
  });

  it('asks for the picture once, as the world may ask, and gives Babylon an address of the page\'s own', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
    setWorldAccess(
      scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        calls.push({ url: String(input), credentials: init?.credentials });
        return new Response('sky', { status: 200 });
      }) as typeof fetch),
    );
    // jsdom has no object URLs of its own.
    const letGo = vi.fn();
    Object.assign(URL, { createObjectURL: () => 'blob:https://client.example/held-sky', revokeObjectURL: letGo });
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');

    const handle = await createPanoramaDome('https://evil.example/sky.jpg', scene);

    // The dome stands at once; its picture arrives behind it, so a large sky never holds up the world.
    const addresses = (): string[] =>
      scene.textures.map((t) => (t as { url?: string | null }).url).filter((u): u is string => typeof u === 'string' && u !== '');
    expect(addresses()).toEqual([]);
    await vi.waitFor(() => expect(addresses().length).toBeGreaterThan(0));
    expect(calls).toEqual([{ url: 'https://evil.example/sky.jpg', credentials: 'omit' }]);
    expect(addresses().every((u) => u === 'blob:https://client.example/held-sky')).toBe(true);
    handle.dispose();
    expect(letGo).toHaveBeenCalledWith('blob:https://client.example/held-sky');
    engine.dispose();
  });

  it('a high-dynamic-range sky, fetched under the world\'s rules, is read as the kind its name says, and lights nothing itself', async () => {
    for (const [file, kind] of [
      ['sky.hdr', '.hdr'],
      ['sky.exr', '.exr'],
    ] as const) {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      setWorldAccess(
        scene,
        createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor(
          'https://worlds.example/w.veml',
          (async () => new Response('sky', { status: 200 })) as typeof fetch,
        ),
      );
      Object.assign(URL, { createObjectURL: () => 'blob:https://client.example/held-sky', revokeObjectURL: () => undefined });
      const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
      const handle = await createPanoramaDome(`https://worlds.example/${file}`, scene);
      const dome = () => scene.textures.find((t) => (t as { url?: string | null }).url === 'blob:https://client.example/held-sky') as
        | { _forcedExtension?: string }
        | undefined;
      await vi.waitFor(() => expect(dome()).toBeDefined());
      // The held bytes' address has no name to read the kind from: the engine is told it.
      expect(dome()!._forcedExtension, file).toBe(kind);
      expect(handle.iblApplied, file).toBe(false);
      handle.dispose();
      engine.dispose();
    }
  });

  it('a picture on the page\'s own origin, asked for by a world from elsewhere, is not fetched: one line, a dome with no picture', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const asked: string[] = [];
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
    setWorldAccess(
      scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
      ) => {
        asked.push(String(input));
        return new Response('sky', { status: 200 });
      }) as typeof fetch),
    );
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
    const handle = await createPanoramaDome('https://client.example/account/photo.jpg', scene);
    await vi.waitFor(() => expect(warn.mock.calls.filter((c) => String(c[0]).includes('/account/photo.jpg'))).toHaveLength(1));
    expect(String(warn.mock.calls.find((c) => String(c[0]).includes('/account/photo.jpg'))![0])).toContain(OWN_ORIGIN_REFUSED);
    expect(asked).toEqual([]);
    expect(scene.getMeshByName('panoramaDome_mesh')).toBeTruthy();
    handle.dispose();
    warn.mockRestore();
    engine.dispose();
  });
});

describe('the environment image', () => {
  it('is read through the world\'s fetch and decoded from its bytes, never loaded by an image element', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
    setWorldAccess(
      scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        calls.push({ url: String(input), credentials: init?.credentials });
        return new Response('sky-bytes', { status: 200 });
      }) as typeof fetch),
    );
    const decoded: string[] = [];
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
      decoded.push(await blob.text());
      // Headless: there is no decoder, which reads as an image that could not be read.
      throw new Error('no decoder here');
    });
    const imageElement = vi.fn();
    vi.stubGlobal('Image', imageElement);
    const { createEquirectCubeTexture } = await import('../../src/scene/environment/equirectCubeChunk');

    expect(await createEquirectCubeTexture('https://evil.example/env.jpg', scene)).toBeNull();

    expect(calls).toEqual([{ url: 'https://evil.example/env.jpg', credentials: 'omit' }]);
    expect(decoded).toEqual(['sky-bytes']);
    expect(imageElement).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    engine.dispose();
  });
});

// A device that cannot smooth float textures (some integrated graphics under
// WebGPU) still sees the sky in what reflects it: the picture is an ordinary
// 8-bit image, so its reflection cube is built as 8-bit too, which every device
// smooths and mipmaps, in place of the float cube it cannot use.
describe('reflections where float textures cannot be smoothed', () => {
  async function domeOn(floats: boolean, file: string) {
    const engine = new NullEngine();
    (engine.getCaps() as { textureFloatLinearFiltering: boolean }).textureFloatLinearFiltering = floats;
    const scene = new Scene(engine);
    setWorldAccess(
      scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor(
        'https://worlds.example/w.veml',
        (async () => new Response('sky', { status: 200 })) as typeof fetch,
      ),
    );
    Object.assign(URL, { createObjectURL: () => 'blob:https://client.example/held-sky', revokeObjectURL: () => undefined });
    const built: Array<{ url: string; size: number | undefined }> = [];
    // A stand-in for the cube the builder makes: what the dome does with it is what is tested.
    const cube = { metadata: null as unknown, disposed: false, dispose() { this.disposed = true; } };
    const byteCube = async () => ({
      createEquirectCubeTexture: async (url: string, _s: unknown, size?: number) => {
        built.push({ url, size });
        return { cube: cube as never, skyAverage: [0.5, 0.6, 0.8] as const, groundAverage: [0.3, 0.3, 0.3] as const };
      },
    });
    const warned: string[] = [];
    const warn = vi.spyOn(log, 'warn').mockImplementation((m: unknown) => void warned.push(String(m)));
    const { createPanoramaDome } = await import('../../src/scene/environment/photoDomeChunk');
    const { WORLD_SKY } = await import('../../src/net/worldRequests');
    const handle = await createPanoramaDome(`https://worlds.example/${file}`, scene, undefined, { byteCube });
    await new Promise((r) => setTimeout(r, 20));
    warn.mockRestore();
    return { engine, scene, cube, built, warned, handle, WORLD_SKY };
  }

  it('builds an 8-bit cube from the picture already fetched, and lights the world with it', async () => {
    const d = await domeOn(false, 'sky.jpg');
    expect(d.handle.iblApplied).toBe(true);
    await vi.waitFor(() => expect(d.scene.environmentTexture).toBe(d.cube));
    expect(d.built).toEqual([{ url: 'blob:https://client.example/held-sky', size: 128 }]);
    expect((d.cube.metadata as Record<string, unknown>)[d.WORLD_SKY]).toBe(true);
    expect(d.warned.some((m) => /IBL skipped/.test(m))).toBe(false);
    d.handle.dispose();
    expect(d.scene.environmentTexture).toBeNull();
    d.engine.dispose();
  });

  // A device that can smooth floats keeps Babylon's float cube; that path is unchanged, and this headless engine
  // cannot upload one, so it is not run here.
  it('a high-dynamic-range sky builds no cube here, and is lit by the neutral environment as before', async () => {
    const hdr = await domeOn(false, 'sky.hdr');
    expect(hdr.built).toEqual([]);
    expect(hdr.handle.iblApplied).toBe(false);
    hdr.handle.dispose();
    hdr.engine.dispose();
  });
});
