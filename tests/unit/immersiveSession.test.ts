// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the immersive-vr session WIRING
// (src/xr/immersiveSession.ts), driven against a FAKE WebXR helper — no real
// Babylon WebXR runs in node (the core is Babylon-free / structural). Proves
// enter requests immersive-vr + local-floor and re-bases at the FEET, exit
// restores + reports exit feet, the state observable drives presenting, and
// dispose ends the session idempotently (exit-on-navigation teardown).
import { describe, expect, it, vi } from 'vitest';
import {
  wireImmersiveSession,
  type XrHelperLike,
} from '../../src/xr/immersiveSession';
import type { XrSessionOptions } from '../../src/xr/xrTypes';

const IN_XR = 2;
const NOT_IN_XR = 3;

class FakeObservable<T> {
  cbs: Array<(v: T) => void> = [];
  once: Array<(v: T) => void> = [];
  add(cb: (v: T) => void): unknown {
    this.cbs.push(cb);
    return {};
  }
  addOnce(cb: (v: T) => void): unknown {
    this.once.push(cb);
    return {};
  }
  removeCallback(cb: (v: T) => void): unknown {
    this.cbs = this.cbs.filter((c) => c !== cb);
    return {};
  }
  fire(v: T): void {
    for (const c of [...this.cbs]) c(v);
    const once = this.once;
    this.once = [];
    for (const c of once) c(v);
  }
}

function makeHelper(overrides: Partial<XrHelperLike> = {}) {
  const positionSet = vi.fn();
  const onStateChangedObservable = new FakeObservable<number>();
  const onInitialXRPoseSetObservable = new FakeObservable<unknown>();
  const helper = {
    state: NOT_IN_XR,
    camera: {
      position: { set: positionSet },
      globalPosition: { x: 10, y: 5, z: 20 },
      // The head's world rotation: a yaw of π/2 (facing +X).
      absoluteRotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
    },
    onStateChangedObservable,
    onInitialXRPoseSetObservable,
    enterXRAsync: vi.fn(async (mode: string, ref: string) => {
      helper.enterArgs = [mode, ref];
      // Babylon fires the initial-pose observable during entry, then IN_XR.
      onInitialXRPoseSetObservable.fire(helper.camera);
      helper.state = IN_XR;
      onStateChangedObservable.fire(IN_XR);
      return {};
    }),
    exitXRAsync: vi.fn(async () => {
      helper.state = NOT_IN_XR;
      onStateChangedObservable.fire(NOT_IN_XR);
    }),
    dispose: vi.fn(() => {
      helper.disposed = true;
    }),
    disposed: false,
    enterArgs: undefined as [string, string] | undefined,
    ...overrides,
  };
  return { helper, positionSet, onStateChangedObservable, onInitialXRPoseSetObservable };
}

function makeOptions() {
  const onEntered = vi.fn();
  const onExited = vi.fn();
  const options: XrSessionOptions = {
    scene: {},
    getFeetPosition: () => ({ x: 1, y: 2, z: 3 }),
    onEntered,
    onExited,
  };
  return { options, onEntered, onExited };
}

describe('wireImmersiveSession — enter (FR16, D-Position)', () => {
  it('requests immersive-vr + local-floor and re-bases the XR camera at the FEET', async () => {
    const { helper, positionSet } = makeHelper();
    const { options, onEntered } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);

    await c.enter();

    expect(helper.enterXRAsync).toHaveBeenCalledWith('immersive-vr', 'local-floor');
    // Re-based at feet (1,2,3) — NOT the eye; local-floor adds head height after.
    expect(positionSet).toHaveBeenCalledWith(1, 2, 3);
    expect(onEntered).toHaveBeenCalledOnce();
    expect(c.isPresenting()).toBe(true);
  });

  it('is a no-op when already presenting', async () => {
    const { helper } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    await c.enter();
    await c.enter();
    expect(helper.enterXRAsync).toHaveBeenCalledOnce();
  });

  it('propagates a no-device rejection without entering (headless has no HMD)', async () => {
    const { helper, positionSet } = makeHelper({
      enterXRAsync: vi.fn(() => Promise.reject(new Error('no xr device'))),
    });
    const { options, onEntered } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);

    await expect(c.enter()).rejects.toThrow('no xr device');
    expect(onEntered).not.toHaveBeenCalled();
    expect(positionSet).not.toHaveBeenCalled();
    expect(c.isPresenting()).toBe(false);
  });
});

describe('wireImmersiveSession — exit + state (FR16 seamless return)', () => {
  it('exits, restores flat-screen, and reports exit feet (camera XZ + entry feet Y)', async () => {
    const { helper } = makeHelper();
    const { options, onExited } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);

    await c.enter();
    await c.exit();

    expect(helper.exitXRAsync).toHaveBeenCalledOnce();
    // Horizontal from the XR camera globalPosition (10,_,20); vertical pinned
    // to the entry feet Y (2) — the desktop controller re-grounds via its probe.
    expect(onExited).toHaveBeenCalledWith({ x: 10, y: 2, z: 20 });
    expect(c.isPresenting()).toBe(false);
  });

  it('is a no-op when not presenting', async () => {
    const { helper } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    await c.exit();
    expect(helper.exitXRAsync).not.toHaveBeenCalled();
  });

  it('drives onStateChange listeners for the button label', async () => {
    const { helper } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    const seen: boolean[] = [];
    c.onStateChange((p) => seen.push(p));

    await c.enter();
    await c.exit();

    expect(seen).toContain(true);
    expect(seen[seen.length - 1]).toBe(false);
  });

  it('onStateChange returns an unsubscribe that stops notifications', async () => {
    const { helper } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    const seen: boolean[] = [];
    const off = c.onStateChange((p) => seen.push(p));
    off();
    await c.enter();
    expect(seen).toEqual([]);
  });
});

