// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: shell settings (user-owned input bindings + §5.1
// navigation honored). One describe per item:
//   1 guard: no key-code literal outside the bindings module
//   2 rebind jump via applySettings — old key inert, new key jumps
//   3 persistence: settings survive a session teardown/recreate
//   4 <navigation speed="1.5"/> walks at 1.4x1.5 m/s; absent navigation
//     keeps today's default
//   5 modes="walk" blocks the fly toggle by default; a user override
//     re-enables it
//   6 embedder settings win over persisted user settings for the same key
//
// (// comments only — Vite 8/rolldown terminates /** */ blocks on clause-id
// patterns like A.*/B.*; this file has none, but the convention is followed
// for consistency with the other guard-test files.)
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import {
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  EYE_HEIGHT_M,
  resolveWalkSpeedMps,
} from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import {
  createDesktopInput,
  type LocomotionInputSource,
  type PointerLockCanvas,
  type PointerLockDocument,
} from '../../src/input/desktopInput';
import { parseWorld40Xml } from '../../src/veml/parse40';
import {
  createSettingsController,
  writePersistedSettings,
  DEFAULT_SHELL_SETTINGS,
  mergeShellSettings,
  SETTINGS_STORAGE_KEY,
} from '../../src/settings/shellSettings';
import type { LocalStorageBackend } from '../../src/sandbox/sandboxTypes';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DT = 1 / 60;

describe('0 - graphics: the shadow-map size is a client setting', () => {
  it('defaults to 1024 and merges like the other slices (default < user < embedder)', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics).toEqual({ shadowMapSize: 1024, quality: 'auto', temporal: 'auto' });
    expect(mergeShellSettings(undefined).graphics.shadowMapSize).toBe(1024);
    expect(mergeShellSettings({ graphics: { shadowMapSize: 512 } }).graphics.shadowMapSize).toBe(512);
    expect(
      mergeShellSettings({ graphics: { shadowMapSize: 512 } }, { graphics: { shadowMapSize: 2048 } }).graphics
        .shadowMapSize,
    ).toBe(2048);
    // A layer that says nothing about graphics leaves the lower layer's value.
    expect(mergeShellSettings({ graphics: { shadowMapSize: 512 } }, { locomotion: { lookSpeed: 2 } }).graphics.shadowMapSize).toBe(
      512,
    );
  });

  it('the controller carries it through the persisted layer', () => {
    const store = new Map<string, string>();
    const backend: LocalStorageBackend = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    };
    const controller = createSettingsController({ localStorage: backend });
    controller.saveUserSettings({ graphics: { shadowMapSize: 256 } });
    expect(controller.get().graphics.shadowMapSize).toBe(256);
    expect(createSettingsController({ localStorage: backend }).get().graphics.shadowMapSize).toBe(256);
  });
});

// --- describe 1: the guard ---------------------------------------------

const KEY_CODE_LITERAL_RE = /['"](Key[A-Z]|Digit\d|Space|Shift(?:Left|Right)?|Backquote)['"]/;

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(p));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('1 - guard: no key-code literal outside the bindings module (issue #66)', () => {
  it('src/input carries no Key*/Digit*/Space/Shift*/Backquote literal outside bindings.ts', () => {
    const bindingsPath = join(PROJECT_ROOT, 'src', 'input', 'bindings.ts');
    const files = listTsFiles(join(PROJECT_ROOT, 'src', 'input')).filter((f) => f !== bindingsPath);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      expect(KEY_CODE_LITERAL_RE.test(text)).toBe(false);
    }
  });

  it('src/main.ts carries no Key*/Digit*/Space/Shift*/Backquote literal', () => {
    const text = readFileSync(join(PROJECT_ROOT, 'src', 'main.ts'), 'utf8');
    expect(KEY_CODE_LITERAL_RE.test(text)).toBe(false);
  });

  it('sanity: the regex actually catches a literal (guards against a no-op guard)', () => {
    expect(KEY_CODE_LITERAL_RE.test("held.has('KeyW')")).toBe(true);
    expect(KEY_CODE_LITERAL_RE.test("code === 'Backquote'")).toBe(true);
    expect(KEY_CODE_LITERAL_RE.test("pressedKeys.has('Shift')")).toBe(true);
  });
});

// --- shared fakes --------------------------------------------------------

type Listener = (ev: Event) => void;

