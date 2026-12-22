// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world camera's still picture (script-interface §9.4):
 *
 *  - its size is what was asked, held to 64–2048, or the size it is shown
 *    at on an entity, or 1280 by 720; its type is PNG unless JPEG is asked;
 *  - a removed camera, a world that has gone, and a drawing side that never
 *    arrived answer null;
 *  - the picture is drawn through the engine camera aimed as the world
 *    camera is now, shown anywhere or not, on its own layers, so the
 *    shell's interface is not in it;
 *  - it is drawn once into a target of its own, in a frame the page draws
 *    anyway, and read back after that frame ends; the main view and any
 *    picture the camera shows on a surface go on drawing as before;
 *  - it never waits for good, and every picture not taken says why;
 *  - no call on a camera hands the picture back: it goes to the host only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { CAPTURE_SIZE, createWorldCameras, type WorldCameraState, type WorldCamerasRealizer } from '../../src/scene/cameras/worldCameras';
import { SHELL_INTERFACE_MASK, WORLD_CAMERA_LAYER } from '../../src/scene/cameras/cameraLayers';

const POSE = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };

/** The rules, over a drawing side that records what it was asked for. */
function rules(o: { realizer?: Partial<WorldCamerasRealizer> | null } = {}) {
  const asked: Array<{ id: string; width: number; height: number; type: string }> = [];
  const picture = new Blob(['p'], { type: 'image/png' });
  const warned: string[] = [];
  const cams = createWorldCameras({
    ownsEntity: () => true,
    hasSurface: () => true,
    entityPose: () => POSE,
    presenting: () => false,
    root: true,
    load: async () => {
      if (o.realizer === null) throw new Error('offline');
      return {
        capture: async (id, width, height, type) => {
          asked.push({ id, width, height, type });
          return picture;
        },
        dispose: () => undefined,
        ...o.realizer,
      };
    },
    warn: (m) => warned.push(m),
  });
  return { cams, asked, picture, warned };
}

describe('a camera’s picture: the rules', () => {
  it('is 1280 by 720 and a PNG when nothing is asked and the camera is on no entity', async () => {
    const { cams, asked, picture } = rules();
    const id = cams.create({})!;
    expect(CAPTURE_SIZE).toEqual({ min: 64, max: 2048, width: 1280, height: 720 });
    expect(await cams.capture(id, null)).toEqual({ picture, width: 1280, height: 720 });
    expect(asked).toEqual([{ id, width: 1280, height: 720, type: 'image/png' }]);
  });

  it('is the size the camera is shown at on an entity, unless a size is asked', async () => {
    const { cams, asked } = rules();
    const id = cams.create({})!;
    cams.call(id, 'showOnEntity', ['screen', { width: 640, height: 360 }]);
    await cams.capture(id, {});
    await cams.capture(id, { width: 800 });
    expect(asked.map((a) => [a.width, a.height])).toEqual([[640, 360], [800, 360]]);
  });

  it('holds an asked size to 64–2048, and takes JPEG only when asked by name', async () => {
    const { cams, asked } = rules();
    const id = cams.create({})!;
    await cams.capture(id, { width: 1, height: 100000, type: 'image/jpeg' });
    await cams.capture(id, { width: 300.6, height: Infinity, type: 'image/svg+xml' });
    await cams.capture(id, { width: 'wide', height: null, type: 7 });
    expect(asked).toEqual([
      { id, width: 64, height: 2048, type: 'image/jpeg' },
      { id, width: 301, height: 720, type: 'image/png' },
      { id, width: 1280, height: 720, type: 'image/png' },
    ]);
  });

  it('answers null for a camera that is not there, was removed, or whose world has gone, saying why', async () => {
    const { cams, asked, warned } = rules();
    const id = cams.create({})!;
    expect(await cams.capture('camera-99', {})).toBeNull();
    expect(warned).toEqual([expect.stringMatching(/picture.*not taken.*no such camera/i)]);
    cams.call(id, 'remove', []);
    expect(await cams.capture(id, {})).toBeNull();
    const other = cams.create({})!;
    cams.dispose();
    expect(await cams.capture(other, {})).toBeNull();
    expect(asked).toHaveLength(0);
  });

  it('takes no picture of a camera removed, or a world left, while the drawing side was still arriving', async () => {
    const removed = rules();
    const id = removed.cams.create({})!;
    const taking = removed.cams.capture(id, {});
    removed.cams.call(id, 'remove', []);
    expect(await taking).toBeNull();
    expect(removed.asked).toHaveLength(0);
    const left = rules();
    const leaving = left.cams.capture(left.cams.create({})!, {});
    left.cams.dispose();
    expect(await leaving).toBeNull();
    expect(left.asked).toHaveLength(0);
  });

  it('answers null where the drawing side never arrived, or takes no picture', async () => {
    const offline = rules({ realizer: null });
    expect(await offline.cams.capture(offline.cams.create({})!, {})).toBeNull();
    expect(offline.warned.some((m) => /picture.*not taken/i.test(m))).toBe(true);
    const blank = rules({ realizer: { capture: async () => null } });
    expect(await blank.cams.capture(blank.cams.create({})!, {})).toBeNull();
  });

  it('hands no picture back through any call on a camera', () => {
    const { cams } = rules();
    const id = cams.create({})!;
    expect(cams.call(id, 'capture', [{}])).toBeNull();
    expect(cams.call(id, 'getPicture', [])).toBeNull();
  });
});

