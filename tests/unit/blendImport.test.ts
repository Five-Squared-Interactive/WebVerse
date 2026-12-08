// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A .blend in import mode: the pure parts. A .blend is a model of its own
 * kind, converted by Blender itself in WebAssembly, which needs a
 * cross-origin isolated page: the file is kept across the reload that
 * isolates the page, the address that asks for isolation is built from the
 * page's own, and what Blender writes under /out becomes the converter's
 * input.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyImport } from '../../src/import/importFiles';
import { handBackUrl, isHandBack, isolatedUrl, isIsolationRequest, plainUrl } from '../../src/import/isolation';
import { stashOpenedWorld, stashPendingImport, takeOpenedWorld, takePendingImport, type PendingStore } from '../../src/import/pendingImport';
import { blenderOutputs } from '../../src/import/blendOutputs';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

describe('classifyImport: a .blend is a model of its own kind', () => {
  it('a .blend with its textures beside it is a blend import', () => {
    const r = classifyImport([{ name: 'kitchen.blend', bytes: bytes('B') }, { name: 'tiles.png', bytes: bytes('p') }]);
    expect(r.kind).toBe('blend');
    if (r.kind !== 'blend') return;
    expect(r.model.name).toBe('kitchen.blend');
    expect([...r.sidecars.keys()]).toEqual(['tiles.png']);
  });

  it('a .blend and another model together is still one model at a time', () => {
    expect(classifyImport([{ name: 'a.blend', bytes: bytes('B') }, { name: 'b.skp', bytes: bytes('S') }]).kind).toBe('refused');
  });
});

describe('isolatedUrl: the address that asks the import server to isolate the page', () => {
  it('adds isolate=1 to the page’s own address and drops any world fragment', () => {
    expect(isolatedUrl('https://webverse.example/app/?log=debug#world-url=x')).toBe('https://webverse.example/app/?log=debug&isolate=1');
    expect(isolatedUrl('https://webverse.example/app/index.html')).toBe('https://webverse.example/app/index.html?isolate=1');
  });

  it('is idempotent', () => {
    const once = isolatedUrl('https://webverse.example/app/');
    expect(isolatedUrl(once)).toBe(once);
  });

  it('plainUrl is the way back: the isolation request gone, everything else kept', () => {
    expect(plainUrl('https://webverse.example/app/?log=debug&isolate=1#x')).toBe('https://webverse.example/app/?log=debug');
    expect(plainUrl('https://webverse.example/app/index.html?isolate=1')).toBe('https://webverse.example/app/index.html');
    expect(isIsolationRequest(plainUrl(isolatedUrl('https://webverse.example/app/')))).toBe(false);
  });

  it('handBackUrl is the address the isolated page leaves by: it says a converted world waits, and asks for no isolation', () => {
    // The note rides on the address because nothing the tab stores survives
    // the step out of isolation: the browser gives the ordinary page a fresh
    // session storage.
    const back = handBackUrl('https://webverse.example/app/?log=debug&isolate=1#x');
    expect(back).toBe('https://webverse.example/app/?log=debug&isolate=done');
    expect(isHandBack(back)).toBe(true);
    expect(isIsolationRequest(back)).toBe(false);
    expect(isHandBack('https://webverse.example/app/?isolate=1')).toBe(false);
    expect(isHandBack('https://webverse.example/app/')).toBe(false);
    // Taken off the address once read, so a reload does not look again.
    expect(plainUrl(back)).toBe('https://webverse.example/app/?log=debug');
  });

  it('the worker recognises the same addresses and no others', () => {
    expect(isIsolationRequest('https://webverse.example/app/?isolate=1')).toBe(true);
    expect(isIsolationRequest('https://webverse.example/app/?a=1&isolate=1#x')).toBe(true);
    expect(isIsolationRequest('https://webverse.example/app/?isolate=0')).toBe(false);
    expect(isIsolationRequest('https://webverse.example/app/')).toBe(false);
  });
});

