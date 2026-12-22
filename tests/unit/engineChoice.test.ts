// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS, engineBootLogLine, webgl2EngineOptions, webgpuEngineOptions } from '../../src/engine/engineChoice';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');

/** Every source file under src, with its text. */
function sources(dir = src): Array<{ file: string; text: string }> {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') ? [{ file: relative(src, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') }] : [];
  });
}

/** Each place `pattern` is found in the sources: the file and the line it is on. */
function found(pattern: RegExp): string[] {
  return sources().flatMap(({ file, text }) =>
    text
      .split('\n')
      .filter((line) => pattern.test(line) && !/^\s*(\/\/|\*)/.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );
}

describe('engine path log-line contract (NFR3)', () => {
  it('boot log line contract is stable (asserted by the e2e smoke)', () => {
    expect(engineBootLogLine('webgpu')).toBe('[webverse] engine: webgpu');
    expect(engineBootLogLine('webgl2')).toBe('[webverse] engine: webgl2');
  });
});

describe('every engine keeps matrices in doubles, and every world is drawn about the eye', () => {
  it('asks it of the WebGPU engine, profiling or not, and of the WebGL2 engine', () => {
    expect(ENGINE_PRECISION_OPTIONS).toEqual({ useHighPrecisionMatrix: true });
    expect(webgpuEngineOptions(false).useHighPrecisionMatrix).toBe(true);
    expect(webgpuEngineOptions(true).useHighPrecisionMatrix).toBe(true);
    expect(webgl2EngineOptions().useHighPrecisionMatrix).toBe(true);
  });

  it('makes an engine in two places only, each with those options: WebGPU, and WebGL2 for the fallback and a page loaded again for VR', () => {
    // The first engine on a page fixes how matrices are stored: one made without the option would fix it wrongly.
    expect(found(/new\s+\w*Engine\(/)).toEqual([
      'engine/bootstrap.ts: const engine = new WebGPUEngine(canvas, webgpuEngineOptions(opts.gpuTiming === true));',
      'engine/bootstrap.ts: const engine = new Engine(canvas, true, webgl2EngineOptions());',
    ]);
    // The page loaded again for VR goes down the WebGL2 path of the same function, not through an engine of its own.
    expect(readFileSync(join(src, 'engine/bootstrap.ts'), 'utf8')).toMatch(/if \(!opts\.webgl2 && nav\.gpu/);
  });

  it("makes a world's scene drawn about the eye, in the one place a world's scene is made", () => {
    expect(WORLD_SCENE_OPTIONS).toEqual({ useFloatingOrigin: true });
    expect(found(/new Scene\(/).filter((l) => !/^scene\/(testScene|groundingFixtures)\.ts/.test(l))).toEqual([
      'scene/worldSession.ts: const scene = new Scene(engine, options.floatingOrigin === false ? {} : { ...WORLD_SCENE_OPTIONS });',
    ]);
  });
});
