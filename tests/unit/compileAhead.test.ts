// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A mesh that streams in is drawn once the GPU has built what it is drawn
 * with, and not before: a pipeline it needs that is not built yet is built
 * in the background (`createRenderPipelineAsync`), with the exact state the
 * draw asked for, and the mesh is left out of the frames until it is ready.
 * Building it on the spot (`createRenderPipeline`) stalls the GPU for a
 * whole frame, 100 to 400 ms on the first visit. Every other draw is as
 * before.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { compileAhead, installCompileAhead, pipelineWaiting } from '../../src/engine/compileAhead';

/** A pipeline cache shaped as Babylon's WebGPU one: a node per state, holding its pipeline once built. */
const fakeCache = () => {
  const nodes = new Map<string, { pipeline: unknown }>();
  const syncBuilds: unknown[] = [];
  const asyncBuilds: { descriptor: unknown; resolve: (p: unknown) => void; reject: (e: unknown) => void }[] = [];
  class Cache {
    static _GetTopology(fillMode: number) {
      return fillMode === 0 ? 'triangle-list' : 'other';
    }
    disabled = false;
    _parameter: { token: { pipeline: unknown } | undefined; pipeline: unknown } = { token: undefined, pipeline: null };
    state = 'opaque';
    _device = {
      createRenderPipeline: (d: unknown) => {
        syncBuilds.push(d);
        return { built: d };
      },
      createRenderPipelineAsync: (d: unknown) =>
        new Promise((resolve, reject) => asyncBuilds.push({ descriptor: d, resolve, reject })),
    };
    _lookupRenderPipeline(fillMode: number, effect: { id: string }, sampleCount: number, textureState: number) {
      const key = `${effect.id}|${this.state}|${fillMode}|${sampleCount}|${textureState}`;
      let node = nodes.get(key);
      if (!node) nodes.set(key, (node = { pipeline: null }));
      this._parameter.token = node;
      this._parameter.pipeline = node.pipeline;
      return node.pipeline;
    }
    _buildRenderPipelineDescriptor(effect: { id: string }, topology: string, sampleCount: number) {
      return { effect: effect.id, state: this.state, topology, sampleCount };
    }
    _setRenderPipeline(param: { token: { pipeline: unknown }; pipeline: unknown }) {
      param.token.pipeline = param.pipeline;
    }
    _createRenderPipeline(effect: { id: string }, topology: string, sampleCount: number) {
      return this._device.createRenderPipeline(this._buildRenderPipelineDescriptor(effect, topology, sampleCount));
    }
    getRenderPipeline(fillMode: number, effect: { id: string }, sampleCount: number, textureState = 0) {
      sampleCount = sampleCount > 1 ? 4 : 1;
      const cached = this._lookupRenderPipeline(fillMode, effect, sampleCount, textureState);
      if (cached) return cached;
      this._parameter.pipeline = this._createRenderPipeline(effect, Cache._GetTopology(fillMode), sampleCount);
      this._setRenderPipeline(this._parameter as { token: { pipeline: unknown }; pipeline: unknown });
      return this._parameter.pipeline;
    }
  }
  return { cache: new Cache(), syncBuilds, asyncBuilds };
};

const setup = () => {
  const c = fakeCache();
  const drawn: { mesh: string; pipeline: unknown }[] = [];
  // The engine's draw: asks the cache for the pipeline with its current state, then draws with it.
  const engine = {
    _cacheRenderPipeline: c.cache,
    frameId: 0,
    currentEffect: { id: 'leaves' },
    drawing: '',
    drawElementsType(fillMode: number) {
      const pipeline = c.cache.getRenderPipeline(fillMode, this.currentEffect, 1, 0);
      drawn.push({ mesh: this.drawing, pipeline });
    },
  };
  // A mesh's draw, as Babylon's Mesh._draw: through the engine.
  class FakeMesh {
    constructor(public name: string) {}
    getEngine() {
      return engine;
    }
    _draw(_subMesh: unknown, fillMode: number) {
      engine.drawing = this.name;
      engine.drawElementsType(fillMode);
      return this;
    }
  }
  const uninstall = installCompileAhead(engine as never, FakeMesh.prototype as never);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { ...c, engine, drawn, FakeMesh, uninstall, settle };
};

