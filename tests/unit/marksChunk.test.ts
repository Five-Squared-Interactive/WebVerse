// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The marks profile, drawn (specs/veml/profiles/marks.md), on a headless
 * engine. What each shader is handed is read where the numbers leave for
 * the graphics card, and the vertex shader's own arithmetic is run again
 * here in single precision:
 *
 *  - with the eye 7,000 km from the world's origin, a line's corners, a
 *    point and a label's point are placed from the eye to within a
 *    millimetre, whether their carrier is near the eye or at the origin;
 *  - a line is handed its width, dash and gap in pixels, what a pixel is in
 *    the picture being drawn, and the near plane;
 *  - an occluded mark is tested against depth and one that is not is drawn
 *    whatever is in front; no mark writes depth, is picked or collides;
 *  - points at infinity are flagged, and drawn just inside the far plane;
 *  - a set of points asked to be soft fades each point to nothing at its
 *    rim, and a mark asked to be additive adds to what is behind it; a mark
 *    that asks for neither is drawn as it always was;
 *  - a label is handed its box in pixels and how far it is drawn nearer;
 *  - a change to a mark is drawn by the next frame; a mark goes where its
 *    carrier goes, is hidden with it and is gone with it.
 */
import '../helpers/doublePrecision';
import { afterEach, describe, expect, it } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Observable } from '@babylonjs/core/Misc/observable';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS } from '../../src/engine/engineChoice';
import type { MarksRealizerHandle } from '../../src/scene/marks/marksChunk';
import { createWorldMarks, type MarkState, type WorldMarks } from '../../src/scene/marks/marks';
import { fromEye32, labelLayout, labelOffset, labelPull } from '../../src/scene/marks/marksMaths';
import { handedDuring, shadersReady, type Handed } from '../helpers/handed';

// The chunk is only ever loaded on demand, here as in the client.
const { createMarksRealizer, infinityDistance, paintLabel, pixelInClip, selectMarkShaderSources } = await import('../../src/scene/marks/marksChunk');
/** What these tests read of a mark's material. */
interface ShaderMaterial {
  name: string;
  onBindObservable: Observable<AbstractMesh>;
  depthFunction: number;
  disableDepthWrite: boolean;
  needAlphaBlending(): boolean;
  options: { shaderLanguage?: number };
}
/** Babylon's numbers for the two shader languages. */
const ShaderLanguage = { GLSL: 0, WGSL: 1 } as const;

const ORBIT_M = 7_000_000;
const EYE = new Vector3(ORBIT_M + 0.123456789, 1200.987654321, -3_500_000.555555555);
const f = Math.fround;

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

function world(o: { engineKind?: string } = {}) {
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const scene = new Scene(engine, { ...WORLD_SCENE_OPTIONS });
  const camera = new TargetCamera('main', EYE.clone(), scene);
  camera.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.7, 0.3, 0.2);
  camera.minZ = 0.05;
  camera.maxZ = 1e9;
  scene.activeCamera = camera;
  const nodes = new Map<string, TransformNode>();
  let frame: TransformNode | null = null;
  let marks!: WorldMarks;
  let realizer!: MarksRealizerHandle;
  marks = createWorldMarks({
    ownsEntity: (id) => nodes.has(id),
    load: async (states) => {
      realizer = createMarksRealizer({
        scene,
        camera,
        ...(o.engineKind ? { engineKind: o.engineKind } : {}),
        states,
        nodeOf: (id) => {
          const n = nodes.get(id);
          return n && !n.isDisposed() ? n : null;
        },
        worldNode: () => frame,
        drop: (id) => marks.drop(id),
      });
      return realizer;
    },
    fetchPoints: async () => ({ refused: 'no file' }),
    warn: () => undefined,
  });
  const entity = (id: string, at: Vector3, turn?: Quaternion): TransformNode => {
    const n = new TransformNode(id, scene);
    n.position.copyFrom(at);
    if (turn) n.rotationQuaternion = turn;
    nodes.set(id, n);
    return n;
  };
  /** The drawing side, once the first mark has asked for it. */
  const drawing = async (): Promise<MarksRealizerHandle> => {
    await Promise.resolve();
    await Promise.resolve();
    return realizer;
  };
  const state = <T extends MarkState>(id: string): T => marks.states().find((s) => s.id === id) as T;
  return { engine, scene, camera, marks, entity, drawing, state, setFrame: (n: TransformNode | null) => (frame = n) };
}

const lastOf = (handed: Handed[], mesh: string): Record<string, number[]> => {
  const all = handed.filter((h) => h.mesh === mesh);
  expect(all.length, `${mesh} was drawn`).toBeGreaterThan(0);
  return all[all.length - 1]!.values;
};

