// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * VR in published worlds. The VR wiring (the Enter VR button, the support
 * probe, the enter handler, exit on a world change, the per-frame VR tick)
 * is needed by both the full app (main.ts) and self-boot, which every
 * published world boots through. `mountVrEntry` is that wiring once, for
 * both boots. Babylon-free: the chunk is a fake here, as in
 * the other XR unit suites.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountVrEntry, type VrEntryDeps } from '../../src/xr/vrEntry';
import type { ImmersiveSessionController, XrSessionOptions } from '../../src/xr/xrTypes';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const state = (): string | null =>
  document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ?? null;

function fakeController() {
  let presenting = false;
  const listeners = new Set<(p: boolean) => void>();
  let options: XrSessionOptions | undefined;
  const c: ImmersiveSessionController & { ticks: number[]; disposed: boolean; end(): void } = {
    ticks: [],
    disposed: false,
    isPresenting: () => presenting,
    tick(dt) {
      c.ticks.push(dt);
    },
    async enter() {
      presenting = true;
      options!.onEntered();
      for (const l of listeners) l(true);
    },
    async exit() {
      c.end();
    },
    onStateChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    headPose: () => (presenting ? { position: { x: 1, y: 1.6, z: 2 }, yaw: 0.5 } : null),
    dispose() {
      c.disposed = true;
      presenting = false;
    },
    end() {
      presenting = false;
      options!.onExited({ x: 3, y: 0, z: 4 });
      for (const l of listeners) l(false);
    },
  };
  return { c, bind: (o: XrSessionOptions) => (options = o), options: () => options! };
}

