// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world the visitor made from a file, handed to the frame that shows it:
 * what the page around the frame sends, what the frame takes, and what the
 * frame says back. Also why a load failed, as a frame tells it.
 */
import { describe, expect, it } from 'vitest';
import {
  IMPORT_HANDOFF_TAG,
  MAX_HANDOFF_BYTES,
  MAX_HANDOFF_FILES,
  MAX_MODEL_FILES,
  importHandoff,
  importModels,
  readImportHandoff,
  readImportModels,
} from '../../src/import/importHandoff';
import { IMPORT_FRAME_META, isImportFrame, mountImportFrame } from '../../src/import/importFrame';
import { failureReason, startWorldFrame } from '../../src/frame/frameChunk';
import { frameMessage, readFrameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import type { VemlParseResult } from '../../src/veml/parser';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const FILES = [
  { path: 'index.veml', bytes: bytes('<veml/>') },
  { path: 'assets/model.ab12.glb', bytes: bytes('glTF') },
];

describe('the handoff: a world as files', () => {
  it('carries a title and the files, and nothing else', () => {
    const sent = importHandoff('Loft', FILES);
    expect(Object.keys(sent).sort()).toEqual([IMPORT_HANDOFF_TAG, 'files', 'title'].sort());
    expect(readImportHandoff(sent)).toEqual({ title: 'Loft', files: FILES });
  });

  it('what is read back holds only the fields of a handoff', () => {
    const read = readImportHandoff({ ...importHandoff('Loft', FILES), token: 'secret', files: FILES.map((f) => ({ ...f, extra: 1 })) });
    expect(read).toEqual({ title: 'Loft', files: FILES });
  });

  it('is refused without a world document', () => {
    expect(readImportHandoff(importHandoff('Loft', [FILES[1]!]))).toBeNull();
  });

  it('is refused when a file would land outside the world\'s own folder', () => {
    for (const path of ['../index.veml', '/index.veml', 'a/../../b.glb', 'a\\b.glb', 'https://x.example/a.glb', '', 'a//b.glb', './a.glb']) {
      expect(readImportHandoff(importHandoff('Loft', [...FILES, { path, bytes: bytes('x') }])), path).toBeNull();
    }
  });

  it('is refused when it is not a handoff at all', () => {
    for (const data of [null, 7, 'x', [], {}, { [IMPORT_HANDOFF_TAG]: 2, title: 'a', files: FILES }, { [IMPORT_HANDOFF_TAG]: 1, title: 7, files: FILES }]) {
      expect(readImportHandoff(data)).toBeNull();
    }
    expect(readImportHandoff({ [IMPORT_HANDOFF_TAG]: 1, title: 'a', files: [{ path: 'index.veml', bytes: 'text' }] })).toBeNull();
    expect(readImportHandoff({ [IMPORT_HANDOFF_TAG]: 1, title: 'a', files: 'none' })).toBeNull();
  });

  it('is refused with more files than a world has reason to hold', () => {
    const many = Array.from({ length: MAX_HANDOFF_FILES + 1 }, (_, i) => ({ path: i === 0 ? 'index.veml' : `a/${i}.png`, bytes: bytes('x') }));
    expect(readImportHandoff(importHandoff('Big', many))).toBeNull();
  });

  it('never throws on a hostile object', () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('no');
        },
      },
    );
    expect(readImportHandoff(hostile)).toBeNull();
  });
});

describe('a world is no bigger than a world has reason to be', () => {
  it('is refused past the cap on its bytes', () => {
    const world = importHandoff('Loft', FILES);
    const size = FILES.reduce((sum, f) => sum + f.bytes.byteLength, 0);
    expect(readImportHandoff(world, size)).not.toBeNull();
    expect(readImportHandoff(world, size - 1)).toBeNull();
    expect(MAX_HANDOFF_BYTES).toBeGreaterThanOrEqual(256 * 1024 * 1024);
  });
});