/** Everything the marks' materials were handed over one frame. */
async function frameOf(w: ReturnType<typeof world>): Promise<Handed[]> {
  const r = await w.drawing();
  r.update();
  await shadersReady(w.scene);
  const materials = w.scene.meshes.filter((m) => m.name.startsWith('mark:')).map((m) => m.material as unknown as ShaderMaterial);
  return handedDuring(w.scene, materials, () => w.scene.render());
}

/**
 * Where the vertex shader puts corner `i` of a mark, from the eye, in the
 * scene's axes: the point less the eye, both as two singles, then turned by
 * the world matrix as it was uploaded. Every step is single precision.
 */
function shaderFromEye(w: ReturnType<typeof world>, id: string, values: Record<string, number[]>, i: number, kind: 'position' | 'other' = 'position'): Vector3 {
  const mesh = w.scene.getMeshByName(`mark:${id}`)!;
  const high = mesh.getVerticesData(kind)!;
  const low = mesh.getVerticesData(kind === 'position' ? 'posLow' : 'otherLow')!;
  const r = [0, 1, 2].map((k) => fromEye32(high[i * 3 + k]!, low[i * 3 + k]!, values['eyeHigh']![k]!, values['eyeLow']![k]!));
  const m = values['world']!.map(f);
  return new Vector3(
    f(f(f(r[0]! * m[0]!) + f(r[1]! * m[4]!)) + f(r[2]! * m[8]!)),
    f(f(f(r[0]! * m[1]!) + f(r[1]! * m[5]!)) + f(r[2]! * m[9]!)),
    f(f(f(r[0]! * m[2]!) + f(r[1]! * m[6]!)) + f(r[2]! * m[10]!)),
  );
}

/** Where a carrier's own point truly is from the eye, in doubles. */
const trulyFromEye = (carrier: TransformNode | null, p: Vector3): Vector3 =>
  (carrier ? Vector3.TransformCoordinates(p, carrier.computeWorldMatrix(true)) : p.clone()).subtract(EYE);

describe('marks far from the origin', () => {
  it('place a line 7,000 km from its own origin within a millimetre of where it is', async () => {
    const w = world();
    // In the world's own coordinates: every point is millions of metres from the mark's origin.
    const a = EYE.add(new Vector3(3.25, -1.5, 12.125));
    const b = EYE.add(new Vector3(-40.5, 8.75, 90.0625));
    const id = w.marks.create('line', { points: [a.x, a.y, a.z, b.x, b.y, b.z] })!;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    expect(Vector3.Distance(shaderFromEye(w, id, values, 0), trulyFromEye(null, a))).toBeLessThan(1e-3);
    expect(Vector3.Distance(shaderFromEye(w, id, values, 2), trulyFromEye(null, b))).toBeLessThan(1e-3);
    expect(Vector3.Distance(shaderFromEye(w, id, values, 0, 'other'), trulyFromEye(null, b))).toBeLessThan(1e-3);
    // Handed over as one single each, the same corner is tens of centimetres out.
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    const high = mesh.getVerticesData('position')!;
    const coarse = new Vector3(f(high[0]! - f(EYE.x)), f(high[1]! - f(EYE.y)), f(high[2]! - f(EYE.z)));
    expect(Vector3.Distance(coarse, trulyFromEye(null, a))).toBeGreaterThan(0.05);
  });

  it('place a line carried by a turned entity beside the eye, and one carried by an entity at the origin', async () => {
    const w = world();
    const near = w.entity('near', EYE.add(new Vector3(5, 0, 20)), Quaternion.RotationYawPitchRoll(1, 0.4, 0.2));
    const hub = w.entity('hub', new Vector3(0, 0, 0), Quaternion.RotationYawPitchRoll(0.3, 0, 0));
    const nearId = w.marks.create('line', { entity: 'near', points: [0, 0, 0, 2, 1, 3] })!;
    // In the hub's own axes, the point that lands 30 m in front of the eye.
    const local = Vector3.TransformCoordinates(EYE.add(new Vector3(0, 0, 30)), hub.computeWorldMatrix(true).clone().invert());
    const hubId = w.marks.create('line', { entity: 'hub', points: [local.x, local.y, local.z, local.x + 9, local.y, local.z] })!;
    const handed = await frameOf(w);
    expect(Vector3.Distance(shaderFromEye(w, nearId, lastOf(handed, `mark:${nearId}`), 2), trulyFromEye(near, new Vector3(2, 1, 3)))).toBeLessThan(1e-3);
    expect(Vector3.Distance(shaderFromEye(w, hubId, lastOf(handed, `mark:${hubId}`), 0), trulyFromEye(hub, local))).toBeLessThan(1e-3);
  });

  it('place a point of a set and a label\'s point as exactly', async () => {
    const w = world();
    const p = EYE.add(new Vector3(-7.5, 2.25, 31.0625));
    const points = w.marks.create('points', { points: [p.x, p.y, p.z] })!;
    const label = w.marks.create('label', { text: 'Here', point: { x: p.x, y: p.y, z: p.z } })!;
    const handed = await frameOf(w);
    expect(Vector3.Distance(shaderFromEye(w, points, lastOf(handed, `mark:${points}`), 0), trulyFromEye(null, p))).toBeLessThan(1e-3);
    expect(Vector3.Distance(shaderFromEye(w, label, lastOf(handed, `mark:${label}`), 3), trulyFromEye(null, p))).toBeLessThan(1e-3);
  });

  it('stand in the world\'s own coordinates where the scene\'s are not them', async () => {
    const w = world();
    const frame = new TransformNode('world-frame', w.scene);
    frame.position.copyFrom(EYE.add(new Vector3(100, 0, 0)));
    frame.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.5, 0, 0);
    w.setFrame(frame);
    const id = w.marks.create('line', { points: [0, 0, 0, 0, 0, 10] })!;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    expect(Vector3.Distance(shaderFromEye(w, id, values, 2), trulyFromEye(frame, new Vector3(0, 0, 10)))).toBeLessThan(1e-3);
  });
});

