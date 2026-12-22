// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's files through the session, with the sample world
 * (`fixtures/files-world.veml`) and its real script in real QuickJS:
 *
 *  - a dialog the world asks for as it loads is refused;
 *  - a press on a block, told to the session, opens that block's dialog;
 *  - without the press being told, or for the click that only takes the
 *    pointer, the same block opens nothing;
 *  - a press made on one world opens nothing for the next;
 *  - the session hands the sandbox the root world, and the headset state;
 *  - under a host, the host's port reaches the file code, and a pressed-for
 *    save is handed up on it.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { FileDialogs, PickedFile, SaveRequest } from '../../src/files/browserDialogs';
import { createWorldFiles, type WorldFilesDeps } from '../../src/files/worldFilesChunk';
import type { HostSavePort } from '../../src/files/hostSave';
import { renderTemplate } from '../../src/messages/messageStream';
import { DEFAULT_MESSAGES_SETTINGS } from '../../src/settings/shellSettings';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => fs.readFileSync(path.resolve(here, '../fixtures', name), 'utf8');

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

function noWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  return { scene, camera, controller: createFirstPersonController(scene, camera, input, Vector3.Zero(), () => []) };
}

function setup(o: { presenting?: () => boolean; fileHost?: HostSavePort; onMessage?: (channel: string, kind: string, fields: Record<string, string>) => void } = {}) {
  vi.stubGlobal(
    'fetch',
    (async (req: RequestInfo | URL) => {
      const url = String(req);
      if (url.endsWith('.veml')) return new Response(fixture('files-world.veml'), { status: 200 });
      if (url.endsWith('files-world.js')) return new Response(fixture('files-world.js'), { status: 200 });
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch,
  );
  const saves: SaveRequest[] = [];
  const opens: Array<{ accept: string }> = [];
  const answers: { open: PickedFile | null } = { open: null };
  const dialogs: FileDialogs = {
    save: async (request) => {
      saves.push(request);
      return true;
    },
    open: async (request) => {
      opens.push(request);
      return answers.open;
    },
    dispose: () => undefined,
  };
  const handed: SandboxOptions[] = [];
  const filesDeps: WorldFilesDeps[] = [];
  // The real engine and the real file code; only the dialogs are stood in for.
  const sandboxLoader = async (): Promise<SandboxModule> => ({
    createSandbox: async (options?: SandboxOptions) => {
      handed.push(options ?? {});
      return createSandboxFromModule(quickjs, {
        ...options,
        scriptBudgetMs: 20_000,
        tickCallbackBudgetMs: 20_000,
        files: { ...options!.files!, load: async () => ({ createWorldFiles: (deps) => (filesDeps.push(deps), createWorldFiles(o.fileHost ? deps : { ...deps, dialogs })) }) },
      });
    },
  });
  const engine = new NullEngine();
  const s = createWorldSession({
    engine,
    input,
    noWorld: noWorld(new Scene(engine)),
    htmlHost: { document },
    sandboxLoader,
    gltfChunkLoader: () => import('../../src/engine/gltfChunk'),
    ...(o.presenting ? { isPresenting: o.presenting } : {}),
    ...(o.fileHost ? { fileHost: o.fileHost } : {}),
    ...(o.onMessage ? { onMessage: o.onMessage } : {}),
  });
  /** Frames: the script hears what was pressed, the host's promises settle, the script hears the answer. */
  const frames = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 0));
      s.tickScripts(16);
    }
  };
  const pressBlock = (id: string, told: 'told' | 'untold' | 'free' = 'told'): void => {
    if (told !== 'untold') s.notePress(told === 'free');
    s.coreInput('interact', { x: 0, y: 0, button: 0, entity: id }, { pointerFree: told === 'free' });
  };
  const log = (): string[] => s.state().scriptReport.testLog;
  return { s, engine, saves, opens, answers, handed, filesDeps, frames, pressBlock, log };
}