describe('the model files a page hands the frame', () => {
  const MODELS = [
    { name: 'loft.glb', bytes: bytes('glTF') },
    { name: 'wall.png', bytes: bytes('PNG') },
  ];

  it('carry names and bytes, and nothing else', () => {
    const sent = importModels(MODELS.map((m) => ({ ...m, extra: 1 })));
    expect(Object.keys(sent).sort()).toEqual(['models', IMPORT_HANDOFF_TAG].sort());
    expect(readImportModels(sent)).toEqual(MODELS);
  });

  it('are refused when a name is a path, or there are none, or too many', () => {
    for (const name of ['a/b.glb', '..', '', 'a\\b.glb', 'x'.repeat(300)]) {
      expect(readImportModels(importModels([{ name, bytes: bytes('x') }])), name).toBeNull();
    }
    expect(readImportModels(importModels([]))).toBeNull();
    expect(readImportModels(importModels(Array.from({ length: MAX_MODEL_FILES + 1 }, (_, i) => ({ name: `${i}.png`, bytes: bytes('x') }))))).toBeNull();
  });

  it('are not a world, and a world is not model files', () => {
    expect(readImportModels(importHandoff('Loft', FILES))).toBeNull();
    expect(readImportHandoff(importModels(MODELS))).toBeNull();
  });

  it('never throw on a hostile object', () => {
    expect(readImportModels(new Proxy({}, { get: () => { throw new Error('no'); } }))).toBeNull();
    expect(readImportModels(null)).toBeNull();
  });
});

describe('a world frame says when the visitor walks', () => {
  it('on taking the pointer and on letting it go, and at no other time', () => {
    const said: Array<FrameMessage | null> = [];
    const heard: Array<() => void> = [];
    const doc = { pointerLockElement: null as object | null, addEventListener: (_: 'pointerlockchange', fn: () => void) => void heard.push(fn) };
    const host = 'frames.example';
    startWorldFrame({
      location: { hostname: host, origin: `https://${host}`, href: `https://${host}/frame.html` },
      parent: { postMessage: (raw: unknown) => void said.push(readFrameMessage(raw)) },
      document: doc,
    });
    const walking = (): Array<FrameMessage | null> => said.filter((m) => m?.type === 'walking');
    expect(walking()).toEqual([]);
    doc.pointerLockElement = {};
    heard.forEach((fn) => fn());
    doc.pointerLockElement = null;
    heard.forEach((fn) => fn());
    expect(walking()).toEqual([
      { type: 'walking', on: true },
      { type: 'walking', on: false },
    ]);
  });
});

describe('walking, as a frame tells it', () => {
  it('is on or off', () => {
    expect(readFrameMessage(frameMessage({ type: 'walking', on: true }))).toEqual({ type: 'walking', on: true });
    expect(readFrameMessage(frameMessage({ type: 'walking', on: false }))).toEqual({ type: 'walking', on: false });
    expect(readFrameMessage({ ...frameMessage({ type: 'walking', on: true }), on: 'yes' })).toBeNull();
  });
});

describe('the import message a frame may send', () => {
  it('is read with its state', () => {
    for (const state of ['ready', 'opened', 'failed'] as const) {
      expect(readFrameMessage(frameMessage({ type: 'import', state }))).toEqual({ type: 'import', state });
    }
  });

  it('that VR can be offered is one word on "opened", and on nothing else', () => {
    expect(readFrameMessage(frameMessage({ type: 'import', state: 'opened', vr: true }))).toEqual({ type: 'import', state: 'opened', vr: true });
    expect(readFrameMessage({ ...frameMessage({ type: 'import', state: 'ready' }), vr: true })).toEqual({ type: 'import', state: 'ready' });
    expect(readFrameMessage({ ...frameMessage({ type: 'import', state: 'opened' }), vr: 'yes' })).toEqual({ type: 'import', state: 'opened' });
  });

  it('is not a message with any other state', () => {
    expect(readFrameMessage({ ...frameMessage({ type: 'import', state: 'ready' }), state: 'published' })).toBeNull();
  });
});

