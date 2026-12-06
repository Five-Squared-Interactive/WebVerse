// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Draws a primitive's paged geometry in place of the geometry its glb holds
 * (paged-geometry v0; section numbers are that document's).
 *
 * The glb's own mesh is drawn until the clusters fetched are no coarser
 * (§7.4); from then the clusters are, as one ordinary mesh with the same
 * material, under the same node. Never both. The glb's mesh stays in the
 * scene unseen, and goes on being what a visitor collides with.
 *
 * This module is loaded only for a glb that carries the extension.
 */

import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { decodeIndex, PAGED_VERSION, type PagedExtension, type PagedIndex } from '@fivesqd/ingest/paged';
import type { PagedArrays } from './core';
import { createPagedDriver, type PagedDriver, type PagedRun, type PagedUpdate, type PagedWorker } from './driver';

export interface AttachOptions {
  /** The address the glb came from: the index and pages are named relative to it (§3.2). */
  baseUrl: string;
  /** Fetches as the scene's world may. */
  fetch(url: string): Promise<Response>;
  /** The error allowed on screen, in pixels, read each time it is used: a world may change it (§6). */
  threshold(): number;
  /** The most bytes held (§6). */
  limit: number;
  /** Told of the mesh the clusters are drawn as, once it exists. */
  onMesh?(mesh: AbstractMesh): void;
  /** Makes a worker to do the choosing on. Absent, or failing, it is done on this thread. */
  worker?(): Promise<PagedWorker>;
  warn?(message: string): void;
}

/** A choice is asked for on the frames this far apart: a view does not change faster than that. */
const EVERY = 3;

const isExtension = (e: unknown): e is PagedExtension => {
  const x = e as Partial<PagedExtension> | null;
  return !!x && x.version === PAGED_VERSION && typeof x.index?.uri === 'string' && typeof x.index.byteLength === 'number' && typeof x.pages === 'string' && typeof x.embeddedError === 'number';
};

/** The index and its file's bytes, when it is the one the glb names (§3.2, §4); otherwise the reason it is not. */
async function readIndex(extension: PagedExtension, options: AttachOptions): Promise<{ index: PagedIndex; bytes: ArrayBuffer } | string> {
  const url = new URL(extension.index.uri, options.baseUrl).href;
  try {
    const response = await options.fetch(url);
    if (!response.ok) return `${url}: HTTP ${response.status}`;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== extension.index.byteLength) return `${url} is ${bytes.byteLength} bytes and the glb says ${extension.index.byteLength}`;
    // Where the page can hash, the index must be the one the glb names. A page that cannot (no secure context)
    // has the length and the index's own checks to go by.
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof extension.index.sha256 === 'string') {
      const hash = Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hash !== extension.index.sha256) return `${url} is not the index the glb names`;
    }
    return { index: decodeIndex(bytes), bytes };
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Sends the slots a choice rewrote to the graphics card, from the mesh's own arrays: each run as one write to each buffer. */
function send(mesh: Mesh, arrays: PagedArrays, vertexRoom: number, cornerRoom: number, changed: PagedRun[]): void {
  const engine = mesh.getEngine() as unknown as {
    _gl?: WebGL2RenderingContext;
    _currentBoundBuffer: Record<number, unknown>;
    bindArrayBuffer(buffer: unknown): void;
    bindIndexBuffer(buffer: unknown): void;
    _resetIndexBufferBinding(): void;
    updateDynamicVertexBuffer(buffer: unknown, data: Float32Array, byteOffset: number): void;
    updateDynamicIndexBuffer(buffer: unknown, data: Uint32Array, byteOffset: number): void;
  };
  const gl = engine._gl;
  const runs = changed.map((run): [number, number] => [run.first, run.count]);
  const kinds: [string, Float32Array | null, number][] = [
    ['position', arrays.position, 3],
    ['normal', arrays.normal, 3],
    ['uv', arrays.uv, 2],
    ['uv2', arrays.uv2, 2],
    ['tangent', arrays.tangent, 4],
    ['color', arrays.color, 4],
  ];
  for (const [kind, data, width] of kinds) {
    if (!data) continue;
    const buffer = mesh.getVertexBuffer(kind)?.getBuffer();
    if (!buffer) continue;
    if (gl) engine.bindArrayBuffer(buffer);
    for (const [first, count] of runs) {
      const from = first * vertexRoom * width;
      const length = count * vertexRoom * width;
      if (gl) gl.bufferSubData(gl.ARRAY_BUFFER, from * 4, data, from, length);
      else engine.updateDynamicVertexBuffer(buffer, data.subarray(from, from + length), from * 4);
    }
  }
  const indexBuffer = mesh.geometry?.getIndexBuffer();
  if (!indexBuffer) return;
  if (gl) {
    // The engine remembers what it last bound; told otherwise, it binds this buffer afresh.
    engine._currentBoundBuffer[gl.ELEMENT_ARRAY_BUFFER] = null;
    engine.bindIndexBuffer(indexBuffer);
  }
  for (const [first, count] of runs) {
    const from = first * cornerRoom;
    const length = count * cornerRoom;
    if (gl) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, from * 4, arrays.indices, from, length);
    else engine.updateDynamicIndexBuffer(indexBuffer, arrays.indices.subarray(from, from + length), from * 4);
  }
  if (gl) engine._resetIndexBufferBinding();
}