describe('pendingImport: the file survives the reload that isolates the page', () => {
  function store(): PendingStore & { kept: Map<string, Uint8Array> } {
    const kept = new Map<string, Uint8Array>();
    return {
      kept,
      put: async (url, b) => void kept.set(url, b),
      get: async (url) => kept.get(url) ?? null,
      delete: async (url) => void kept.delete(url),
    };
  }
  const SCOPE = 'https://webverse.example/app/';

  it('stashes the model and its sidecars under the import prefix, and takes them back once', async () => {
    const s = store();
    await stashPendingImport(s, SCOPE, { name: 'kitchen.blend', bytes: bytes('BLEND') }, new Map([['tiles.png', bytes('png')]]));
    expect([...s.kept.keys()].every((k) => k.startsWith('https://webverse.example/app/__import/pending/'))).toBe(true);
    const taken = await takePendingImport(s, SCOPE);
    expect(taken).not.toBeNull();
    expect(taken!.model.name).toBe('kitchen.blend');
    expect(text(taken!.model.bytes)).toBe('BLEND');
    expect(text(taken!.sidecars.get('tiles.png')!)).toBe('png');
    // Taken means gone: a second boot finds nothing to import.
    expect(await takePendingImport(s, SCOPE)).toBeNull();
    expect(s.kept.size).toBe(0);
  });

  it('nothing pending is null, not an error', async () => {
    expect(await takePendingImport(store(), SCOPE)).toBeNull();
  });

  it('a converted world is handed to the ordinary page by a note, taken once, with the staged files left in place', async () => {
    const s = store();
    await s.put(`${SCOPE}__import/abc/index.veml`, bytes('<veml/>'), 'application/xml');
    const opened = { documentUrl: `${SCOPE}__import/abc/index.veml`, title: 'Kitchen', modelName: 'kitchen.blend', lines: ['Start: the entry camera.'], files: [{ path: 'index.veml', url: `${SCOPE}__import/abc/index.veml` }] };
    await stashOpenedWorld(s, SCOPE, opened);
    expect(await takeOpenedWorld(s, SCOPE)).toEqual(opened);
    expect(await takeOpenedWorld(s, SCOPE)).toBeNull();
    // The staged document is still there for the ordinary page to load.
    expect(text((await s.get(`${SCOPE}__import/abc/index.veml`))!)).toBe('<veml/>');
  });
});

describe('blenderOutputs: what Blender wrote becomes the converter’s input', () => {
  const report = {
    realizedObjects: ['Pillars'],
    portals: [{ name: 'Door', href: 'https://x/', path: '/out/portal-0.glb', label: 'X' }],
    speakers: [{ name: 'Radio', path: '/out/speaker-0.mp3' }],
    worldBackground: { kind: 'panorama', path: '/out/scene.glb.sky.png' },
  };

  it('finds the glb, the report, the portals, the speakers and the sky by the paths the report names', () => {
    const out = blenderOutputs({
      '/out/scene.glb': bytes('GLB'),
      '/out/report.json': bytes(JSON.stringify(report)),
      '/out/portal-0.glb': bytes('P0'),
      '/out/speaker-0.mp3': bytes('S0'),
      '/out/scene.glb.sky.png': bytes('SKY'),
    });
    expect(text(out.glb)).toBe('GLB');
    expect(out.report.realizedObjects).toEqual(['Pillars']);
    expect(out.portals.map(text)).toEqual(['P0']);
    expect(out.speakers.map(text)).toEqual(['S0']);
    expect(text(out.sky!)).toBe('SKY');
  });

  it('a scene with no portals, speakers or sky yields empty lists and no sky', () => {
    const out = blenderOutputs({ '/out/scene.glb': bytes('GLB'), '/out/report.json': bytes(JSON.stringify({ realizedObjects: [] })) });
    expect(out.portals).toEqual([]);
    expect(out.speakers).toEqual([]);
    expect(out.sky).toBeUndefined();
  });

  it('finds each picture of baked light, and keeps the place of one Blender did not write', () => {
    const lit = { realizedObjects: [], lightmaps: [{ name: 'Walls', path: '/out/scene.glb.lightmap-0.jpg' }, { name: 'Floor', path: '/out/scene.glb.lightmap-1.jpg' }, { name: 'Roof', path: '/out/scene.glb.lightmap-2.jpg' }] };
    const out = blenderOutputs({
      '/out/scene.glb': bytes('GLB'),
      '/out/report.json': bytes(JSON.stringify(lit)),
      '/out/scene.glb.lightmap-0.jpg': bytes('L0'),
      '/out/scene.glb.lightmap-2.jpg': bytes('L2'),
    });
    expect(out.lightmaps!.map(text)).toEqual(['L0', '', 'L2']);
    expect(blenderOutputs({ '/out/scene.glb': bytes('GLB'), '/out/report.json': bytes('{}') }).lightmaps).toEqual([]);
  });

  it('no glb means Blender failed, and says so', () => {
    expect(() => blenderOutputs({ '/out/report.json': bytes('{}') })).toThrow(/wrote no model/);
  });
});

describe("the file's own Python", () => {
  const page = readFileSync(new URL('../../src/import/blendImport.ts', import.meta.url), 'utf8');

  it('the page does not name the file to the runner, which would open it before the script does', () => {
    const run = page.slice(page.indexOf('result = await runner.run({'), page.indexOf('onLine:'));
    expect(run).toContain('code,');
    expect(run).not.toContain('blendFile');
  });
});