let engine: NullEngine | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  engine?.dispose();
  engine = undefined;
});

/** What one draw of a render target was, as the engine was asked for it. */
interface Drawn {
  name: string;
  width: number;
  height: number;
  position: number[];
  fov: number;
  near: number;
  far: number;
  layerMask: number;
}

/**
 * The drawing side on the engine itself. NullEngine draws no pixels, so its readback is handed known bytes: a picture
 * whose bottom row is red and see-through and whose top row is blue, as a render target reads back (bottom row
 * first). Everything between the ask and the readback is the engine's own.
 */
async function drawing(o: { encode?: (pixels: Uint8Array, width: number, height: number, type: string) => Promise<Blob | null>; within?: number } = {}) {
  // The chunk, as the client fetches it: by dynamic import only.
  const { createWorldCamerasRealizer } = await import('../../src/scene/cameras/worldCamerasChunk');
  engine = new NullEngine();
  const eng = engine;
  const scene = new Scene(eng);
  const main = new FreeCamera('main', new Vector3(0, 1.7, 0), scene);
  scene.activeCamera = main;
  const screen = CreatePlane('screen', { size: 1 }, scene);
  screen.material = new StandardMaterial('screenOwn', scene);
  const states: WorldCameraState[] = [];
  const events: string[] = [];
  const drawn: Drawn[] = [];
  const reads: Array<{ width: number; height: number }> = [];
  const readback: { next: 'pixels' | 'refused' | Error } = { next: 'pixels' };
  const encoded: Array<{ pixels: Uint8Array; width: number; height: number; type: string }> = [];
  const warn = vi.fn();
  // The page's clock: a frame every tenth of a second.
  const time = { at: 0 };
  // Each render target is watched as it draws. A texture joins the scene before it is named, so the name is read
  // at the draw.
  type Target = { name: string; activeCamera: Camera | null; getSize(): { width: number; height: number }; render(...args: unknown[]): void };
  scene.onNewTextureAddedObservable.add((texture) => {
    if (!('renderList' in texture)) return;
    const target = texture as unknown as Target;
    const render = target.render.bind(target);
    target.render = (...args) => {
      const cam = target.activeCamera;
      const size = target.getSize();
      if (cam) drawn.push({ name: target.name, width: size.width, height: size.height, position: cam.globalPosition.asArray(), fov: cam.fov, near: cam.minZ, far: cam.maxZ, layerMask: cam.layerMask });
      events.push(`draw:${target.name}`);
      render(...args);
    };
  });
  eng.onEndFrameObservable.add(() => events.push('frame-end'));
  (eng as unknown as { _readTexturePixels: (t: { width: number; height: number }, w: number, h: number) => Promise<ArrayBufferView> | null })._readTexturePixels = (_t, w, h) => {
    events.push('read');
    reads.push({ width: w, height: h });
    if (readback.next === 'refused') return null;
    if (readback.next instanceof Error) return Promise.reject(readback.next);
    const bytes = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const at = (y * w + x) * 4;
        bytes.set(y === 0 ? [255, 0, 0, 0] : y === h - 1 ? [0, 0, 255, 128] : [0, 255, 0, 255], at);
      }
    }
    return Promise.resolve(bytes);
  };
  const realizer = createWorldCamerasRealizer({
    scene,
    camera: main,
    StandardMaterial,
    states: () => states,
    entityPose: (id) => (id === 'ship' ? { position: { x: 100, y: 0, z: 0 }, rotation: POSE.rotation } : null),
    surfaceMeshes: (id) => (id === 'screen' ? [screen] : []),
    presenting: () => false,
    warn,
    now: () => time.at,
    ...(o.within !== undefined ? { captureWithinMs: o.within } : {}),
    encode:
      o.encode ??
      (async (pixels, width, height, type) => {
        encoded.push({ pixels: pixels.slice(), width, height, type });
        return new Blob([pixels.slice(0, 4)], { type });
      }),
  });
  const camera = (over: Partial<WorldCameraState> = {}): WorldCameraState => {
    const s: WorldCameraState = { id: `camera-${states.length + 1}`, position: { x: 1, y: 2, z: 3 }, rotation: POSE.rotation, fovDeg: 30, attach: null, rate: 30, shown: null, version: 0, ...over };
    states.push(s);
    return s;
  };
  /** One frame as the client's render loop draws it. */
  const frame = (): void => {
    time.at += 100;
    eng.beginFrame();
    scene.render();
    eng.endFrame();
  };
  /** Draws frames until `taking` settles, as the render loop would while the visitor waits. */
  const settle = async <T>(taking: Promise<T>, most = 60): Promise<T> => {
    let done = false;
    let out: T | undefined;
    let failed: unknown;
    taking.then(
      (v) => ((done = true), (out = v)),
      (e: unknown) => ((done = true), (failed = e)),
    );
    for (let i = 0; i < most && !done; i += 1) {
      frame();
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!done) throw new Error(`the picture was still being taken after ${most} frames; last: ${events.slice(-4).join(", ")}`);
    if (failed) throw failed;
    return out as T;
  };
  return { scene, main, states, events, drawn, reads, readback, encoded, warn, realizer, camera, frame, settle, time };
}