describe('a line, drawn', () => {
  it('is handed its width, dash and gap in pixels, what a pixel is, and the near plane', async () => {
    const w = world();
    const id = w.marks.create('line', { points: [EYE.x, EYE.y, EYE.z + 10, EYE.x + 4, EYE.y, EYE.z + 10], width: 3, dash: 8, gap: 4, color: { r: 1, g: 0.5, b: 0.25, a: 0.75 } })!;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect(values['look']!.slice(0, 3)).toEqual([3, 8, 4]);
    expect(values['look']![3]).toBe((mesh.metadata as { dashUnit: number }).dashUnit);
    expect(values['color']).toEqual([1, 0.5, 0.25, 0.75]);
    // A headless engine draws 512 by 256, with no page to be denser than.
    expect(values['view4']![0]).toBeCloseTo(2 / w.engine.getRenderWidth(), 12);
    expect(values['view4']![1]).toBeCloseTo(2 / w.engine.getRenderHeight(), 12);
    expect(values['view4']![2]).toBe(1);
    expect(values['view4']![3]).toBeCloseTo(0.05, 9);
  });

  it('has four corners a piece and is drawn as one mesh', async () => {
    const w = world();
    const id = w.marks.create('line', { points: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], closed: true })!;
    (await w.drawing()).update();
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect(mesh.getTotalVertices()).toBe(16);
    expect(mesh.getTotalIndices()).toBe(24);
    expect(mesh.getVerticesData('along')).toHaveLength(64);
  });

  it('is not drawn with fewer than two points, and is once it has them', async () => {
    const w = world();
    const id = w.marks.create('line', { points: [0, 0, 0] })!;
    const r = await w.drawing();
    r.update();
    expect(r.meshOf(id)!.isVisible).toBe(false);
    w.marks.call(id, 'setPoints', [[0, 0, 0, 1, 1, 1]]);
    r.update();
    expect(r.meshOf(id)!.isVisible).toBe(true);
  });
});

describe('what hides a mark', () => {
  it('tests an occluded mark against depth, draws the rest whatever is in front, and never writes depth', async () => {
    const w = world();
    const hidden = w.marks.create('line', { points: [0, 0, 0, 1, 0, 0] })!;
    const over = w.marks.create('line', { points: [0, 0, 0, 1, 0, 0], occluded: false })!;
    const label = w.marks.create('label', { text: 'Behind the hill' })!;
    const points = w.marks.create('points', { points: [0, 0, 1], occluded: false })!;
    const r = await w.drawing();
    r.update();
    const material = (id: string): ShaderMaterial => r.meshOf(id)!.material as unknown as ShaderMaterial;
    // 0 is the engine's own test: nearer wins, whichever way round the depth buffer is.
    expect(material(hidden).depthFunction).toBe(0);
    expect(material(label).depthFunction).toBe(0);
    expect(material(over).depthFunction).toBe(Constants.ALWAYS);
    expect(material(points).depthFunction).toBe(Constants.ALWAYS);
    for (const id of [hidden, over, label, points]) {
      expect(material(id).disableDepthWrite).toBe(true);
      expect(material(id).needAlphaBlending()).toBe(true);
    }
    w.marks.call(label, 'setOccluded', [false]);
    w.marks.call(over, 'setOccluded', [true]);
    r.update();
    expect(material(label).depthFunction).toBe(Constants.ALWAYS);
    expect(material(over).depthFunction).toBe(0);
  });

  it('is never solid: not picked, not collided with, and no part of its entity', async () => {
    const w = world();
    w.entity('carrier', EYE.add(new Vector3(0, 0, 5)));
    const id = w.marks.create('line', { entity: 'carrier', points: [0, 0, 0, 1, 0, 0] })!;
    const r = await w.drawing();
    r.update();
    const mesh = r.meshOf(id)!;
    expect(mesh.isPickable).toBe(false);
    expect(mesh.checkCollisions).toBe(false);
    expect(mesh.parent).toBeNull();
    expect(mesh.alwaysSelectAsActiveMesh).toBe(true);
  });
});