function setup(over: Partial<VrEntryDeps> = {}) {
  const fc = fakeController();
  const created = vi.fn(async (o: XrSessionOptions) => {
    fc.bind(o);
    return fc.c;
  });
  let loaded = true;
  const scene = { id: 'scene-1' };
  const teleported: number[][] = [];
  const deps: VrEntryDeps = {
    doc: document,
    engineKind: 'webgl2',
    supported: async () => true,
    loader: async () => ({ createImmersiveSession: created }),
    session: {
      state: () => ({ loaded }),
      active: () => ({ scene }),
      worldControlFlags: () => ({ turnLocomotion: 'smooth' }),
      pressDoesSomething: () => true,
      portals: () => [],
      walkableMeshes: () => [],
      pickEntityAlongRay: vi.fn(() => 'entity-1'),
      dispatchEntityClick: vi.fn(),
    },
    feet: () => ({ x: 0, y: 0, z: 0 }),
    teleportFeet: (x, y, z) => void teleported.push([x, y, z]),
    stepFeet: (dx, dz) => ({ x: dx, y: 0, z: dz }),
    navigate: vi.fn(),
    createPointerAffordance: () => ({ update: () => undefined, dispose: () => undefined }) as never,
    log: { warn: vi.fn() },
    ...over,
  };
  const vr = mountVrEntry(deps);
  return { vr, fc, created, teleported, setLoaded: (l: boolean) => (loaded = l), deps };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('mountVrEntry — the Enter VR button, for both boots (#426 test 1)', () => {
  it('ready only with WebXR, WebGL2 and a loaded world', async () => {
    const { vr } = setup();
    await flush();
    expect(state()).not.toBe('ready');
    vr.worldLoaded(true);
    expect(state()).toBe('ready');
  });

  it('hidden without WebXR, and on a non-WebGL2 engine', async () => {
    setup({ supported: async () => false }).vr.worldLoaded(true);
    await flush();
    expect(state()).toBe('hidden');
    document.body.innerHTML = '';
    setup({ engineKind: 'webgpu' }).vr.worldLoaded(true);
    await flush();
    expect(state()).toBe('hidden');
  });

  it('on WebGPU, where the page can load again in WebGL2, the button is offered, and its press loads again and starts nothing', async () => {
    const reloadForVr = vi.fn();
    const { vr, created } = setup({ engineKind: 'webgpu', reloadForVr });
    await flush();
    vr.worldLoaded(true);
    expect(state()).toBe('ready');
    await vr.enter();
    expect(reloadForVr).toHaveBeenCalledTimes(1);
    expect(created).not.toHaveBeenCalled();
  });

  it('on WebGPU the button a visitor sees is enabled once a world is in, and a real click on it loads again', async () => {
    const reloadForVr = vi.fn();
    const { vr } = setup({ engineKind: 'webgpu', reloadForVr });
    await flush();
    const button = document.getElementById('webverse-xr-enter') as HTMLButtonElement;
    // With no world in there is nothing to enter: the button is there and off, on any engine.
    expect(button.disabled).toBe(true);
    vr.worldLoaded(true);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('false');
    button.click();
    await flush();
    expect(reloadForVr).toHaveBeenCalledTimes(1);
  });

  it("Enter loads the chunk, wires the session to the world, and presents", async () => {
    const { vr, created } = setup();
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    expect(created).toHaveBeenCalledTimes(1);
    const o = created.mock.calls[0]![0];
    expect(o.scene).toEqual({ id: 'scene-1' });
    expect(o.getControlFlags?.()).toEqual({ turnLocomotion: 'smooth' });
    expect(vr.isPresenting()).toBe(true);
    expect(state()).toBe('presenting');
  });

  it('Enter wires the entity pick and click seams, so a VR trigger presses what a mouse click presses', async () => {
    const { vr, created, deps } = setup();
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    const o = created.mock.calls[0]![0];
    const ray = { id: 'ray' };
    expect(o.pickEntityAlongRay?.(ray)).toBe('entity-1');
    expect(deps.session.pickEntityAlongRay).toHaveBeenCalledWith(ray);
    o.clickEntity?.('entity-1');
    expect(deps.session.dispatchEntityClick).toHaveBeenCalledWith('entity-1');
  });

  it('while presenting the VR tick runs instead of the desktop one', async () => {
    const { vr, fc } = setup();
    await flush();
    vr.worldLoaded(true);
    expect(vr.tick(16)).toBe(false);
    await vr.enter();
    expect(vr.tick(16)).toBe(true);
    expect(fc.c.ticks).toEqual([16]);
  });

  it('the head pose is the session\'s while presenting, and null otherwise', async () => {
    const { vr } = setup();
    await flush();
    vr.worldLoaded(true);
    expect(vr.headPose()).toBeNull();
    await vr.enter();
    expect(vr.headPose()).toEqual({ position: { x: 1, y: 1.6, z: 2 }, yaw: 0.5 });
  });

  it('leaving the world ends the session', async () => {
    const { vr, fc } = setup();
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    vr.worldLoaded(false);
    expect(fc.c.disposed).toBe(true);
    expect(vr.isPresenting()).toBe(false);
  });

  it('a headset-started exit hands the feet back and releases the session', async () => {
    const { vr, fc, teleported } = setup();
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    fc.c.end();
    expect(teleported).toEqual([[3, 0, 4]]);
    expect(fc.c.disposed).toBe(true);
    expect(state()).toBe('ready');
  });

  it('a failed enter warns and leaves the flat view as it was', async () => {
    const { vr, deps } = setup({ loader: async () => Promise.reject(new Error('no device')) });
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    expect(deps.log.warn).toHaveBeenCalled();
    expect(vr.isPresenting()).toBe(false);
    expect(state()).toBe('ready');
  });

  it('dispose removes the button', async () => {
    const { vr } = setup();
    await flush();
    vr.dispose();
    expect(document.getElementById('webverse-xr-enter')).toBeNull();
  });
});

// The headset panel rides the VR session: made on Enter, fed
// the current lines each VR tick, gone when the session ends.
describe('mountVrEntry — the headset messages panel (#429)', () => {
  function withHud() {
    const shown: string[][] = [];
    let disposed = 0;
    let lines = ['Bo joined'];
    const hud = { show: (l: string[]) => void shown.push([...l]), dispose: () => void (disposed += 1) };
    const create = vi.fn(() => hud);
    const s = setup({ messagesHud: { lines: () => lines, create } });
    return { ...s, shown, create, disposed: () => disposed, setLines: (l: string[]) => (lines = l) };
  }

  it('Enter makes it; each VR tick shows the current lines', async () => {
    const { vr, create, shown, setLines } = withHud();
    await flush();
    vr.worldLoaded(true);
    await vr.enter();
    expect(create).toHaveBeenCalledWith({ id: 'scene-1' });
    vr.tick(16);
    setLines(['Bo joined', 'Bo: hi']);
    vr.tick(16);
    expect(shown).toEqual([['Bo joined'], ['Bo joined', 'Bo: hi']]);
  });

  it('leaving the world, or the headset ending the session, disposes it', async () => {
    const a = withHud();
    await flush();
    a.vr.worldLoaded(true);
    await a.vr.enter();
    a.vr.worldLoaded(false);
    expect(a.disposed()).toBe(1);
    document.body.innerHTML = '';
    const b = withHud();
    await flush();
    b.vr.worldLoaded(true);
    await b.vr.enter();
    b.fc.c.end();
    expect(b.disposed()).toBe(1);
  });

  it('flat (not presenting), it is never made', async () => {
    const { vr, create } = withHud();
    await flush();
    vr.worldLoaded(true);
    vr.tick(16);
    expect(create).not.toHaveBeenCalled();
  });
});