describe('the sample files world, through the session', () => {
  it('refuses the dialog it asks for as it loads, and states its limits', async () => {
    const { s, engine, saves, frames, log } = setup();
    expect((await s.loadWorld('https://w.example/files-world.veml')).ok).toBe(true);
    await frames();
    expect(log()).toContain('unasked=false');
    expect(log().some((l) => l.startsWith('files-world ready, limits={"saveBytes":33554432,"openBytes":8388608,"nameLength":100}'))).toBe(true);
    expect(saves).toHaveLength(0);
    s.dispose();
    engine.dispose();
  });

  it('opens the save dialog for a press on the green block, and the file chooser for one on the blue', async () => {
    const { s, engine, saves, opens, answers, frames, pressBlock, log } = setup();
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    pressBlock('save-text');
    await frames();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.name).toBe('telemetry.csv');
    expect(saves[0]!.type).toBe('text/csv');
    expect(await saves[0]!.data.text()).toBe('time,value\n0,0\n1,1\n2,4\n3,9\n4,16\n');
    expect(log()).toContain('Saved telemetry.csv');
    answers.open = { name: 'orbit.oem', size: 3, bytes: async () => new Uint8Array([1, 2, 3]) };
    pressBlock('open-file');
    await frames();
    expect(opens).toHaveLength(1);
    expect(log()).toContain('Opened orbit.oem (3 bytes)');
    s.dispose();
    engine.dispose();
  });

  it('opens nothing for a block pressed without the press being told, or by the click that takes the pointer', async () => {
    const { s, engine, saves, opens, frames, pressBlock, log } = setup();
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    pressBlock('save-text', 'untold');
    await frames();
    pressBlock('open-file', 'free');
    await frames();
    expect(saves).toHaveLength(0);
    expect(opens).toHaveLength(0);
    expect(log()).toContain('Not saved');
    expect(log()).toContain('Nothing opened');
    s.dispose();
    engine.dispose();
  });

  it('says, when it refuses for want of a press, whether none came or only the click that lets the visitor look', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const refusals = (): string[] => warned.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('File.Save was refused'));
    const { s, engine, frames, pressBlock } = setup();
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    warned.mockClear();
    pressBlock('save-text', 'untold');
    await frames();
    expect(refusals()).toEqual([expect.stringMatching(/not pressed anything.*no click or tap has reached this world/)]);
    warned.mockClear();
    pressBlock('save-text', 'free');
    await frames();
    expect(refusals()).toEqual([expect.stringMatching(/not pressed anything.*the click that lets the visitor look around/)]);
    s.dispose();
    engine.dispose();
  });

  it('says a refusal in the Messages panel too, where a visitor to a world in a frame can read it', async () => {
    const said: Array<{ channel: string; kind: string; text: string }> = [];
    const { s, engine, frames } = setup({
      onMessage: (channel, kind, fields) => void said.push({ channel, kind, text: renderTemplate(DEFAULT_MESSAGES_SETTINGS.templates[kind] ?? '', fields) }),
    });
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    expect(said.filter((m) => m.kind === 'file-refused')).toEqual([
      {
        channel: 'shell',
        kind: 'file-refused',
        text: 'this world’s File.Save was refused: the visitor has not pressed anything in this world: no click or tap has reached this world',
      },
    ]);
    s.dispose();
    engine.dispose();
  });

  it('says in the Messages panel why a save let through answered false', async () => {
    const said: Array<{ kind: string; text: string }> = [];
    const posted: Array<Record<string, unknown>> = [];
    const listeners = new Set<(e: { data: unknown }) => void>();
    const port: HostSavePort = {
      postMessage: (message) => void posted.push(message as Record<string, unknown>),
      addEventListener: (_t, l) => void listeners.add(l),
      removeEventListener: (_t, l) => void listeners.delete(l),
    };
    const { s, engine, frames, pressBlock, log } = setup({
      fileHost: port,
      onMessage: (_channel, kind, fields) => void said.push({ kind, text: renderTemplate(DEFAULT_MESSAGES_SETTINGS.templates[kind] ?? '', fields) }),
    });
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    pressBlock('save-text');
    await frames();
    for (const l of [...listeners]) l({ data: { type: 'file', id: posted[0]!.id, saved: false } });
    await frames();
    expect(log()).toContain('Not saved');
    expect(said.filter((m) => m.kind === 'file-not-saved')).toEqual([
      { kind: 'file-not-saved', text: 'this world’s file was not saved: the page around this world refused to offer it' },
    ]);
    s.dispose();
    engine.dispose();
  });

  it('does not let a press on one world open a dialog for the next', async () => {
    const { s, engine, saves, frames, pressBlock, log } = setup();
    await s.loadWorld('https://w.example/a/files-world.veml');
    await frames();
    s.notePress(false);
    // The press is still fresh as the next world loads and asks at once.
    expect((await s.loadWorld('https://w.example/b/files-world.veml')).ok).toBe(true);
    await frames();
    expect(log()).toContain('unasked=false');
    // Nor does it serve a block pressed there without a press of that world's own.
    pressBlock('save-text', 'untold');
    await frames();
    expect(saves).toHaveLength(0);
    pressBlock('save-text');
    await frames();
    expect(saves).toHaveLength(1);
    s.dispose();
    engine.dispose();
  });

  it('hands the sandbox the root world and the headset state, and shows nothing in a headset', async () => {
    let presenting = true;
    const { s, engine, saves, handed, frames, pressBlock } = setup({ presenting: () => presenting });
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    expect(handed[0]!.files!.root).toBe(true);
    expect(handed[0]!.files!.presenting()).toBe(true);
    pressBlock('save-text');
    await frames();
    expect(saves).toHaveLength(0);
    presenting = false;
    pressBlock('save-text');
    await frames();
    expect(saves).toHaveLength(1);
    s.dispose();
    engine.dispose();
  });

  it('under a host, hands the host’s port to the file code, and a pressed-for save goes up on it', async () => {
    const posted: Array<Record<string, unknown>> = [];
    const listeners = new Set<(e: { data: unknown }) => void>();
    const port: HostSavePort = {
      postMessage: (message) => void posted.push(message as Record<string, unknown>),
      addEventListener: (_t, l) => void listeners.add(l),
      removeEventListener: (_t, l) => void listeners.delete(l),
    };
    const { s, engine, saves, handed, filesDeps, frames, pressBlock, log } = setup({ fileHost: port });
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    expect(handed[0]!.files!.host).toBe(port);
    // The dialog the world asks for as it loads is refused in the frame: nothing goes up.
    expect(posted).toEqual([]);
    pressBlock('save-text');
    await frames();
    expect(filesDeps[0]!.host).toBe(port);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'file', name: 'telemetry.csv', mime: 'text/csv' });
    expect(saves).toHaveLength(0);
    for (const l of [...listeners]) l({ data: { type: 'file', id: posted[0]!.id, saved: true } });
    await frames();
    expect(log()).toContain('Saved telemetry.csv');
    s.dispose();
    engine.dispose();
  });

  it('with no host, hands the file code no port', async () => {
    const { s, engine, handed, frames } = setup();
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    expect(handed[0]!.files!.host).toBeUndefined();
    s.dispose();
    engine.dispose();
  });
});