describe('a set of points, drawn', () => {
  it('is one mesh however many points, handed the size and colour of a point with none of its own', async () => {
    const w = world();
    const flat: number[] = [];
    for (let i = 0; i < 61_701; i++) flat.push(Math.sin(i), Math.cos(i * 1.3), Math.sin(i * 0.7) + 1.5);
    const id = w.marks.create('points', { points: flat, atInfinity: true, size: 3, color: { r: 0.9, g: 0.8, b: 1, a: 1 } })!;
    const before = w.scene.meshes.length;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    expect(w.scene.meshes.length).toBe(before + 1);
    expect(w.scene.getMeshByName(`mark:${id}`)!.getTotalVertices()).toBe(61_701 * 4);
    expect(values['look']!.slice(0, 2)).toEqual([3, 1]);
    expect(values['tint']![0]).toBeCloseTo(0.9, 6);
    expect(values['tint']![2]).toBe(1);
  });

  it('at infinity is drawn just inside the far plane, and elsewhere is not flagged', async () => {
    const w = world();
    const sky = w.marks.create('points', { points: [0, 1, 0], atInfinity: true })!;
    const near = w.marks.create('points', { points: [EYE.x, EYE.y, EYE.z + 5] })!;
    const handed = await frameOf(w);
    expect(lastOf(handed, `mark:${sky}`)['look']![1]).toBe(1);
    expect(lastOf(handed, `mark:${sky}`)['view4']![3]).toBeCloseTo(0.99e9, 0);
    expect(lastOf(handed, `mark:${near}`)['look']![1]).toBe(0);
  });

  it('at infinity turns with its entity', async () => {
    const w = world();
    const turn = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    w.entity('sky', new Vector3(5_000_000, 0, 0), turn);
    const id = w.marks.create('points', { entity: 'sky', points: [0, 0, 1], atInfinity: true })!;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    // The entity's turn takes its +z to the world's +x; where the entity stands plays no part in a direction.
    const m = values['world']!;
    expect(m[8]).toBeCloseTo(1, 6);
    expect(m[10]).toBeCloseTo(0, 6);
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect([...mesh.getVerticesData('position')!.slice(0, 3)]).toEqual([0, 0, 1]);
  });

  it('is handed each point\'s own colour and size in its buffers', async () => {
    const w = world();
    const id = w.marks.create('points', { points: [0, 0, 0, 1, 1, 1], colors: [1, 0, 0, 1, 0, 1, 0, 1], sizes: [4, 9] })!;
    (await w.drawing()).update();
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect([...mesh.getVerticesData('color')!.slice(0, 4)]).toEqual([1, 0, 0, 1]);
    expect(mesh.getVerticesData('corner')![2]).toBe(4);
    expect(mesh.getVerticesData('corner')![12 + 2]).toBe(9);
  });
});

