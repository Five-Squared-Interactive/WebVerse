// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Import mode's pure parts: which dropped files are a model and which ride
 * beside it; a converted world folder served to the shell from memory; the
 * zip a browser without a directory picker downloads instead; and the
 * summary the import stage shows of what was understood.
 */
import { describe, expect, it } from 'vitest';
import { classifyImport, IMPORT_MODEL_EXTS } from '../../src/import/importFiles';
import { contentTypeOf, stageWorldFiles, type FileStore } from '../../src/import/worldInMemory';
import { zipStore } from '../../src/import/zipStore';
import { summarizeImport } from '../../src/import/importSummary';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const file = (name: string, content = name): { name: string; bytes: Uint8Array } => ({ name, bytes: bytes(content) });

describe('classifyImport: which files enter import mode', () => {
  it('names the model formats the converter reads', () => {
    expect(IMPORT_MODEL_EXTS).toEqual(expect.arrayContaining(['.skp', '.dae', '.obj', '.fbx', '.glb']));
  });

  it('one SketchUp file is the model, with nothing beside it', () => {
    const r = classifyImport([file('Truck.skp')]);
    expect(r).toEqual({ kind: 'model', model: file('Truck.skp'), sidecars: new Map() });
  });

  it('a Collada model with its textures: the textures ride beside it by name', () => {
    const r = classifyImport([file('brick.png'), file('house.dae'), file('wood.jpg')]);
    expect(r.kind).toBe('model');
    if (r.kind !== 'model') return;
    expect(r.model.name).toBe('house.dae');
    expect([...r.sidecars.keys()].sort()).toEqual(['brick.png', 'wood.jpg']);
    expect(text(r.sidecars.get('brick.png')!)).toBe('brick.png');
  });

  it('the extension is read without regard to case', () => {
    expect(classifyImport([file('A.GLB')]).kind).toBe('model');
  });

  it('a .blend is a model of its own kind: Blender converts it', () => {
    const r = classifyImport([file('kitchen.blend')]);
    expect(r.kind).toBe('blend');
    if (r.kind !== 'blend') return;
    expect(r.model.name).toBe('kitchen.blend');
  });

  it('no model among the files: the reason lists what is accepted', () => {
    const r = classifyImport([file('notes.txt'), file('photo.jpg')]);
    expect(r.kind).toBe('refused');
    if (r.kind !== 'refused') return;
    expect(r.reason).toMatch(/\.skp/);
    expect(r.reason).toMatch(/\.obj/);
  });

  it('two models at once is refused: one world per import', () => {
    const r = classifyImport([file('a.skp'), file('b.obj')]);
    expect(r.kind).toBe('refused');
    if (r.kind !== 'refused') return;
    expect(r.reason).toMatch(/one/i);
  });

  it('nothing at all is refused', () => {
    expect(classifyImport([]).kind).toBe('refused');
  });
});

describe('stageWorldFiles: a converted folder, served from memory on the page’s own origin', () => {
  const index = '<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0"><environment><asset tag="model" src="assets/model.ab12.glb"/></environment></veml>';
  const files = [
    { path: 'index.veml', bytes: bytes(index) },
    { path: 'assets/model.ab12.glb', bytes: bytes('glb-1') },
    { path: 'assets/sky.ab12.png', bytes: bytes('png') },
    { path: 'ingest-report.json', bytes: bytes('{}') },
  ];
  const SCOPE = 'https://webverse.example/app/';

  /** A map standing in for the Cache API the worker answers from. */
  function store() {
    const kept = new Map<string, { bytes: Uint8Array; type: string }>();
    const s: FileStore & { kept: typeof kept } = {
      kept,
      put: async (url, b, type) => void kept.set(url, { bytes: b, type }),
      delete: async (url) => void kept.delete(url),
    };
    return s;
  }

  it('every file gets an http address under the worker’s scope, the document untouched, so relative references resolve as on a host', async () => {
    const s = store();
    const world = await stageWorldFiles(files, s, SCOPE, 'abc123');
    expect(world.documentUrl).toBe('https://webverse.example/app/__import/abc123/index.veml');
    expect(world.urls).toEqual([
      'https://webverse.example/app/__import/abc123/index.veml',
      'https://webverse.example/app/__import/abc123/assets/model.ab12.glb',
      'https://webverse.example/app/__import/abc123/assets/sky.ab12.png',
      'https://webverse.example/app/__import/abc123/ingest-report.json',
    ]);
    expect(text(s.kept.get(world.documentUrl)!.bytes)).toBe(index);
    expect(text(s.kept.get(world.urls[1]!)!.bytes)).toBe('glb-1');
    // The asset's relative reference lands on the staged asset.
    expect(new URL('assets/model.ab12.glb', world.documentUrl).href).toBe(world.urls[1]);
  });

  it('each file is stored with the content type the shell routes by', async () => {
    const s = store();
    const world = await stageWorldFiles(files, s, SCOPE, 'abc123');
    expect(s.kept.get(world.documentUrl)!.type).toBe('application/xml');
    expect(s.kept.get(world.urls[1]!)!.type).toBe('model/gltf-binary');
    expect(s.kept.get(world.urls[2]!)!.type).toBe('image/png');
    expect(contentTypeOf('x.unknown')).toBe('application/octet-stream');
  });

  it('two imports never share an address', async () => {
    const s = store();
    const a = await stageWorldFiles(files, s, SCOPE);
    const b = await stageWorldFiles(files, s, SCOPE);
    expect(a.documentUrl).not.toBe(b.documentUrl);
    expect(s.kept.size).toBe(files.length * 2);
  });

  it('release removes every file it staged', async () => {
    const s = store();
    const world = await stageWorldFiles(files, s, SCOPE, 'abc123');
    await world.release();
    expect(s.kept.size).toBe(0);
  });

  it('a folder without index.veml is not a world', async () => {
    await expect(stageWorldFiles([{ path: 'assets/x.glb', bytes: bytes('x') }], store(), SCOPE)).rejects.toThrow(/index\.veml/);
  });
});