describe('why a load failed, as a frame tells it', () => {
  it('a failed status may carry one of two reasons', () => {
    const base = { type: 'status', state: 'failed', url: 'https://worlds.example/a.veml' } as const;
    expect(readFrameMessage(frameMessage({ ...base, reason: 'refused' }))).toEqual({ ...base, reason: 'refused' });
    expect(readFrameMessage(frameMessage({ ...base, reason: 'unreachable' }))).toEqual({ ...base, reason: 'unreachable' });
    expect(readFrameMessage(frameMessage(base))).toEqual(base);
  });

  it('any other reason is dropped, and the status stands', () => {
    const read = readFrameMessage({ ...frameMessage({ type: 'status', state: 'failed', url: 'https://worlds.example/a.veml' }), reason: '<b>sign in at evil.example</b>' });
    expect(read).toEqual({ type: 'status', state: 'failed', url: 'https://worlds.example/a.veml' });
  });

  it('a host that answered 401 or 403 refused the world', () => {
    expect(failureReason([{ kind: 'fetch', phase: 'http', message: 'Failed to fetch world document: HTTP 401 Unauthorized for https://w.example/a' }])).toBe('refused');
    expect(failureReason([{ kind: 'fetch', phase: 'http', message: 'Failed to fetch world document: HTTP 403 Forbidden for https://w.example/a' }])).toBe('refused');
  });

  it('a request that got no answer the frame may read is unreachable', () => {
    expect(failureReason([{ kind: 'fetch', phase: 'network', message: 'Failed to fetch' }])).toBe('unreachable');
  });

  it('anything else has no reason to tell', () => {
    expect(failureReason([{ kind: 'fetch', phase: 'http', message: 'Failed to fetch world document: HTTP 404 Not Found for https://w.example/a' }])).toBeUndefined();
    expect(failureReason([{ kind: 'malformed-xml', message: 'bad' }])).toBeUndefined();
    expect(failureReason([{ kind: 'fatal', message: 'HTTP 403' }])).toBeUndefined();
    expect(failureReason([])).toBeUndefined();
  });
});