describe('a label, drawn', () => {
  it('is handed its box in pixels, where it sits from its point, and how far it is drawn nearer', async () => {
    const w = world();
    const id = w.marks.create('label', { text: 'North corner', size: 20, anchor: 'right', point: { x: EYE.x, y: EYE.y, z: EYE.z + 8 } })!;
    const values = lastOf(await frameOf(w), `mark:${id}`);
    const layout = labelLayout('North corner', 20);
    const [ox, oy] = labelOffset('right', layout.widthPx, layout.heightPx);
    expect(values['box']).toEqual([layout.widthPx, layout.heightPx, ox, oy]);
    const pull = labelPull(layout.heightPx, values['view4']![1]!, w.scene.getProjectionMatrix().m[5]!);
    expect(pull).toBeGreaterThan(0);
    expect(values['view4']![3]).toBeCloseTo(pull, 9);
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect(mesh.getTotalVertices()).toBe(4);
    expect([...mesh.getVerticesData('uv')!]).toEqual([0, 0, 1, 0, 0, 1, 1, 1]);
  });

  it('follows its text, its size and its point', async () => {
    const w = world();
    const id = w.marks.create('label', { text: 'A' })!;
    const r = await w.drawing();
    r.update();
    const mesh = r.meshOf(id)!;
    w.marks.call(id, 'setText', ['A much longer name']);
    w.marks.call(id, 'setPoint', [{ x: 4, y: 5, z: 6 }]);
    r.update();
    expect([...mesh.getVerticesData('position')!.slice(0, 3)]).toEqual([4, 5, 6]);
    const values = lastOf(await frameOf(w), `mark:${id}`);
    expect(values['box']![0]).toBe(labelLayout('A much longer name', 14).widthPx);
  });

  it('paints its text white on a dark outline, in the middle of its picture', () => {
    const calls: string[] = [];
    const ctx = {
      font: '',
      textAlign: '',
      textBaseline: '',
      lineJoin: '',
      lineWidth: 0,
      strokeStyle: '',
      fillStyle: '',
      clearRect: (x: number, y: number, w: number, h: number) => calls.push(`clear ${x} ${y} ${w} ${h}`),
      strokeText: (text: string, x: number, y: number) => calls.push(`stroke ${text} ${x} ${y} ${ctx.strokeStyle} ${ctx.lineWidth}`),
      fillText: (text: string, x: number, y: number) => calls.push(`fill ${text} ${x} ${y} ${ctx.fillStyle}`),
    };
    const layout = labelLayout('Post 1', 14, 40);
    paintLabel(ctx, 'Post 1', layout);
    expect(ctx.font).toBe(layout.font);
    expect(calls).toEqual([
      `clear 0 0 ${layout.texW} ${layout.texH}`,
      `stroke Post 1 ${layout.texW / 2} ${layout.texH / 2} rgba(0, 0, 0, 0.85) ${layout.outline * 2}`,
      `fill Post 1 ${layout.texW / 2} ${layout.texH / 2} #ffffff`,
    ]);
  });

  it('with no text is not drawn', async () => {
    const w = world();
    const id = w.marks.create('label', { text: '' })!;
    const r = await w.drawing();
    r.update();
    expect(r.meshOf(id)!.isVisible).toBe(false);
  });
});

describe('a mark while the world runs', () => {
  it('draws a change in the frame it was made in', async () => {
    const w = world();
    const id = w.marks.create('line', { points: [EYE.x, EYE.y, EYE.z + 10, EYE.x + 1, EYE.y, EYE.z + 10], width: 1 })!;
    await frameOf(w);
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    // As a frame callback would, before the frame is drawn.
    w.marks.call(id, 'setPoints', [[EYE.x, EYE.y, EYE.z + 10, EYE.x + 2, EYE.y, EYE.z + 10, EYE.x + 2, EYE.y + 2, EYE.z + 10]]);
    w.marks.call(id, 'setWidth', [5]);
    const materials = [mesh.material as unknown as ShaderMaterial];
    const values = lastOf(handedDuring(w.scene, materials, () => w.scene.render()), `mark:${id}`);
    expect(values['look']![0]).toBe(5);
    expect(mesh.getTotalVertices()).toBe(8);
  });

  it('goes where its entity goes, is hidden with it and is gone with it', async () => {
    const w = world();
    const node = w.entity('craft', EYE.add(new Vector3(0, 0, 20)));
    const id = w.marks.create('line', { entity: 'craft', points: [0, 0, 0, 1, 0, 0] })!;
    const r = await w.drawing();
    r.update();
    const mesh = r.meshOf(id)!;
    expect(mesh.getWorldMatrix().getTranslation().subtract(node.position).length()).toBe(0);
    node.position.addInPlaceFromFloats(0, 3, 0);
    r.update();
    expect(mesh.getWorldMatrix().getTranslation().y).toBe(node.position.y);
    node.setEnabled(false);
    r.update();
    expect(mesh.isVisible).toBe(false);
    node.setEnabled(true);
    r.update();
    expect(mesh.isVisible).toBe(true);
    node.dispose();
    r.update();
    expect(w.marks.states()).toHaveLength(0);
    r.update();
    expect(r.meshOf(id)).toBeNull();
    expect(mesh.isDisposed()).toBe(true);
  });

  it('is hidden and shown by its script, and its mesh goes when it is removed', async () => {
    const w = world();
    const id = w.marks.create('points', { points: [0, 0, 1] })!;
    const r = await w.drawing();
    r.update();
    const mesh = r.meshOf(id)!;
    w.marks.call(id, 'setVisible', [false]);
    r.update();
    expect(mesh.isVisible).toBe(false);
    w.marks.call(id, 'remove', []);
    r.update();
    expect(mesh.isDisposed()).toBe(true);
  });

  it('leaves nothing in the scene when the world is left', async () => {
    const w = world();
    w.marks.create('line', { points: [0, 0, 0, 1, 0, 0] });
    w.marks.create('label', { text: 'A' });
    const r = await w.drawing();
    r.update();
    expect(w.scene.meshes.filter((m) => m.name.startsWith('mark:'))).toHaveLength(2);
    w.marks.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(w.scene.meshes.filter((m) => m.name.startsWith('mark:'))).toHaveLength(0);
    expect(w.scene.onBeforeRenderObservable.hasObservers()).toBe(false);
  });
});