describe('zipStore: the folder as one download', () => {
  const le32 = (b: Uint8Array, at: number): number => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
  const le16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);

  it('stores each file uncompressed under its path, with its CRC, and a central directory counting them', () => {
    const zip = zipStore([
      { path: 'index.veml', bytes: bytes('abc') },
      { path: 'assets/model.ab12.glb', bytes: new Uint8Array([0, 1, 2, 3]) },
    ]);
    // First local header: signature, method 0 (store), CRC of "abc", sizes, name.
    expect(le32(zip, 0)).toBe(0x04034b50);
    expect(le16(zip, 8)).toBe(0);
    expect(le32(zip, 14)).toBe(0x352441c2);
    expect(le32(zip, 18)).toBe(3);
    expect(le32(zip, 22)).toBe(3);
    const nameLen = le16(zip, 26);
    expect(text(zip.subarray(30, 30 + nameLen))).toBe('index.veml');
    expect(text(zip.subarray(30 + nameLen, 30 + nameLen + 3))).toBe('abc');
    // End of central directory: signature and two entries.
    const eocd = zip.length - 22;
    expect(le32(zip, eocd)).toBe(0x06054b50);
    expect(le16(zip, eocd + 10)).toBe(2);
    // The central directory names both files.
    const cdOffset = le32(zip, eocd + 16);
    expect(le32(zip, cdOffset)).toBe(0x02014b50);
    const all = text(zip);
    expect(all).toContain('assets/model.ab12.glb');
  });
});

describe('summarizeImport: what the stage says was understood', () => {
  it('names the ways in, the doors, the textures and the warnings', () => {
    const lines = summarizeImport({
      title: 'Truck',
      entrySource: { kind: 'skp-scene', scene: 'Start' },
      warnings: ['one thing'],
      skp: { scenes: 3, materials: 4, textures: 3, instances: 12, start: 'Start', arrivals: ['Back', 'Cab'], doors: [{ name: 'Door: Shop -> https://x/', href: 'https://x/', label: 'Shop' }], leftOut: ['Scaffold'] },
      files: [{ path: 'index.veml', bytes: new Uint8Array() }, { path: 'assets/model.ab.glb', bytes: new Uint8Array(1000) }],
    });
    const joined = lines.join('\n');
    expect(joined).toMatch(/Start/);
    expect(joined).toMatch(/Back/);
    expect(joined).toMatch(/Shop/);
    expect(joined).toMatch(/3 textures/);
    expect(joined).toMatch(/Scaffold/);
    expect(joined).toMatch(/1 warning/);
  });

  it('a plain model has fewer lines and says where the start came from', () => {
    const lines = summarizeImport({
      title: 'Chair',
      entrySource: { kind: 'bounds-framing' },
      warnings: [],
      files: [{ path: 'index.veml', bytes: new Uint8Array() }],
    });
    expect(lines.join('\n')).toMatch(/framed|in front of/i);
    expect(lines.join('\n')).not.toMatch(/door/i);
  });
});
