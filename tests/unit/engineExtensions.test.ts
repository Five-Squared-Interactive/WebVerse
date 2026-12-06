// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The engine methods the client's Babylon features stand on exist on the
 * REAL engine classes once the shader manifest is imported. Babylon installs
 * them as side-effect "engine extensions"; a class such as DynamicTexture is
 * now a pure module that imports none of them, and the unit suite's NullEngine
 * carries its own copies, so a missing import shows only in a browser, as a
 * label that cannot draw. This test asks the WebGL and WebGPU prototypes
 * directly.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { loadWebGPUShaders } from '../../src/engine/shaderImports';
import { Engine } from '@babylonjs/core/Engines/engine';
import { ThinEngine } from '@babylonjs/core/Engines/thinEngine';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine';

/** What the client uses, and the engine method each one calls. */
const NEEDED: Array<[feature: string, method: string]> = [
  ['DynamicTexture (name labels, text, the VR messages board)', 'createDynamicTexture'],
  ['DynamicTexture update', 'updateDynamicTexture'],
  ['RawCubeTexture (the neutral environment, the equirect cube)', 'createRawCubeTexture'],
  ['RawCubeTexture update', 'updateRawCubeTexture'],
  ['RawTexture (lookup tables)', 'createRawTexture'],
  ['RenderTargetTexture (shadow maps, water, planet passes)', 'createRenderTargetTexture'],
  ['ReflectionProbe / room reflections', 'createRenderTargetCubeTexture'],
];

// The WebGPU family's methods arrive with the WebGPU shader load the boot
// awaits before it makes a WebGPUEngine; the test performs the same load.
beforeAll(() => loadWebGPUShaders());

describe.each([
  ['Engine (WebGL)', Engine.prototype as unknown as Record<string, unknown>],
  ['ThinEngine', ThinEngine.prototype as unknown as Record<string, unknown>],
  ['WebGPUEngine', WebGPUEngine.prototype as unknown as Record<string, unknown>],
])('%s carries the methods the client relies on', (_name, proto) => {
  it.each(NEEDED)('%s → engine.%s', (_feature, method) => {
    expect(typeof proto[method], method).toBe('function');
  });
});