describe('a mark\'s opacity, drawn', () => {
  it('multiplies a line\'s and a label\'s own alpha, and leaves their colour', async () => {
    const w = world();
    const line = w.marks.create('line', { points: [EYE.x, EYE.y, EYE.z + 10, EYE.x + 4, EYE.y, EYE.z + 10], color: { r: 1, g: 0.5, b: 0.25, a: 0.8 }, opacity: 0.5 })!;
    const label = w.marks.create('label', { text: 'A', point: { x: EYE.x, y: EYE.y, z: EYE.z + 8 }, opacity: 0.25 })!;
    let handed = await frameOf(w);
    expect(lastOf(handed, `mark:${line}`)['color']!.map((v) => +v.toFixed(6))).toEqual([1, 0.5, 0.25, 0.4]);
    expect(lastOf(handed, `mark:${label}`)['color']).toEqual([1, 1, 1, 0.25]);
    expect(w.marks.call(line, 'setOpacity', [1])).toBe(true);
    handed = await frameOf(w);
    expect(lastOf(handed, `mark:${line}`)['color']!.map((v) => +v.toFixed(6))).toEqual([1, 0.5, 0.25, 0.8]);
  });

  it('is handed to a set of points beside its size, so each point\'s own colour is faded with the rest', async () => {
    const w = world();
    const id = w.marks.create('points', { points: [EYE.x, EYE.y, EYE.z + 5, EYE.x + 1, EYE.y, EYE.z + 5], colors: [1, 0, 0, 1, 0, 1, 0, 0.5], size: 6 })!;
    expect(lastOf(await frameOf(w), `mark:${id}`)['look']).toEqual([6, 0, 1, 0]);
    w.marks.call(id, 'setOpacity', [0.125]);
    const values = lastOf(await frameOf(w), `mark:${id}`);
    expect(values['look']).toEqual([6, 0, 0.125, 0]);
    // The points' own colours stay in their buffer as they were given.
    expect([...w.scene.getMeshByName(`mark:${id}`)!.getVerticesData('color')!.slice(0, 4)]).toEqual([1, 0, 0, 1]);
  });

  it('is drawn in the frame it was set in, and a mark at 0 is not drawn at all', async () => {
    const w = world();
    const id = w.marks.create('points', { points: [EYE.x, EYE.y, EYE.z + 5] })!;
    await frameOf(w);
    const mesh = w.scene.getMeshByName(`mark:${id}`)!;
    expect(mesh.isVisible).toBe(true);
    w.marks.call(id, 'setOpacity', [0]);
    (await w.drawing()).update();
    expect(mesh.isVisible).toBe(false);
    w.marks.call(id, 'setOpacity', [0.01]);
    (await w.drawing()).update();
    expect(mesh.isVisible).toBe(true);
  });

  it('fades every point in the shader, in both languages', () => {
    for (const engineKind of ['webgpu', 'webgl2']) {
      const u = engineKind === 'webgpu' ? 'uniforms.' : '';
      const points = selectMarkShaderSources('points', engineKind);
      expect(points.vertexSource).toContain(`shown.a * ${u}look.z`);
    }
  });
});

/**
 * How much of its colour a point's fragment keeps, by the fragment shader's
 * own statements run here: `r` is how far the fragment is from the point's
 * middle (1 at the rim), `px` the point's size in device pixels. Null where
 * the shader draws nothing.
 */
function pointCoverage(engineKind: string, r: number, px: number, soft: number): number | null {
  const source = selectMarkShaderSources('points', engineKind).fragmentSource.replace(/fragmentInputs\.|uniforms\./g, '');
  const body = source.slice(source.indexOf('{', source.indexOf('main(')) + 1, source.lastIndexOf('}'));
  const kept = /vColor\.a \* (.+)\);\s*$/.exec(body.trim());
  expect(kept, `${engineKind}: the fragment's alpha is its colour's times what it keeps`).not.toBeNull();
  const statements = body
    .slice(0, body.lastIndexOf('\n', body.indexOf('vColor.a *')))
    .replace(/\b(?:float|let) (\w+) =/g, 'const $1 =')
    .replace(/\{? ?discard; ?\}?/, 'return null;');
  const run = new Function('vCorner', 'look', 'length', 'clamp', 'mix', `${statements}\nreturn ${kept![1]!};`) as (...a: unknown[]) => number | null;
  return run(
    { xy: r, z: px },
    { w: soft },
    (v: number) => v,
    (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)),
    (a: number, b: number, t: number) => a * (1 - t) + b * t,
  );
}