function makeRig(): {
  canvas: PointerLockCanvas & { emit: (t: string, e?: unknown) => void };
  doc: PointerLockDocument & { emit: (t: string, e?: unknown) => void };
} {
  const canvasListeners = new Map<string, Set<Listener>>();
  const docListeners = new Map<string, Set<Listener>>();
  let lockElement: unknown = null;

  const addTo =
    (map: Map<string, Set<Listener>>) =>
    (type: string, l: Listener): void => {
      let s = map.get(type);
      if (!s) {
        s = new Set();
        map.set(type, s);
      }
      s.add(l);
    };
  const removeFrom =
    (map: Map<string, Set<Listener>>) =>
    (type: string, l: Listener): void => {
      map.get(type)?.delete(l);
    };
  const emitFrom =
    (map: Map<string, Set<Listener>>) =>
    (type: string, ev: unknown = {}): void => {
      for (const l of map.get(type) ?? []) l(ev as Event);
    };

  const doc = {
    addEventListener: addTo(docListeners),
    removeEventListener: removeFrom(docListeners),
    get pointerLockElement() {
      return lockElement;
    },
    emit: emitFrom(docListeners),
  };
  const canvas = {
    addEventListener: addTo(canvasListeners),
    removeEventListener: removeFrom(canvasListeners),
    focus: () => undefined,
    requestPointerLock: () => {
      lockElement = canvas;
      doc.emit('pointerlockchange', {});
    },
    emit: emitFrom(canvasListeners),
  };
  return { canvas, doc };
}

function lock(rig: ReturnType<typeof makeRig>): void {
  rig.canvas.emit('click', {});
}

function makeLocalStorageStub(): LocalStorageBackend {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

// --- describe 2 -----------------------------------------------------------

describe('2 - rebind jump via applySettings (issue #66)', () => {
  it('the old key goes inert and the new key jumps once rebound', () => {
    const settings = createSettingsController();
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc, undefined, () => settings.get().bindings);
    lock(rig);

    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(true);

    settings.applySettings({ bindings: { jump: ['KeyJ'] } });

    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(false); // old key inert

    rig.canvas.emit('keydown', { key: 'j', code: 'KeyJ' });
    expect(input.consumeJump()).toBe(true); // new key jumps
  });
});

// --- describe 3 -----------------------------------------------------------

describe('3 - persistence: settings survive a session teardown/recreate (issue #66)', () => {
  it('a freshly-constructed controller re-reads the SAME localStorage backend independently', () => {
    const backend = makeLocalStorageStub();
    writePersistedSettings(backend, { bindings: { jump: ['KeyJ'] } });

    const first = createSettingsController({ localStorage: backend });
    expect(first.get().bindings.jump).toEqual(['KeyJ']);

    // Teardown/recreate: a brand-new controller instance, no in-memory state
    // carried over — only the shared backend does the carrying.
    const second = createSettingsController({ localStorage: backend });
    expect(second.get().bindings.jump).toEqual(['KeyJ']);
  });
});

// --- describe 4 -----------------------------------------------------------

