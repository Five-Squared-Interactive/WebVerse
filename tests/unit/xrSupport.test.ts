// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the WebXR support probe + entry-policy
// gate (src/xr/xrSupport.ts). The probe is Babylon-free and never loads the
// code-split chunk; the gate encodes the WebGPU x WebXR constraint.
// No real WebXR device is involved — navigator.xr is a
// plain mock.
import { describe, expect, it } from 'vitest';
import { isImmersiveVrSupported, xrEntryAvailable } from '../../src/xr/xrSupport';

function nav(isSessionSupported?: unknown): { xr?: { isSessionSupported?: unknown } } {
  if (isSessionSupported === undefined) return {};
  return { xr: { isSessionSupported } };
}

describe('isImmersiveVrSupported (FR16 — cheap, Babylon-free, never throws)', () => {
  it('resolves false when navigator.xr is absent', async () => {
    await expect(isImmersiveVrSupported(nav() as never)).resolves.toBe(false);
  });

  it('resolves false when isSessionSupported is absent', async () => {
    await expect(isImmersiveVrSupported({ xr: {} } as never)).resolves.toBe(false);
  });

  it('resolves false when the browser reports immersive-vr unsupported', async () => {
    await expect(
      isImmersiveVrSupported(nav(() => Promise.resolve(false)) as never),
    ).resolves.toBe(false);
  });

  it('resolves true only on a genuine true', async () => {
    let asked: string | undefined;
    const supported = await isImmersiveVrSupported(
      nav((mode: string) => {
        asked = mode;
        return Promise.resolve(true);
      }) as never,
    );
    expect(supported).toBe(true);
    expect(asked).toBe('immersive-vr');
  });

  it('resolves false (never throws) when the probe rejects (e.g. insecure context)', async () => {
    await expect(
      isImmersiveVrSupported(nav(() => Promise.reject(new Error('insecure'))) as never),
    ).resolves.toBe(false);
  });

  it('resolves false (never throws) when the probe throws synchronously', async () => {
    await expect(
      isImmersiveVrSupported(
        nav(() => {
          throw new Error('boom');
        }) as never,
      ),
    ).resolves.toBe(false);
  });
});

describe('xrEntryAvailable (D-EngineConstraint — WebGPU x WebXR gate, NFR8)', () => {
  it('is available only on the WebGL2 engine when supported', () => {
    expect(xrEntryAvailable('webgl2', true)).toBe(true);
  });

  it('is NOT available on the WebGPU engine even when immersive-vr is supported', () => {
    // Babylon 9.15 presents WebXR only via XRWebGLLayer over a WebGL context;
    // a WebGPU session never offers VR (flat-screen never downgraded).
    expect(xrEntryAvailable('webgpu', true)).toBe(false);
  });

  it('is NOT available when immersive-vr is unsupported, on any engine', () => {
    expect(xrEntryAvailable('webgl2', false)).toBe(false);
    expect(xrEntryAvailable('webgpu', false)).toBe(false);
  });
});