describe('soft points and additive marks, drawn', () => {
  const HERE = [EYE.x, EYE.y, EYE.z + 5];
  const alphaMode = (w: ReturnType<typeof world>, id: string): number => (w.scene.getMeshByName(`mark:${id}`)!.material as unknown as { alphaMode: number }).alphaMode;

  it('leave a mark that asks for neither blended over what is behind it, its points hard-edged', async () => {
    const w = world();
    const line = w.marks.create('line', { points: [...HERE, EYE.x + 4, EYE.y, EYE.z + 5] })!;
    const label = w.marks.create('label', { text: 'A', point: { x: EYE.x, y: EYE.y, z: EYE.z + 8 } })!;
    const points = w.marks.create('points', { points: HERE, size: 6 })!;
    const handed = await frameOf(w);
    for (const id of [line, label, points]) expect(alphaMode(w, id)).toBe(Constants.ALPHA_COMBINE);
    expect(lastOf(handed, `mark:${points}`)['look']).toEqual([6, 0, 1, 0]);
  });

  it('add a mark\'s light to what is behind it only where it asks, and stop when it says so', async () => {
    const w = world();
    const plain = w.marks.create('points', { points: HERE, soft: true })!;
    const ids = (['line', 'points', 'label'] as const).map((kind) => w.marks.create(kind, { points: [...HERE, EYE.x + 4, EYE.y, EYE.z + 5], text: 'A', additive: true })!);
    const r = await w.drawing();
    r.update();
    expect(alphaMode(w, plain)).toBe(Constants.ALPHA_COMBINE);
    for (const id of ids) {
      expect(alphaMode(w, id)).toBe(Constants.ALPHA_ADD);
      const material = r.meshOf(id)!.material as unknown as ShaderMaterial;
      expect(material.disableDepthWrite).toBe(true);
      expect(material.needAlphaBlending()).toBe(true);
    }
    w.marks.call(ids[1]!, 'setAdditive', [false]);
    w.marks.call(plain, 'setAdditive', [true]);
    r.update();
    expect(alphaMode(w, ids[1]!)).toBe(Constants.ALPHA_COMBINE);
    expect(alphaMode(w, ids[0]!)).toBe(Constants.ALPHA_ADD);
    expect(alphaMode(w, plain)).toBe(Constants.ALPHA_ADD);
  });

  it('hand a set of points whether it is soft beside its size and opacity, in the frame it was set in', async () => {
    const w = world();
    const id = w.marks.create('points', { points: HERE, size: 12, soft: true, opacity: 0.5 })!;
    const hard = w.marks.create('points', { points: HERE, additive: true })!;
    const handed = await frameOf(w);
    expect(lastOf(handed, `mark:${id}`)['look']).toEqual([12, 0, 0.5, 1]);
    expect(lastOf(handed, `mark:${hard}`)['look']![3]).toBe(0);
    w.marks.call(id, 'setSoft', [false]);
    expect(lastOf(await frameOf(w), `mark:${id}`)['look']).toEqual([12, 0, 0.5, 0]);
  });

  it('keep a point that is not soft a flat disc with one smoothed pixel at its edge, in both languages', () => {
    for (const engineKind of ['webgpu', 'webgl2']) {
      for (const px of [2, 6, 64]) {
        for (const r of [0, 0.25, 0.5, 0.9, 0.99, 1]) {
          expect(pointCoverage(engineKind, r, px, 0), `${engineKind} r=${r} px=${px}`).toBe(Math.min(1, Math.max(0, (1 - r) * px * 0.5)));
        }
      }
      expect(pointCoverage(engineKind, 0.5, 64, 0)).toBe(1);
      expect(pointCoverage(engineKind, 1.01, 64, 0)).toBeNull();
    }
  });

  it('fade a soft point from its whole colour at the middle to nothing at the rim, whatever its size, in both languages', () => {
    for (const engineKind of ['webgpu', 'webgl2']) {
      for (const px of [2, 6, 64]) {
        expect(pointCoverage(engineKind, 0, px, 1)).toBe(1);
        expect(pointCoverage(engineKind, 1, px, 1)).toBe(0);
        expect(pointCoverage(engineKind, 1.01, px, 1)).toBeNull();
        let last = 1;
        for (let r = 0.05; r < 1; r += 0.05) {
          const kept = pointCoverage(engineKind, r, px, 1)!;
          expect(kept, `${engineKind} r=${r}`).toBeLessThan(last);
          expect(kept).toBeGreaterThan(0);
          expect(kept).toBe(pointCoverage(engineKind, r, 2, 1));
          last = kept;
        }
        // Half its colour is gone a little under a third of the way out: a bright middle and a long faint skirt.
        expect(pointCoverage(engineKind, 0.5, px, 1)).toBeCloseTo(0.25, 12);
      }
    }
  });
});