describe('the frame that shows a world made from a file', () => {
  const metaDoc = (present: boolean) => ({ querySelector: (selector: string) => (present && selector === `meta[name="${IMPORT_FRAME_META}"]` ? {} : null) });

  it('is a page that says so in its own markup', () => {
    expect(isImportFrame(metaDoc(true))).toBe(true);
    expect(isImportFrame(metaDoc(false))).toBe(false);
  });

  /** An import frame page inside an outer page, with the staging and the session handed in. */
  function frame(o: { loads?: boolean; stageFails?: boolean; top?: boolean; host?: string; converts?: 'shown' | 'not shown' | 'fails'; vr?: boolean; hosted?: boolean; picture?: () => Promise<Uint8Array | null> } = {}) {
    // Under a host: the one port its host handed it at start, on which the visitor's files come and the world goes back.
    const portListeners: Array<(e: { data: unknown }) => void> = [];
    const onPort: unknown[] = [];
    const port = {
      postMessage: (m: unknown) => void onPort.push(m),
      addEventListener: (_: 'message', fn: (e: { data: unknown }) => void) => void portListeners.push(fn),
    };
    const said: Array<FrameMessage | null> = [];
    const worlds: unknown[] = [];
    const targets: string[] = [];
    const converted: string[][] = [];
    const listeners: Array<(e: { source: unknown; data: unknown }) => void> = [];
    const parent = {
      postMessage: (raw: unknown, target: string) => {
        const world = readImportHandoff(raw);
        if (world) worlds.push(world);
        else said.push(readFrameMessage(raw));
        targets.push(target);
      },
    };
    const win = {
      location: { hostname: o.host ?? 'import.frames.example' },
      parent: parent as unknown,
      addEventListener: (_: 'message', fn: (e: { source: unknown; data: unknown }) => void) => void listeners.push(fn),
      removeEventListener: (_: 'message', fn: (e: { source: unknown; data: unknown }) => void) => void listeners.splice(listeners.indexOf(fn), 1),
    };
    if (o.top) win.parent = win;
    const staged: Array<Array<{ path: string }>> = [];
    const loaded: string[] = [];
    let cleared = 0;
    const dispose = mountImportFrame(
      win,
      {
        loadWorld: async (url) => {
          loaded.push(url);
          return { ok: o.loads !== false } as VemlParseResult;
        },
        clearWorld: () => void (cleared += 1),
        ...(o.picture ? { picture: o.picture } : {}),
      },
      async (files) => {
        if (o.stageFails) throw new Error('no service workers');
        staged.push(files.map((f) => ({ path: f.path })));
        return 'https://import.frames.example/__import/ab12/index.veml';
      },
      async (models, handBack) => {
        converted.push(models.map((m) => m.name));
        if (o.converts === 'fails') return;
        handBack({ title: 'Loft', files: FILES }, o.converts !== 'not shown');
      },
      async () => o.vr === true,
      o.hosted ? port : undefined,
    );
    const deliver = (data: unknown, source: unknown = parent): void => listeners.forEach((fn) => fn({ source, data }));
    const deliverOnPort = (data: unknown): void => portListeners.forEach((fn) => fn({ data }));
    return { said, worlds, targets, staged, loaded, converted, cleared: () => cleared, deliver, deliverOnPort, onPort, dispose, listeners };
  }

  it('under a host, takes the visitor’s files on its port and no other way, and gives the world back on it', async () => {
    const f = frame({ hosted: true, converts: 'shown' });
    // A window message, even from the page around it, is not how a host hands it anything.
    f.deliver(importHandoff('Loft', FILES));
    await settle();
    expect(f.staged).toEqual([]);
    f.deliverOnPort(importHandoff('Loft', FILES));
    await settle();
    expect(f.loaded).toEqual(['https://import.frames.example/__import/ab12/index.veml']);
    expect(f.said.at(-1)).toEqual({ type: 'import', state: 'opened' });
    // A model converted here: the world goes back on the port, never to a window.
    f.deliverOnPort(importModels([{ name: 'loft.glb', bytes: bytes('glTF') }]));
    await settle();
    expect(f.worlds).toEqual([]);
    expect(f.onPort.map((m) => readImportHandoff(m)).filter(Boolean)).toHaveLength(1);
  });
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

  it('says it is ready, to whoever is around it', () => {
    const f = frame();
    expect(f.said).toEqual([{ type: 'import', state: 'ready' }]);
    expect(f.targets).toEqual(['*']);
  });

  it('opens the world it is handed, from its own store, and says so', async () => {
    const f = frame();
    f.deliver(importHandoff('Loft', FILES));
    await settle();
    expect(f.staged).toEqual([[{ path: 'index.veml' }, { path: 'assets/model.ab12.glb' }]]);
    expect(f.cleared()).toBe(1);
    expect(f.loaded).toEqual(['https://import.frames.example/__import/ab12/index.veml']);
    expect(f.said.at(-1)).toEqual({ type: 'import', state: 'opened' });
  });

  it('says, as it opens the world, that VR can be offered, where the browser can present it', async () => {
    const f = frame({ vr: true });
    f.deliver(importHandoff('Loft', FILES));
    await settle();
    expect(f.said.at(-1)).toEqual({ type: 'import', state: 'opened', vr: true });
  });

  it('says so when the world does not open', async () => {
    const f = frame({ loads: false });
    f.deliver(importHandoff('Loft', FILES));
    await settle();
    expect(f.said.at(-1)).toEqual({ type: 'import', state: 'failed' });
  });

  it('says so when the browser gives it nowhere to keep the files', async () => {
    const f = frame({ stageFails: true });
    f.deliver(importHandoff('Loft', FILES));
    await settle();
    expect(f.loaded).toEqual([]);
    expect(f.said.at(-1)).toEqual({ type: 'import', state: 'failed' });
  });

  it('takes a handoff only from the page around it', async () => {
    const f = frame();
    f.deliver(importHandoff('Loft', FILES), { postMessage: () => undefined });
    await settle();
    expect(f.staged).toEqual([]);
    expect(f.loaded).toEqual([]);
  });

  it('ignores anything that is not a handoff', async () => {
    const f = frame();
    f.deliver({ type: 'open', url: 'https://evil.example/x.veml' });
    f.deliver(importHandoff('Loft', [{ path: '../x', bytes: bytes('x') }]));
    await settle();
    expect(f.staged).toEqual([]);
    expect(f.said).toEqual([{ type: 'import', state: 'ready' }]);
  });

  it('with no page around it there is nobody to hand it a world: it does not listen', () => {
    const f = frame({ top: true });
    expect(f.listeners).toEqual([]);
    expect(f.said).toEqual([]);
  });

  describe('handed a model as it came off the visitor\'s computer', () => {
    const MODELS = [
      { name: 'loft.glb', bytes: bytes('glTF') },
      { name: 'wall.png', bytes: bytes('PNG') },
    ];

    it('converts it here, hands the world back as files, then says it opened', async () => {
      const f = frame();
      f.deliver(importModels(MODELS));
      await settle();
      expect(f.converted).toEqual([['loft.glb', 'wall.png']]);
      expect(f.worlds).toEqual([{ title: 'Loft', files: FILES }]);
      expect(f.said).toEqual([
        { type: 'import', state: 'ready' },
        { type: 'import', state: 'opened' },
      ]);
    });

    it('a world it made and could not show is still handed back, and it says it did not open', async () => {
      const f = frame({ converts: 'not shown' });
      f.deliver(importModels(MODELS));
      await settle();
      expect(f.worlds).toHaveLength(1);
      expect(f.said.at(-1)).toEqual({ type: 'import', state: 'failed' });
    });

    it('a model it could not convert hands nothing back, and it says so', async () => {
      const f = frame({ converts: 'fails' });
      f.deliver(importModels(MODELS));
      await settle();
      expect(f.worlds).toEqual([]);
      expect(f.said.at(-1)).toEqual({ type: 'import', state: 'failed' });
    });

    it('takes a model only from the page around it', async () => {
      const f = frame();
      f.deliver(importModels(MODELS), { postMessage: () => undefined });
      await settle();
      expect(f.converted).toEqual([]);
    });

    it('a Blender file is not converted in a frame: it says it did not open', async () => {
      const f = frame();
      f.deliver(importModels([{ name: 'room.blend', bytes: bytes('BLENDER') }]));
      await settle();
      expect(f.converted).toEqual([]);
      expect(f.said.at(-1)).toEqual({ type: 'import', state: 'failed' });
    });
  });

  it('asked for a picture of the view, answers on the port with the bytes the engine gave, or with none', async () => {
    const shot = new Uint8Array([0xff, 0xd8, 0xff, 7]);
    const answers = (f: ReturnType<typeof frame>): unknown[] => f.onPort.filter((m) => m !== null && typeof m === 'object' && 'picture' in (m as object));
    const taking = frame({ hosted: true, picture: async () => shot });
    taking.deliverOnPort({ [IMPORT_HANDOFF_TAG]: 1, ask: 'picture' });
    await new Promise((r) => setTimeout(r, 0));
    expect(answers(taking)).toEqual([{ [IMPORT_HANDOFF_TAG]: 1, picture: shot }]);
    // The question opens nothing and converts nothing.
    expect(taking.staged).toEqual([]);
    expect(taking.converted).toEqual([]);

    const failing = frame({ hosted: true, picture: async () => { throw new Error('no context'); } });
    failing.deliverOnPort({ [IMPORT_HANDOFF_TAG]: 1, ask: 'picture' });
    await new Promise((r) => setTimeout(r, 0));
    expect(answers(failing)).toEqual([{ [IMPORT_HANDOFF_TAG]: 1, picture: null }]);

    const without = frame({ hosted: true });
    without.deliverOnPort({ [IMPORT_HANDOFF_TAG]: 1, ask: 'picture' });
    await new Promise((r) => setTimeout(r, 0));
    expect(answers(without)).toEqual([{ [IMPORT_HANDOFF_TAG]: 1, picture: null }]);
  });

  it('stops listening when disposed', () => {
    const f = frame();
    f.dispose();
    expect(f.listeners).toEqual([]);
  });
});