const NAV_WORLD = (navLine: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Nav World</title></metadata>
  <environment>
    ${navLine}
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
  </environment>
</veml>`;

function makeForwardInput(): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward: 1, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeScene(): {
  scene: Scene;
  camera: FreeCamera;
  walkables: () => readonly AbstractMesh[];
  dispose: () => void;
} {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  const ground = CreateGround('ground', { width: 40, height: 40 }, scene);
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  return { scene, camera, walkables: () => [ground], dispose: () => engine.dispose() };
}

describe('4 - Sec5.1 navigation speed (issue #66)', () => {
  it('<navigation speed="1.5"/> lands in the document model navigation carries through parse40', () => {
    const r = parseWorld40Xml(NAV_WORLD('<navigation speed="1.5"/>'), 'https://example.test/nav.veml');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.navigation).toEqual({ modes: [], speed: 1.5 });
  });

  it('absent <navigation> leaves the document model navigation undefined', () => {
    const r = parseWorld40Xml(NAV_WORLD(''), 'https://example.test/nav.veml');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.navigation).toBeUndefined();
  });

  it('speed=1.5 walks at 1.4 x 1.5 m/s; absent navigation keeps the v4 default (AC5 byte-identical)', () => {
    const withNav = makeScene();
    const c1 = createFirstPersonController(
      withNav.scene,
      withNav.camera,
      makeForwardInput(),
      Vector3.Zero(),
      withNav.walkables,
      { walkSpeedMps: resolveWalkSpeedMps(1.5, true) },
    );
    c1.tick(DT);
    expect(c1.feetPosition().z).toBeCloseTo(1.4 * 1.5 * DT, 5);
    c1.dispose();
    withNav.dispose();

    const withoutNav = makeScene();
    const c2 = createFirstPersonController(
      withoutNav.scene,
      withoutNav.camera,
      makeForwardInput(),
      Vector3.Zero(),
      withoutNav.walkables,
      { walkSpeedMps: resolveWalkSpeedMps(undefined, false) },
    );
    c2.tick(DT);
    expect(c2.feetPosition().z).toBeCloseTo(DEFAULT_WALK_SPEED_MPS * DT, 5);
    c2.dispose();
    withoutNav.dispose();
  });
});

// --- describe 5 -----------------------------------------------------------

function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(
    scene,
    camera,
    makeForwardInput(),
    Vector3.Zero(),
    () => [],
  );
  return { scene, camera, controller };
}

describe('5 - Sec5.1 modes gating: the fly toggle honors <navigation modes> (issue #66)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('modes="walk" blocks the fly toggle by default; a user override re-enables it', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(NAV_WORLD('<navigation modes="walk"/>'), { status: 200 }),
    );
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({
      engine,
      input: makeForwardInput(),
      noWorld: makeNoWorld(noScene),
    });

    const result = await session.loadWorld('/nav-modes.veml');
    expect(result.ok).toBe(true);

    expect(session.attemptFlyToggle()).toBe(false);
    expect(session.active().controller.isFlyMode()).toBe(false);

    expect(session.attemptFlyToggle({ forceFlyToggle: true })).toBe(true);
    expect(session.active().controller.isFlyMode()).toBe(true);

    session.dispose();
    engine.dispose();
  });

  it('a world declaring modes="walk fly" allows the toggle without any override', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(NAV_WORLD('<navigation modes="walk fly"/>'), { status: 200 }),
    );
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({
      engine,
      input: makeForwardInput(),
      noWorld: makeNoWorld(noScene),
    });

    await session.loadWorld('/nav-modes-fly.veml');
    expect(session.attemptFlyToggle()).toBe(true);
    expect(session.active().controller.isFlyMode()).toBe(true);

    session.dispose();
    engine.dispose();
  });

  // `modes` is preference-ordered (§5.1): the visitor arrives in the first.
  const arrivesFlying = async (world: string): Promise<boolean> => {
    vi.stubGlobal('fetch', async () => new Response(world, { status: 200 }));
    const engine = new NullEngine();
    const session = createWorldSession({ engine, input: makeForwardInput(), noWorld: makeNoWorld(new Scene(engine)) });
    const result = await session.loadWorld('/nav-modes.veml');
    expect(result.ok).toBe(true);
    const flying = session.isFlying();
    session.dispose();
    engine.dispose();
    return flying;
  };

  it('a world whose first mode is fly is arrived in flying; one that prefers walking, or says nothing, walking', async () => {
    expect(await arrivesFlying(NAV_WORLD('<navigation modes="fly walk"/>'))).toBe(true);
    expect(await arrivesFlying(NAV_WORLD('<navigation modes="walk fly"/>'))).toBe(false);
    expect(await arrivesFlying(NAV_WORLD(''))).toBe(false);
  });
});

// --- describe 6 -----------------------------------------------------------

describe('6 - embedder settings win over persisted user settings for the same key (issue #66)', () => {
  it('layers default < persisted < embedder; embedder wins the overlapping key, persisted wins elsewhere', () => {
    const backend = makeLocalStorageStub();
    writePersistedSettings(backend, { bindings: { jump: ['KeyJ'], descend: ['KeyC'] } });

    const controller = createSettingsController({
      localStorage: backend,
      embedderSettings: { bindings: { jump: ['KeyL'] } },
    });

    expect(controller.get().bindings.jump).toEqual(['KeyL']); // embedder wins
    expect(controller.get().bindings.descend).toEqual(['KeyC']); // persisted still applies
    expect(controller.get().bindings.forward).toEqual(['KeyW']); // untouched: the shipped default
  });
});

describe('7 - messages settings (#319): easy defaults, always customizable', () => {
  it('the defaults are complete: visible, all channels, a corner, a length, a fade, templates for every kind the shell says', () => {
    const m = DEFAULT_SHELL_SETTINGS.messages;
    expect(m.visible).toBe(true);
    expect(m.channels).toEqual({ shell: true, people: true, world: true });
    expect(['bottom-left', 'bottom-right', 'top-left', 'top-right']).toContain(m.corner);
    expect(m.maxLines).toBeGreaterThan(0);
    expect(m.fadeMs).toBeGreaterThanOrEqual(0);
    for (const kind of ['entered', 'load-failed', 'joined', 'left', 'chat', 'reconnecting', 'back', 'refused', 'full', 'room', 'ended', 'world']) {
      expect(m.templates[kind], kind).toEqual(expect.any(String));
    }
  });

  it('the keys that open a line and toggle the panel are bindings like every other', () => {
    expect(DEFAULT_SHELL_SETTINGS.bindings.chat.length).toBeGreaterThan(0);
    expect(DEFAULT_SHELL_SETTINGS.bindings.messagesToggle.length).toBeGreaterThan(0);
  });

  it('a partial messages layer merges field by field: one template or one channel changes, the rest stay', () => {
    const merged = mergeShellSettings(
      { messages: { corner: 'top-right', templates: { joined: '{name} is here' }, channels: { world: false } } },
      { messages: { maxLines: 3 } },
    );
    expect(merged.messages.corner).toBe('top-right');
    expect(merged.messages.maxLines).toBe(3);
    expect(merged.messages.templates.joined).toBe('{name} is here');
    expect(merged.messages.templates.left).toBe(DEFAULT_SHELL_SETTINGS.messages.templates.left);
    expect(merged.messages.channels).toEqual({ shell: true, people: true, world: false });
    expect(merged.messages.visible).toBe(true);
  });

  it('applySettings changes messages live, the embedder layer winning over persisted', () => {
    const backend = new Map<string, string>();
    const ls = { getItem: (k: string) => backend.get(k) ?? null, setItem: (k: string, v: string) => void backend.set(k, v), removeItem: (k: string) => void backend.delete(k) };
    ls.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ messages: { corner: 'top-left', fadeMs: 0 } }));
    const c = createSettingsController({ localStorage: ls });
    expect(c.get().messages.corner).toBe('top-left');
    c.applySettings({ messages: { corner: 'bottom-right' } });
    expect(c.get().messages.corner).toBe('bottom-right');
    expect(c.get().messages.fadeMs).toBe(0);
  });
});

// The menu's write path. The settings menu calls `writePersistedSettings`
// through the controller, so what a person saves is applied at once, kept for the next visit, and
// still loses to an embedder who set the same thing.
describe('8 - saveUserSettings: the menu keeps what a person chose (#422)', () => {
  it('applies at once and is there on the next visit', () => {
    const ls = makeLocalStorageStub();
    const c = createSettingsController({ localStorage: ls });
    c.saveUserSettings({ messages: { corner: 'top-right' } });
    expect(c.get().messages.corner).toBe('top-right');
    expect(createSettingsController({ localStorage: ls }).get().messages.corner).toBe('top-right');
  });

  it('merges with what was saved before, rather than replacing it', () => {
    const ls = makeLocalStorageStub();
    const c = createSettingsController({ localStorage: ls });
    c.saveUserSettings({ locomotion: { forceFlyToggle: true } });
    c.saveUserSettings({ messages: { corner: 'top-left' } });
    const next = createSettingsController({ localStorage: ls }).get();
    expect(next.locomotion.forceFlyToggle).toBe(true);
    expect(next.messages.corner).toBe('top-left');
  });

  it('an embedder override of the same setting still wins', () => {
    const ls = makeLocalStorageStub();
    const c = createSettingsController({ localStorage: ls, embedderSettings: { messages: { corner: 'bottom-right' } } });
    c.saveUserSettings({ messages: { corner: 'top-left' } });
    expect(c.get().messages.corner).toBe('bottom-right');
  });

  it('with no storage it still applies for this visit, and never throws', () => {
    const c = createSettingsController();
    c.saveUserSettings({ messages: { corner: 'top-right' } });
    expect(c.get().messages.corner).toBe('top-right');
  });
});

describe('9 - device defaults sit under a person and an embedder (#422)', () => {
  it('a phone starts with chat at the top; a saved choice and an embedder both beat it', () => {
    const phone = { messages: { corner: 'top-left' as const } };
    expect(createSettingsController({ deviceDefaults: phone }).get().messages.corner).toBe('top-left');
    const ls = makeLocalStorageStub();
    createSettingsController({ localStorage: ls }).saveUserSettings({ messages: { corner: 'bottom-right' } });
    expect(createSettingsController({ localStorage: ls, deviceDefaults: phone }).get().messages.corner).toBe('bottom-right');
    expect(
      createSettingsController({ deviceDefaults: phone, embedderSettings: { messages: { corner: 'top-right' } } }).get().messages.corner,
    ).toBe('top-right');
  });
});

describe('10 - look speed, a visitor setting (#425 test 5)', () => {
  it('defaults to 1', () => {
    expect(createSettingsController().get().locomotion.lookSpeed).toBe(1);
  });
});

describe('6 - network: the ICE servers a deployment supplies', () => {
  it('defaults to none and merges default < user < embedder', () => {
    expect(DEFAULT_SHELL_SETTINGS.network).toEqual({ iceServers: [] });
    expect(mergeShellSettings({ network: { iceServers: ['stun:a.example:3478'] } }).network.iceServers).toEqual(['stun:a.example:3478']);
    expect(
      mergeShellSettings({ network: { iceServers: ['stun:a.example:3478'] } }, { network: { iceServers: ['turn:u:p@r.example:3478'] } })
        .network.iceServers,
    ).toEqual(['turn:u:p@r.example:3478']);
    expect(mergeShellSettings({ network: { iceServers: ['stun:a.example:3478'] } }, { locomotion: { lookSpeed: 2 } }).network.iceServers).toEqual([
      'stun:a.example:3478',
    ]);
  });
});