describe('a camera’s picture: the drawing', () => {
  it('is drawn once, in a frame of the page’s own, into a target the size asked, and read back after that frame', async () => {
    const { realizer, camera, settle, drawn, reads, events, encoded, scene, time } = await drawing();
    const s = camera({ near: 0.5, far: 900 });
    // In its sight, a mesh that is never ready to draw: the picture waits for it, a while, then is drawn as it is.
    const block = CreatePlane('block', { size: 1 }, scene);
    block.material = new StandardMaterial('blockOwn', scene);
    block.position.set(1, 2, 6);
    block.computeWorldMatrix(true);
    block.isReady = () => false;
    const asked = time.at;
    const picture = await settle(realizer.capture!(s.id, 64, 32, 'image/jpeg'));
    expect(time.at - asked).toBeGreaterThan(1000);
    expect(picture).toBeInstanceOf(Blob);
    expect(picture!.type).toBe('image/jpeg');
    const shots = drawn.filter((d) => d.name.endsWith(':capture'));
    expect(shots).toHaveLength(1);
    expect([shots[0]!.width, shots[0]!.height]).toEqual([64, 32]);
    expect(shots[0]!.position).toEqual([1, 2, 3]);
    expect(shots[0]!.fov).toBeCloseTo(Math.PI / 6, 12);
    expect([shots[0]!.near, shots[0]!.far]).toEqual([0.5, 900]);
    expect(reads).toEqual([{ width: 64, height: 32 }]);
    // The readback waits for the frame that drew the picture to end: before then a WebGPU frame is not yet sent.
    const at = events.indexOf(`draw:${shots[0]!.name}`);
    expect(events.indexOf('frame-end', at)).toBeGreaterThan(at);
    expect(events.indexOf('read', at)).toBeGreaterThan(events.indexOf('frame-end', at));
    expect(encoded).toHaveLength(1);
    expect([encoded[0]!.width, encoded[0]!.height, encoded[0]!.type]).toEqual([64, 32, 'image/jpeg']);
  });

  it('hands on the picture top row first, and opaque', async () => {
    const { realizer, camera, settle, encoded } = await drawing();
    await settle(realizer.capture!(camera().id, 64, 64, 'image/png'));
    const px = encoded[0]!.pixels;
    const row = (y: number) => Array.from(px.slice(y * 64 * 4, y * 64 * 4 + 4));
    expect(row(0)).toEqual([0, 0, 255, 255]);
    expect(row(63)).toEqual([255, 0, 0, 255]);
    expect(row(30)).toEqual([0, 255, 0, 255]);
  });

  it('is taken at the size asked while the camera is shown on a surface, and the surface goes on showing it', async () => {
    const { realizer, camera, settle, drawn, scene, frame } = await drawing();
    const s = camera({ shown: { kind: 'surface', entityId: 'screen', width: 128, height: 128 }, rate: 0 });
    frame();
    const surface = scene.customRenderTargets.find((t) => t.name.endsWith(':picture'));
    expect(surface).toBeDefined();
    await settle(realizer.capture!(s.id, 96, 64, 'image/png'));
    const shot = drawn.find((d) => d.name.endsWith(':capture'))!;
    expect([shot.width, shot.height]).toEqual([96, 64]);
    expect(scene.customRenderTargets).toEqual([surface]);
    expect(surface!.getSize()).toEqual({ width: 128, height: 128 });
    s.version += 1;
    const before = drawn.filter((d) => d.name === surface!.name).length;
    frame();
    expect(drawn.filter((d) => d.name === surface!.name).length).toBe(before + 1);
  });

  it('follows the camera: moved, it is drawn from its new place', async () => {
    const { realizer, camera, settle, drawn, frame } = await drawing();
    const s = camera();
    frame();
    s.position = { x: -4, y: 5, z: 6 };
    s.fovDeg = 2;
    await settle(realizer.capture!(s.id, 64, 64, 'image/png'));
    const shot = drawn.find((d) => d.name.endsWith(':capture'))!;
    expect(shot.position).toEqual([-4, 5, 6]);
    expect(shot.fov).toBeCloseTo((2 * Math.PI) / 180, 12);
  });

  it('looks only at the world’s layer, so the shell’s interface is not in the picture', async () => {
    const { realizer, camera, settle, drawn } = await drawing();
    await settle(realizer.capture!(camera().id, 64, 64, 'image/png'));
    const shot = drawn.find((d) => d.name.endsWith(':capture'))!;
    expect(shot.layerMask & WORLD_CAMERA_LAYER).not.toBe(0);
    expect(shot.layerMask & SHELL_INTERFACE_MASK).toBe(0);
  });

  it('carries an attached camera with its entity, and takes no picture, saying why, when that entity is gone', async () => {
    const { realizer, camera, settle, drawn, warn } = await drawing();
    const riding = camera({ attach: { entityId: 'ship' }, position: { x: 0, y: 0, z: 2 } });
    await settle(realizer.capture!(riding.id, 64, 64, 'image/png'));
    expect(drawn.find((d) => d.name.endsWith(':capture'))!.position).toEqual([100, 0, 2]);
    const lost = camera({ attach: { entityId: 'gone' } });
    expect(await settle(realizer.capture!(lost.id, 64, 64, 'image/png'))).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/picture.*not taken.*entity/i));
  });

  it('leaves the visitor’s view alone while it is taken: the main view draws every frame, and nothing is left behind', async () => {
    const { realizer, camera, scene, main, settle, events } = await drawing();
    const eng = scene.getEngine();
    const widthBefore = eng.getRenderWidth;
    const seen: Array<{ active: unknown; skipped: boolean; sameWidth: boolean }> = [];
    scene.onAfterRenderObservable.add(() => seen.push({ active: scene.activeCamera, skipped: eng.skipFrameRender, sameWidth: eng.getRenderWidth === widthBefore }));
    let mainDraws = 0;
    scene.onAfterCameraRenderObservable.add((c) => {
      if (c === main) mainDraws += 1;
    });
    await settle(realizer.capture!(camera().id, 64, 64, 'image/png'));
    expect(seen.length).toBeGreaterThan(0);
    expect(mainDraws).toBe(seen.length);
    for (const f of seen) expect(f).toEqual({ active: main, skipped: false, sameWidth: true });
    expect(scene.activeCameras ?? []).toHaveLength(0);
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(scene.textures.some((t) => t.name.endsWith(':capture'))).toBe(false);
    expect(events.filter((e) => e === 'read')).toHaveLength(1);
  });

  it('never waits for good: with no frame drawn it answers null, saying why, and the next picture is taken', async () => {
    const { realizer, camera, settle, scene, warn, time } = await drawing({ within: 5000 });
    const s = camera();
    const waiting = realizer.capture!(s.id, 64, 64, 'image/png');
    let answer: Blob | null | undefined;
    void waiting.then((v) => (answer = v));
    await new Promise((r) => setTimeout(r, 0));
    expect(answer).toBeUndefined();
    time.at += 5001;
    // A frame now is the first the page has drawn since the ask; the time has run out.
    await settle(waiting);
    expect(answer).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/picture.*not taken/i));
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(await settle(realizer.capture!(s.id, 64, 64, 'image/png'))).toBeInstanceOf(Blob);
  });

  it('answers null, saying why, when the engine cannot read the picture back', async () => {
    const refused = await drawing();
    const s = refused.camera();
    refused.readback.next = 'refused';
    expect(await refused.settle(refused.realizer.capture!(s.id, 64, 64, 'image/png'))).toBeNull();
    expect(refused.warn).toHaveBeenCalledWith(expect.stringMatching(/picture.*not taken.*read/i));
    refused.readback.next = new Error('device lost');
    expect(await refused.settle(refused.realizer.capture!(s.id, 64, 64, 'image/png'))).toBeNull();
    expect(refused.warn).toHaveBeenCalledWith(expect.stringContaining('device lost'));
    expect(refused.scene.customRenderTargets).toHaveLength(0);
  });

  it('answers null, saying why, when the picture cannot be written as an image', async () => {
    const unwritten = await drawing({ encode: async () => null });
    expect(await unwritten.settle(unwritten.realizer.capture!(unwritten.camera().id, 64, 64, 'image/png'))).toBeNull();
    expect(unwritten.warn).toHaveBeenCalledWith(expect.stringMatching(/picture.*not taken.*image/i));
  });

  it('answers null for a camera it does not know, and once the world has gone', async () => {
    const { realizer, camera, settle, drawn, warn } = await drawing();
    expect(await settle(realizer.capture!('camera-99', 64, 64, 'image/png'))).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/picture.*not taken/i));
    const s = camera();
    realizer.dispose();
    expect(await settle(realizer.capture!(s.id, 64, 64, 'image/png'))).toBeNull();
    expect(drawn.filter((d) => d.name.endsWith(':capture'))).toHaveLength(0);
  });

  it('leaves the visitor’s view the active camera, and a captured camera drawn nowhere', async () => {
    const { realizer, camera, scene, main, settle } = await drawing();
    await settle(realizer.capture!(camera().id, 64, 64, 'image/png'));
    scene.render();
    expect(scene.activeCamera).toBe(main);
    expect(scene.activeCameras ?? []).toHaveLength(0);
    expect(scene.customRenderTargets).toHaveLength(0);
  });
});