describe('the sample files world, pressed through the page’s own input', () => {
  /**
   * The input dispatcher wired as both boot paths wire it, over a canvas that hears real pointer events; the
   * pointer is never locked, as it is not where the world has the pointer. Only what lies under the pointer is
   * named here, since NullEngine's canvas has no size to pick through.
   */
  async function clicking() {
    const { createScriptInputDispatcher } = await import('../../src/input/scriptInputDispatcher');
    const world = setup();
    const { s } = world;
    const canvas = document.createElement('canvas');
    const under: { id: string | null } = { id: null };
    const dispatcher = createScriptInputDispatcher({
      getWorldInputEvents: () => s.worldInputEvents(),
      getWorldToken: () => s.worldToken(),
      dispatch: (expr) => s.dispatchScriptEvent(expr),
      isPointerLocked: () => false,
      pickEntityAt: () => under.id,
      dispatchEntityClick: (id) => s.dispatchEntityClick(id),
      onCoreInput: (input, data, meta) => s.coreInput(input, data, meta),
      onPress: (free) => s.notePress(free),
      isInputBound: (name) => s.isInputBound(name),
      worldHasPointer: () => s.hints().worldHasPointer(),
      canvas,
    });
    const pointer = (type: string): void => {
      const ev = new MouseEvent(type, { button: 0, buttons: type === 'pointerdown' ? 1 : 0, clientX: 10, clientY: 10 });
      Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(ev);
    };
    /** A click on `id`, delivered at the next frame as the render loop delivers it. */
    const click = (id: string): void => {
      under.id = id;
      pointer('pointerdown');
      pointer('pointerup');
      dispatcher.drain();
    };
    return { ...world, dispatcher, click };
  }

  it('takes a click on the green block as a press: the world has the pointer, so no click is the shell’s', async () => {
    const { s, engine, saves, frames, click, log, dispatcher } = await clicking();
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    expect(s.hints().worldHasPointer()).toBe(true);
    click('save-text');
    await frames();
    expect(log()).toContain('Saved telemetry.csv');
    expect(saves).toHaveLength(1);
    dispatcher.dispose();
    s.dispose();
    engine.dispose();
  });

  it('saves the orange block’s picture after one click on it, though the page draws a frame a second', async () => {
    const { s, engine, saves, frames, click, log, dispatcher } = await clicking();
    // NullEngine draws no pixels and jsdom has no 2D canvas: the readback is handed bytes, and the canvas writes them.
    (engine as unknown as { _readTexturePixels: (t: unknown, w: number, h: number) => Promise<Uint8Array> })._readTexturePixels = async (_t, w, h) => new Uint8Array(w * h * 4);
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    // A 2D context that does nothing, for the picture and for the sign's own text alike.
    const quiet: CanvasRenderingContext2D = new Proxy({} as CanvasRenderingContext2D, {
      get: (target, key) => (key in target ? target[key as keyof typeof target] : key === 'measureText' ? () => ({ width: 0 }) : () => undefined),
      set: (target, key, value) => Reflect.set(target, key, value),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(quiet as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob([new Uint8Array(8)], { type: type ?? 'image/png' })));
    // The page's clock runs a second for each frame drawn.
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    await s.loadWorld('https://w.example/files-world.veml');
    await frames();
    click('save-picture');
    for (let i = 0; i < 25 && !log().some((l) => /instrument|picture/i.test(l)); i++) {
      clock += 1000;
      engine.beginFrame();
      s.active().scene.render();
      engine.endFrame();
      await frames();
    }
    expect(log().filter((l) => /picture|instrument|camera/i.test(l))).toEqual([expect.stringContaining('Saved instrument.png')]);
    expect(saves.map((x) => x.name)).toEqual(['instrument.png']);
    dispatcher.dispose();
    s.dispose();
    engine.dispose();
  });
});