/**
 * Starts paging for `embedded`, the mesh the glb's loader made for a
 * primitive carrying `extension`. Resolves to what stops it and puts the
 * glb's own mesh back on screen, or to nothing when the extension or its
 * index is not usable, in which case the glb's mesh is simply what is drawn.
 */
export async function attachPagedGeometry(scene: Scene, embedded: AbstractMesh, extension: unknown, options: AttachOptions): Promise<(() => void) | undefined> {
  if (!isExtension(extension)) return undefined;
  const read = await readIndex(extension, options);
  if (typeof read === 'string') {
    options.warn?.(`paged geometry left alone: ${read}`);
    return undefined;
  }
  if (embedded.isDisposed()) return undefined;
  const { index } = read;
  const pages = new URL(extension.pages, options.baseUrl).href;
  // What each choice changed, kept until the next frame is about to be drawn: a worker answers between frames.
  const answers: PagedUpdate[] = [];
  const driver: PagedDriver = await createPagedDriver({
    index,
    indexBytes: read.bytes,
    embeddedError: extension.embeddedError,
    limit: options.limit,
    fetchPage: async (page) => {
      const response = await options.fetch(new URL(index.pageName(page), pages).href);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    apply: (update) => answers.push(update),
    worker: options.worker,
  });
  if (embedded.isDisposed()) {
    driver.dispose();
    return undefined;
  }

  const mesh = new Mesh(`${embedded.name}:paged`, scene);
  mesh.parent = embedded.parent;
  mesh.position.copyFrom(embedded.position);
  mesh.scaling.copyFrom(embedded.scaling);
  if (embedded.rotationQuaternion) mesh.rotationQuaternion = embedded.rotationQuaternion.clone();
  else mesh.rotation.copyFrom(embedded.rotation);
  mesh.material = embedded.material;
  mesh.receiveShadows = embedded.receiveShadows;
  mesh.isPickable = embedded.isPickable;
  mesh.hasVertexAlpha = embedded.hasVertexAlpha;
  // The clusters lie within the glb's own geometry's box, near enough: that box decides whether they are in view.
  mesh.setBoundingInfo(embedded.getBoundingInfo());
  mesh.doNotSyncBoundingInfo = true;
  mesh.setEnabled(false);
  options.onMesh?.(mesh);

  // The arrays the mesh is drawn from and a ray is tried against. Where the choosing is on this thread they are
  // the ones it writes; where it is on a worker they are this thread's copy, written from what the worker sends.
  let mine: PagedArrays | undefined;
  const sendWhole = (arrays: PagedArrays): void => {
    mesh.setVerticesData('position', arrays.position, true, 3);
    mesh.setVerticesData('normal', arrays.normal, true, 3);
    if (arrays.uv) mesh.setVerticesData('uv', arrays.uv, true, 2);
    if (arrays.uv2) mesh.setVerticesData('uv2', arrays.uv2, true, 2);
    if (arrays.tangent) mesh.setVerticesData('tangent', arrays.tangent, true, 4);
    if (arrays.color) mesh.setVerticesData('color', arrays.color, true, 4);
    mesh.setIndices(arrays.indices, arrays.position.length / 3, true);
    // Setting positions measures them, empty slots and all: the glb's box is put back.
    mesh.setBoundingInfo(embedded.getBoundingInfo());
    mine = arrays;
  };
  /** Writes the slots an update carries into the mesh's own arrays, where those are not the ones it came in. */
  const keep = (update: PagedUpdate, from: PagedArrays, to: PagedArrays): void => {
    const put = (target: Float32Array | Uint32Array | null, source: Float32Array | Uint32Array | null, room: number): void => {
      if (!target || !source) return;
      for (const run of update.runs) target.set(source.subarray(run.at * room, (run.at + run.count) * room), run.first * room);
    };
    put(to.position, from.position, update.vertexRoom * 3);
    put(to.normal, from.normal, update.vertexRoom * 3);
    put(to.uv, from.uv, update.vertexRoom * 2);
    put(to.uv2, from.uv2, update.vertexRoom * 2);
    put(to.tangent, from.tangent, update.vertexRoom * 4);
    put(to.color, from.color, update.vertexRoom * 4);
    put(to.indices, from.indices, update.cornerRoom);
  };

  let paged = false;
  const draw = (update: PagedUpdate): void => {
    if (update.whole && update.arrays) sendWhole(update.arrays);
    else if (update.runs.length && update.arrays && mine) {
      if (update.arrays !== mine) keep(update, update.arrays, mine);
      send(mesh, mine, update.vertexRoom, update.cornerRoom, update.runs);
    }
    const sub = mesh.subMeshes?.[0];
    if (sub) {
      sub.indexStart = 0;
      sub.indexCount = update.drawCount;
    }
    // §7.4: the glb's own geometry until the clusters are no coarser, then the clusters, never both.
    const now = update.ready && update.drawCount > 0;
    if (now !== paged) {
      paged = now;
      mesh.setEnabled(paged);
      embedded.isVisible = !paged;
    }
  };
  const drawAnswers = (): void => {
    for (const update of answers.splice(0)) draw(update);
  };

  const inverse = new Matrix();
  const eye = new Vector3();
  let frame = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    drawAnswers();
    if (frame++ % EVERY) return;
    const camera = scene.activeCamera;
    if (!camera || embedded.isDisposed()) return;
    // The eye in the primitive's own space (§7.1). Errors, bounds and distances are then all in the primitive's
    // units, and a scale on its node has already had its say: a model drawn a tenth the size has the eye ten
    // times as far off in its own units.
    mesh.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(camera.globalPosition, inverse, eye);
    const scale = scene.getEngine().getRenderHeight() / (2 * Math.tan(camera.fov / 2));
    driver.step({ eye: [eye.x, eye.y, eye.z], scale, threshold: options.threshold() });
    // Chosen on this thread, the answer is here already and is drawn this frame.
    drawAnswers();
  });

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    scene.onBeforeRenderObservable.remove(observer);
    driver.dispose();
    mesh.dispose(false, false);
    if (!embedded.isDisposed()) embedded.isVisible = true;
  };
  // The glb's mesh going is the entity going, or its file being replaced: the clusters go with it.
  embedded.onDisposeObservable.addOnce(stop);
  return stop;
}
