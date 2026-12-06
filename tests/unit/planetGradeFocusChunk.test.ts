// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The colour grade and focus pass (gradeFocusChunk.ts): off the camera, so
 * the view is exactly as it was, unless there is a grade or a focus to draw;
 * last on the camera when there is; the world's table fetched once and
 * applied, and a table that cannot be had warned about and left out.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';

/** What the test reads of a texture the pass binds. */
type Bound = { width: number; height: number } | null;

const TABLE = ['TITLE "warm"', 'LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 0.8', '1 0 0.8', '0 1 0.8', '1 1 0.8'].join('\n');

const setUp = async (answers: Record<string, () => Promise<Response>> = {}) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  scene.activeCamera = camera;
  const fetched: string[] = [];
  const warnings: [string, string][] = [];
  const fetchImpl = (url: string) => {
    fetched.push(url);
    const answer = answers[url];
    return answer ? answer() : Promise.resolve(new Response('', { status: 404 }));
  };
  const { createGradeFocus } = await import('../../src/scene/planet/gradeFocusChunk');
  const look = createGradeFocus(scene, camera, { fetchImpl, warn: (n, d) => void warnings.push([n, d]) });
  const names = () => camera._postProcesses.filter((p) => p).map((p) => p!.name);
  const pass = () => camera._postProcesses.find((p) => p?.name === 'planetGradeFocus')!;
  /** What the pass sets on its shader, as it is drawn. */
  const applied = () => {
    const floats: Record<string, number> = {};
    const textures: Record<string, Bound> = {};
    const effect = {
      setFloat: (n: string, v: number) => void (floats[n] = v),
      setFloat2: () => {},
      setFloat3: () => {},
      setTexture: (n: string, t: Bound) => void (textures[n] = t),
      _bindTexture: (n: string, t: Bound) => void (textures[n] = t),
    } as never;
    pass().onApplyObservable.notifyObservers(effect);
    return { floats, textures };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { engine, scene, camera, look, names, pass, applied, fetched, warnings, settle };
};