describe('wireImmersiveSession — exit ordering vs a disposing state-observer (main.ts seam)', () => {
  // main.ts registers an onStateChange listener that DISPOSES the controller
  // the moment presenting goes false (to release the session on a headset-/
  // system-initiated exit). On a button-initiated exit, Babylon's exitXRAsync
  // fires that same NOT_IN_XR transition DURING the await — so the position
  // restore (onExited reading helper.camera.globalPosition) must complete
  // against a LIVE helper, not one the listener already disposed.
  it('reports exit feet from a LIVE helper even when a listener disposes on state-false', async () => {
    const { helper } = makeHelper();
    const { options, onExited } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);
    // Mimic main.ts: tear down the controller as soon as presenting is false.
    c.onStateChange((p) => {
      if (!p) c.dispose();
    });
    await c.enter();

    let disposedWhenPositionRead: boolean | undefined;
    const gp = helper.camera.globalPosition;
    Object.defineProperty(helper.camera, 'globalPosition', {
      configurable: true,
      get() {
        disposedWhenPositionRead = helper.disposed;
        return gp;
      },
    });

    await c.exit();

    // onExited must fire exactly once, and the camera it read must NOT have been
    // disposed by the listener first (no use-after-dispose).
    expect(onExited).toHaveBeenCalledOnce();
    expect(onExited).toHaveBeenCalledWith({ x: 10, y: 2, z: 20 });
    expect(disposedWhenPositionRead).toBe(false);
  });

  it('fires onExited on a headset-/system-initiated exit (spontaneous NOT_IN_XR)', async () => {
    const { helper, onStateChangedObservable } = makeHelper();
    const { options, onExited } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);
    await c.enter();
    expect(c.isPresenting()).toBe(true);

    // The browser/headset ends the session (no Exit-VR button press) → Babylon
    // transitions state to NOT_IN_XR spontaneously. The desktop controller must
    // still be handed back its feet (seamless return), exactly once.
    onStateChangedObservable.fire(NOT_IN_XR);

    expect(c.isPresenting()).toBe(false);
    expect(onExited).toHaveBeenCalledOnce();
    expect(onExited).toHaveBeenCalledWith({ x: 10, y: 2, z: 20 });
  });
});

describe('wireImmersiveSession — tick (Story 5.2 VR locomotion driver)', () => {
  it('drives the injected locomotion driver ONLY while presenting', async () => {
    const { helper } = makeHelper();
    const driver = vi.fn();
    const c = wireImmersiveSession(
      helper as unknown as XrHelperLike,
      makeOptions().options,
      IN_XR,
      driver,
    );
    // Before enter — not presenting → no drive.
    c.tick(16);
    expect(driver).not.toHaveBeenCalled();

    await c.enter();
    c.tick(16);
    expect(driver).toHaveBeenCalledWith(16);

    // After exit — not presenting → no further drive.
    await c.exit();
    driver.mockClear();
    c.tick(16);
    expect(driver).not.toHaveBeenCalled();
  });

  it('is a safe no-op when no driver is injected (Story 5.1 controllers)', async () => {
    const { helper } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    await c.enter();
    expect(() => c.tick(16)).not.toThrow();
  });

  it('does not drive after dispose', async () => {
    const { helper } = makeHelper();
    const driver = vi.fn();
    const c = wireImmersiveSession(
      helper as unknown as XrHelperLike,
      makeOptions().options,
      IN_XR,
      driver,
    );
    await c.enter();
    c.dispose();
    driver.mockClear();
    c.tick(16);
    expect(driver).not.toHaveBeenCalled();
  });
});

describe('wireImmersiveSession — dispose (FR10 exit-on-nav teardown)', () => {
  it('ends the session via helper.dispose() and is idempotent', async () => {
    const { helper, onStateChangedObservable } = makeHelper();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, makeOptions().options, IN_XR);
    await c.enter();

    c.dispose();
    expect(helper.dispose).toHaveBeenCalledOnce();
    // The state observer is removed (no leaked callback across a world swap).
    expect(onStateChangedObservable.cbs.length).toBe(0);

    c.dispose();
    expect(helper.dispose).toHaveBeenCalledOnce();
  });
});

// What the others see of a VR visitor: the head, not the feet the
// desktop controller last had. `headPose` is the XR camera's world position
// and its yaw (about +Y, 0 facing +Z), and only while presenting.
describe('wireImmersiveSession — headPose (#426 test 2)', () => {
  it('null until presenting, then the camera position and its yaw', async () => {
    const { helper } = makeHelper();
    const { options } = makeOptions();
    const c = wireImmersiveSession(helper as unknown as XrHelperLike, options, IN_XR);
    expect(c.headPose()).toBeNull();
    await c.enter();
    const pose = c.headPose()!;
    expect(pose.position).toEqual({ x: 10, y: 5, z: 20 });
    expect(pose.yaw).toBeCloseTo(Math.PI / 2, 6);
    await c.exit();
    expect(c.headPose()).toBeNull();
  });
});
