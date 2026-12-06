// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How long a frame of the active scene takes, drawn back to back and with the
 * graphics card waited on after the last, so the figure is the work and not
 * the display's rate. For a measurement (an e2e test, a person at the
 * console); loaded only when asked. The renderer's name goes with the figure,
 * since a figure from a software renderer says nothing about a graphics card.
 */
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { Scene } from '@babylonjs/core/scene';

/** Waits until the graphics card has finished what it was given. */
async function settle(engine: AbstractEngine): Promise<void> {
  const device = (engine as unknown as { _device?: { queue?: { onSubmittedWorkDone(): Promise<void> } } })._device;
  if (device?.queue) {
    await device.queue.onSubmittedWorkDone();
    return;
  }
  const gl = (engine as unknown as { _gl?: WebGL2RenderingContext })._gl;
  // Reading a pixel back cannot return before every draw before it is done.
  gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

export async function timeFrames(engine: AbstractEngine, scene: Scene, frames: number): Promise<{ msPerFrame: number; renderer: string }> {
  const n = Math.max(1, Math.floor(frames));
  const draw = (): void => {
    engine.beginFrame();
    scene.render();
    engine.endFrame();
  };
  // One first, so a shader compiling for the first time is not timed.
  draw();
  await settle(engine);
  const start = performance.now();
  for (let i = 0; i < n; i++) draw();
  await settle(engine);
  const msPerFrame = (performance.now() - start) / n;
  const renderer = (engine as unknown as { getGlInfo?: () => { renderer?: string } }).getGlInfo?.()?.renderer ?? engine.description ?? 'unknown';
  return { msPerFrame, renderer };
}