describe('the colour grade and focus pass', () => {
  it('is off the camera with neither a grade nor a focus, and on it, last, with either', async () => {
    const { engine, scene, camera, look, names } = await setUp();
    look.update({ grade: null, focus: null });
    expect(names()).toEqual([]);
    look.update({ grade: null, focus: { strength: 0, distanceM: 90 } });
    expect(names()).toEqual([]);
    look.update({ grade: null, focus: { strength: 0.5, distanceM: 900 } });
    expect(names()).toEqual(['planetGradeFocus']);
    // A pass made later (the eye's, made anew as it changes) goes before it by the time the frame is drawn.
    const later = new PostProcess('later', 'planetGradeFocus', { camera, engine });
    expect(names()).toEqual(['planetGradeFocus', 'later']);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
    expect(names()).toEqual(['later', 'planetGradeFocus']);
    look.update({ grade: null, focus: null });
    expect(names()).toEqual(['later']);
    later.dispose(camera);
    look.dispose();
    engine.dispose();
  });

  it('fetches the world’s table once, and once it is read, grades the view with it', async () => {
    const url = 'https://worlds.example/warm.cube';
    const { engine, look, names, applied, fetched, warnings, settle } = await setUp({ [url]: async () => new Response(TABLE, { status: 200 }) });
    look.update({ grade: url, focus: null });
    // Not yet read: the view is drawn as it was.
    expect(names()).toEqual([]);
    await settle();
    look.update({ grade: url, focus: null });
    look.update({ grade: url, focus: null });
    expect(fetched).toEqual([url]);
    expect(warnings).toEqual([]);
    expect(names()).toEqual(['planetGradeFocus']);
    const { floats, textures } = applied();
    expect(floats.graded).toBe(1);
    expect(floats.lutSize).toBe(2);
    expect(floats.focusStrength).toBe(0);
    const strip = textures.lutSampler!;
    expect([strip.width, strip.height]).toEqual([4, 2]);
    // The world takes its grade away: the view as it was.
    look.update({ grade: null, focus: null });
    expect(names()).toEqual([]);
    look.dispose();
    engine.dispose();
  });

  it('leaves out a table that cannot be had, with a warning and no error, and does not ask again', async () => {
    const missing = 'https://worlds.example/missing.cube';
    const page = 'https://worlds.example/page.cube';
    const offline = 'https://worlds.example/offline.cube';
    const { engine, look, names, applied, fetched, warnings, settle } = await setUp({
      [page]: async () => new Response('<!doctype html><title>Moved</title>', { status: 200 }),
      [offline]: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    for (const url of [missing, page, offline]) {
      expect(() => look.update({ grade: url, focus: null })).not.toThrow();
      await settle();
      look.update({ grade: url, focus: null });
      expect(names()).toEqual([]);
    }
    expect(fetched).toEqual([missing, page, offline]);
    expect(warnings.map(([n]) => n)).toEqual(['veml:planet:grade-unavailable', 'veml:planet:grade-unavailable', 'veml:planet:grade-unavailable']);
    expect(warnings[0]![1]).toContain(missing);
    // With the focus on, the pass draws it, ungraded.
    look.update({ grade: missing, focus: { strength: 1, distanceM: 600 } });
    expect(names()).toEqual(['planetGradeFocus']);
    expect(applied().floats.graded).toBe(0);
    expect(applied().floats.focusM).toBe(600);
    expect(fetched.length).toBe(3);
    look.dispose();
    engine.dispose();
  });

  it('stops reading a table past the size the largest one it reads could be, and leaves it out', async () => {
    const url = 'https://worlds.example/huge.cube';
    // A megabyte at a time, twenty of them: twice what a 64³ table takes as text.
    const megabyte = new TextEncoder().encode('0.5 0.5 0.5\n'.repeat(87_382));
    let pulled = 0;
    const body = () =>
      new ReadableStream<Uint8Array>({
        pull(c) {
          if (pulled++ < 20) c.enqueue(megabyte);
          else c.close();
        },
      });
    const { engine, look, names, warnings, settle } = await setUp({ [url]: async () => new Response(body(), { status: 200 }) });
    look.update({ grade: url, focus: null });
    for (let i = 0; i < 100 && warnings.length === 0; i++) await settle();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]![1]).toMatch(/larger than/);
    expect(pulled).toBeLessThanOrEqual(12);
    look.update({ grade: url, focus: null });
    expect(names()).toEqual([]);
    look.dispose();
    engine.dispose();
  });

  it('does not read a table whose stated length is past that size', async () => {
    const url = 'https://worlds.example/huge.cube';
    let read = false;
    // Pulled only when read: nothing is fetched ahead.
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          read = true;
          c.close();
        },
      },
      { highWaterMark: 0 },
    );
    const { engine, look, warnings, settle } = await setUp({
      [url]: async () => new Response(body, { status: 200, headers: { 'content-length': String(64 * 1024 * 1024) } }),
    });
    look.update({ grade: url, focus: null });
    for (let i = 0; i < 20 && warnings.length === 0; i++) await settle();
    expect(warnings[0]?.[1]).toMatch(/larger than/);
    expect(read).toBe(false);
    look.dispose();
    engine.dispose();
  });

  it('keeps at most four tables, giving back the one least recently drawn with', async () => {
    const urls = [1, 2, 3, 4, 5].map((n) => `https://worlds.example/t${n}.cube`);
    const { engine, look, fetched, settle } = await setUp(Object.fromEntries(urls.map((u) => [u, async () => new Response(TABLE, { status: 200 })])));
    const want = async (url: string) => {
      look.update({ grade: url, focus: null });
      await settle();
      look.update({ grade: url, focus: null });
    };
    // Each table's texture, as the pass makes it, and whether it was given back.
    const made: { disposed: boolean }[] = [];
    const make = engine.createRawTexture.bind(engine);
    engine.createRawTexture = ((...args: Parameters<typeof make>) => {
      const texture = make(...args);
      const record = { disposed: false };
      made.push(record);
      const give = texture.dispose.bind(texture);
      texture.dispose = () => {
        record.disposed = true;
        give();
      };
      return texture;
    }) as typeof engine.createRawTexture;
    const textures = () => made.filter((m) => !m.disposed).length;
    for (const u of urls.slice(0, 4)) await want(u);
    expect(textures()).toBe(4);
    // The first drawn with again, then a fifth: the second is the one given back.
    await want(urls[0]!);
    await want(urls[4]!);
    expect(textures()).toBe(4);
    expect(fetched).toEqual(urls);
    await want(urls[0]!);
    expect(fetched).toEqual(urls);
    await want(urls[1]!);
    expect(fetched).toEqual([...urls, urls[1]]);
    look.dispose();
    engine.dispose();
  });

  it('is given back whole', async () => {
    const { engine, scene, look, names, settle } = await setUp();
    const observers = scene.onBeforeCameraRenderObservable.observers.length;
    look.update({ grade: null, focus: { strength: 1, distanceM: 600 } });
    look.dispose();
    expect(names()).toEqual([]);
    await settle();
    expect(scene.onBeforeCameraRenderObservable.observers.length).toBe(observers - 1);
    engine.dispose();
  });
});