describe('the marks\' shaders', () => {
  it('are WGSL on WebGPU and GLSL on WebGL2, for each kind', () => {
    for (const kind of ['line', 'points', 'label'] as const) {
      const gpu = selectMarkShaderSources(kind, 'webgpu');
      const gl = selectMarkShaderSources(kind, 'webgl2');
      expect(gpu.shaderLanguage).toBe(ShaderLanguage.WGSL);
      expect(gl.shaderLanguage).toBe(ShaderLanguage.GLSL);
      expect(selectMarkShaderSources(kind).shaderLanguage).toBe(ShaderLanguage.GLSL);
      expect(gpu.vertexSource).toContain('@vertex');
      expect(gl.vertexSource).toContain('gl_Position');
      // Both take the eye from the point part by part, the large from the large and the small from the small.
      expect(gpu.vertexSource).toContain('(hi - uniforms.eyeHigh) + (lo - uniforms.eyeLow)');
      expect(gl.vertexSource).toContain('(hi - eyeHigh) + (lo - eyeLow)');
    }
  });

  it('are compiled in the language of the engine the world runs on', async () => {
    const w = world({ engineKind: 'webgpu' });
    const id = w.marks.create('line', { points: [0, 0, 0, 1, 0, 0] })!;
    const r = await w.drawing();
    r.update();
    expect((r.meshOf(id)!.material as unknown as ShaderMaterial).options.shaderLanguage).toBe(ShaderLanguage.WGSL);
  });

  it('widen a line and size a dot by pixels in clip space, in both languages', () => {
    for (const engineKind of ['webgpu', 'webgl2']) {
      const u = engineKind === 'webgpu' ? 'uniforms.' : '';
      const line = selectMarkShaderSources('line', engineKind);
      expect(line.vertexSource).toContain(`(${u}look.x * 0.5)`);
      expect(line.vertexSource).toContain(`off * ${u}view4.xy * a.w`);
      expect(line.fragmentSource).toMatch(/discard/);
      expect(line.fragmentSource).toMatch(engineKind === 'webgpu' ? /dpdx/ : /dFdx/);
      const points = selectMarkShaderSources('points', engineKind);
      expect(points.vertexSource).toContain(`(size * 0.5) * ${u}view4.xy * c.w`);
      expect(points.vertexSource).toContain(`${u}look.y > 0.5`);
      const label = selectMarkShaderSources('label', engineKind);
      expect(label.vertexSource).toContain(`(1.0 - ${u}view4.w)`);
    }
  });
});

describe('what a pixel is', () => {
  it('is a CSS pixel on the visitor\'s screen, however dense the display', () => {
    const p = pixelInClip({ renderWidth: 2000, renderHeight: 1200, screenHeight: 1200, cssHeight: 600, viewportWidth: 1, viewportHeight: 1 });
    expect(p.ratio).toBe(2);
    expect(p.x).toBeCloseTo(2 / 1000, 12);
    expect(p.y).toBeCloseTo(2 / 600, 12);
  });

  it('is the picture\'s own pixel in a picture drawn at its own size', () => {
    const p = pixelInClip({ renderWidth: 512, renderHeight: 512, screenHeight: 1200, cssHeight: 600, viewportWidth: 1, viewportHeight: 1 });
    expect(p.ratio).toBe(1);
    expect(p.y).toBeCloseTo(2 / 512, 12);
  });

  it('counts only the rectangle a camera draws in', () => {
    const p = pixelInClip({ renderWidth: 1000, renderHeight: 800, screenHeight: 800, cssHeight: 800, viewportWidth: 0.25, viewportHeight: 0.5 });
    expect(p.x).toBeCloseTo(2 / 250, 12);
    expect(p.y).toBeCloseTo(2 / 400, 12);
  });

  it('puts infinity just inside the far plane, and far away where there is none', () => {
    expect(infinityDistance(1000)).toBe(990);
    expect(infinityDistance(0)).toBe(1e12);
  });
});
