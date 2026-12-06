// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit: the GPU profile's pass timer names each pass for the pass itself.
// A WebGPU device, a command encoder and an engine are faked as plain
// objects: the encoder records each descriptor it is handed, and the
// timestamps read back are fixed, so the test sees which name each pass's
// time lands under.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPassTimer, passName } from '../../src/debug/gpuProfile';

type Descriptor = { label?: string; timestampWrites?: { beginningOfPassWriteIndex: number; endOfPassWriteIndex: number } };

let restoreEncoder: (() => void) | undefined;

/** A fake engine whose frame draws the passes `frame` begins, with the given time for each, in ms, in the order they begin. */
function fakeEngine(passMs: number[]) {
  const timestamps = new BigUint64Array(512);
  let at = 1_000n;
  passMs.forEach((ms, i) => {
    timestamps[2 * i] = at;
    at += BigInt(Math.round(ms * 1e6));
    timestamps[2 * i + 1] = at;
    at += 1_000n;
  });
  const begun: Descriptor[] = [];
  class Encoder {
    beginRenderPass(d: Descriptor) {
      begun.push(d);
      return {};
    }
    beginComputePass(d?: Descriptor) {
      begun.push(d ?? {});
      return {};
    }
  }
  const g = globalThis as { GPUCommandEncoder?: unknown };
  const previous = g.GPUCommandEncoder;
  g.GPUCommandEncoder = Encoder;
  restoreEncoder = () => {
    g.GPUCommandEncoder = previous;
  };
  let endFrame: (() => void) | undefined;
  const engine = {
    _device: {
      features: { has: (name: string) => name === 'timestamp-query' },
      createQuerySet: () => ({ destroy() {} }),
      createBuffer: () => ({
        mapAsync: async () => {},
        getMappedRange: () => timestamps.buffer.slice(0),
        unmap() {},
        destroy() {},
      }),
      createCommandEncoder: () => ({ resolveQuerySet() {}, copyBufferToBuffer() {}, finish: () => ({}) }),
      queue: { submit() {} },
    },
    // As Babylon does: a render target's pass begins here, and ending the pass before it may make that target's
    // mipmaps first, each level a pass of its own that the texture manager begins by another route.
    _startRenderTargetRenderPass(wrapper: { label?: string }) {
      new Encoder().beginRenderPass({ label: 'BabylonWebGPUDevice0_generateMipmaps_rgba16float_faceIndex0_level1' });
      new Encoder().beginRenderPass({ label: `[3|1] - ${wrapper.label ?? 'RTT'} - RenderPass` });
    },
    _startMainRenderPass() {
      new Encoder().beginRenderPass({ label: '[3|2] - MainRenderPass' });
    },
    onEndFrameObservable: {
      add(fn: () => void) {
        endFrame = fn;
        return fn;
      },
      remove() {},
    },
  };
  return { engine, begun, endFrame: () => endFrame?.() };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the pass timer names each pass for the pass being drawn', () => {
  beforeEach(() => {
    restoreEncoder = undefined;
  });
  afterEach(() => restoreEncoder?.());

  it('gives two passes begun by different routes each their own name and time', async () => {
    // The mipmap pass 1 ms, the highlights pass 5 ms, the main pass 0.5 ms.
    const fake = fakeEngine([1, 5, 0.5]);
    const timer = createPassTimer(fake.engine as never);
    expect(timer).not.toBeNull();
    timer!.start();
    // Babylon calls these through the engine, so the timer sees them as the page would.
    (fake.engine as { _startRenderTargetRenderPass(w: { label?: string }): void })._startRenderTargetRenderPass({ label: 'PostProcessRTT-highlights' });
    (fake.engine as { _startMainRenderPass(): void })._startMainRenderPass();
    fake.endFrame();
    await flush();
    const s = timer!.stop();
    timer!.dispose();
    expect(fake.begun.map((d) => d.timestampWrites?.beginningOfPassWriteIndex)).toEqual([0, 2, 4]);
    expect(Object.keys(s.passMs).sort()).toEqual(['PostProcessRTT-highlights', 'main', 'mipmaps']);
    expect(s.passMs['mipmaps']![0]).toBeCloseTo(1);
    expect(s.passMs['PostProcessRTT-highlights']![0]).toBeCloseTo(5);
    expect(s.passMs['main']![0]).toBeCloseTo(0.5);
    expect(s.frameMs[0]).toBeCloseTo(6.5);
  });

  it('names a pass with no label of its own as the kind of pass it is', async () => {
    const fake = fakeEngine([2, 3]);
    const timer = createPassTimer(fake.engine as never)!;
    timer.start();
    const Encoder = (globalThis as unknown as { GPUCommandEncoder: new () => { beginRenderPass(d: Descriptor): unknown; beginComputePass(d?: Descriptor): unknown } }).GPUCommandEncoder;
    new Encoder().beginRenderPass({});
    new Encoder().beginComputePass();
    fake.endFrame();
    await flush();
    const s = timer.stop();
    timer.dispose();
    expect(s.passMs['other render pass']![0]).toBeCloseTo(2);
    expect(s.passMs['compute']![0]).toBeCloseTo(3);
  });
});

describe('a pass name from the label Babylon gives the pass', () => {
  it('a render target pass is named for its target', () => {
    expect(passName('[120|4] - PostProcessRTT-horizontal blur - RenderPass', 'x')).toBe('PostProcessRTT-horizontal blur');
    expect(passName('[7|0] - defaultLightingKey_CSMShadowMap - RenderPass', 'x')).toBe('defaultLightingKey_CSMShadowMap');
    expect(passName('[7|1] - RTT - RenderPass', 'x')).toBe('RTT');
  });
  it('the main pass is main', () => {
    expect(passName('[120|9] - MainRenderPass', 'x')).toBe('main');
  });
  it('the texture manager’s passes are named for what they do, every level and face as one', () => {
    expect(passName('BabylonWebGPUDevice0_generateMipmaps_rgba16float_faceIndex0_level1', 'x')).toBe('mipmaps');
    expect(passName('BabylonWebGPUDevice3_generateMipmaps_rgba8unorm_faceIndex5_level4', 'x')).toBe('mipmaps');
    expect(passName('BabylonWebGPUDevice0_copyVideoToTexture_rgba8unorm_InvertY', 'x')).toBe('copyVideoToTexture');
    expect(passName('BabylonWebGPUDevice0_resolveMSAADepthTexture_depth', 'x')).toBe('resolveMSAADepthTexture');
  });
  it('anything else keeps its label, and no label takes the fallback', () => {
    expect(passName('my pass', 'x')).toBe('my pass');
    expect(passName(undefined, 'compute')).toBe('compute');
    expect(passName('', 'other render pass')).toBe('other render pass');
  });
});