describe('drawing a streamed mesh once what it is drawn with is built', () => {
  it('builds a pipeline it lacks in the background, with the draw’s exact state, and leaves it out until then', async () => {
    const s = setup();
    const tile = new s.FakeMesh('tile');
    compileAhead(tile as never);
    s.cache.state = 'shadow-pass';
    tile._draw({}, 0);
    expect(s.syncBuilds).toHaveLength(0);
    expect(s.asyncBuilds.map((b) => b.descriptor)).toEqual([{ effect: 'leaves', state: 'shadow-pass', topology: 'triangle-list', sampleCount: 1 }]);
    expect(s.drawn).toHaveLength(0);
    s.asyncBuilds[0]!.resolve({ built: 'async' });
    await s.settle();
    tile._draw({}, 0);
    expect(s.drawn).toEqual([{ mesh: 'tile', pipeline: { built: 'async' } }]);
    expect(s.syncBuilds).toHaveLength(0);
    s.uninstall();
  });

  it('builds each pipeline once, however many meshes wait on it', () => {
    const s = setup();
    const a = new s.FakeMesh('a');
    const b = new s.FakeMesh('b');
    compileAhead(a as never);
    compileAhead(b as never);
    a._draw({}, 0);
    b._draw({}, 0);
    a._draw({}, 0);
    expect(s.asyncBuilds).toHaveLength(1);
    expect(s.drawn).toHaveLength(0);
    s.uninstall();
  });

  it('says a mesh is waiting while its last frame drawn left it out, in any pass, and not once a later frame draws it', async () => {
    const s = setup();
    const tile = new s.FakeMesh('tile');
    compileAhead(tile as never);
    expect(pipelineWaiting(tile as never)).toBe(false);
    s.engine.frameId = 1;
    tile._draw({}, 0);
    expect(pipelineWaiting(tile as never)).toBe(true);
    s.asyncBuilds[0]!.resolve({ built: 'async' });
    await s.settle();
    // Drawn in one pass, left out in another of the same frame: still waiting.
    s.engine.frameId = 2;
    tile._draw({}, 0);
    s.cache.state = 'depth-pass';
    tile._draw({}, 0);
    expect(pipelineWaiting(tile as never)).toBe(true);
    s.asyncBuilds[1]!.resolve({ built: 'async depth' });
    await s.settle();
    s.engine.frameId = 3;
    tile._draw({}, 0);
    s.cache.state = 'opaque';
    tile._draw({}, 0);
    expect(pipelineWaiting(tile as never)).toBe(false);
    s.uninstall();
  });

  it('draws a mesh it was not asked to as before: built on the spot', () => {
    const s = setup();
    const sky = new s.FakeMesh('sky');
    sky._draw({}, 0);
    expect(s.syncBuilds).toHaveLength(1);
    expect(s.asyncBuilds).toHaveLength(0);
    expect(s.drawn).toHaveLength(1);
    s.uninstall();
  });

  it('asks nothing of a pipeline already built: a marked mesh draws at once', () => {
    const s = setup();
    new s.FakeMesh('first')._draw({}, 0);
    const tile = new s.FakeMesh('tile');
    compileAhead(tile as never);
    tile._draw({}, 0);
    expect(s.asyncBuilds).toHaveLength(0);
    expect(s.drawn.map((d) => d.mesh)).toEqual(['first', 'tile']);
    s.uninstall();
  });

  it('builds on the spot, as before, a pipeline whose background build failed', async () => {
    const s = setup();
    const tile = new s.FakeMesh('tile');
    compileAhead(tile as never);
    tile._draw({}, 0);
    s.asyncBuilds[0]!.reject(new Error('validation'));
    await s.settle();
    tile._draw({}, 0);
    expect(s.syncBuilds).toHaveLength(1);
    expect(s.drawn).toHaveLength(1);
    s.uninstall();
  });

  it('leaves a draw that is no mesh’s (a clear, a screen pass) as before', () => {
    const s = setup();
    s.engine.drawElementsType(0);
    expect(s.syncBuilds).toHaveLength(1);
    s.uninstall();
  });

  it('is undone by its uninstall', () => {
    const s = setup();
    s.uninstall();
    const tile = new s.FakeMesh('tile');
    compileAhead(tile as never);
    tile._draw({}, 0);
    expect(s.syncBuilds).toHaveLength(1);
  });
});

describe('what it relies on in Babylon', () => {
  // These are Babylon's internals; an upgrade that moves them must fail here, not silently freeze again.
  const require = createRequire(import.meta.url);
  const src = (path: string) => readFileSync(require.resolve(`@babylonjs/core/${path}`), 'utf8');

  it('asks the WebGPU pipeline cache for each draw’s pipeline, looked up and else built, by the members it wraps', () => {
    const cache = src('Engines/WebGPU/webgpuCacheRenderPipeline.js');
    for (const member of ['getRenderPipeline(fillMode, effect, sampleCount, textureState = 0)', '_lookupRenderPipeline(fillMode, effect, sampleCount, textureState)', '_buildRenderPipelineDescriptor(effect, topology, sampleCount)', 'static _GetTopology(fillMode)', 'preWarmPipeline(']) {
      expect(cache, member).toContain(member);
    }
    expect(cache).toContain('const capturedParam = { token: this._parameter.token, pipeline: null };');
    expect(cache).toContain('this._setRenderPipeline(capturedParam);');
    const engine = src('Engines/webgpuEngine.pure.js');
    expect(engine).toContain('const pipeline = this._cacheRenderPipeline.getRenderPipeline(fillMode, this._currentEffect, this.currentSampleCount, textureState);');
  });

  it('draws a mesh through Mesh._draw, which asks the engine to draw', () => {
    const mesh = src('Meshes/mesh.pure.js');
    expect(mesh).toContain('_draw(subMesh, fillMode, instancesCount) {');
    expect(mesh).toContain('engine.drawElementsType(fillMode, subMesh.indexStart, subMesh.indexCount');
  });
});
