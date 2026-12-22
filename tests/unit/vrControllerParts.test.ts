// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A controller's model moves as the controller in the hand does: its trigger and squeeze travel, its buttons go
// down, its stick tilts, and the part a finger rests on is softly lit. Each model carries, for every moving part,
// a node at rest, a node at full travel, and the node that is shown; the gamepad says how far between.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { loadControllerModel } from '../../src/xr/vrControllerLoader';
import { CONTROLLER_PROFILES, controllerModelUrl, createControllerModels, type ControllerModelNode } from '../../src/xr/vrControllerModels';
import { inputFromAddress, mixPose, partStates, type ControllerInput } from '../../src/xr/vrControllerParts';

const src = (path: string): string => readFileSync(join(__dirname, '../../src', path), 'utf8');
const button = (value = 0, touched = value > 0) => ({ pressed: value > 0.5, touched, value });
const pad = (over: Partial<Record<number, ReturnType<typeof button>>> = {}, axes = [0, 0, 0, 0]): ControllerInput => ({
  buttons: Array.from({ length: 8 }, (_, i) => over[i] ?? button()),
  axes,
});

describe('what the gamepad says of each part', () => {
  it('trigger, squeeze, the stick’s press and its two axes, the two face buttons and the thumbrest, by the standard layout', () => {
    const s = partStates('left', pad({ 0: button(0.4), 1: button(1), 3: button(1), 4: button(1), 5: button(0, true), 6: button(0, true) }, [0, 0, 1, -0.5]));
    expect(s['xr_standard_trigger_pressed']).toEqual({ value: 0.4, touched: true });
    expect(s['xr_standard_squeeze_pressed']).toEqual({ value: 1, touched: true });
    expect(s['xr_standard_thumbstick_pressed']).toEqual({ value: 1, touched: true });
    // An axis runs from one end to the other: its middle is half way.
    expect(s['xr_standard_thumbstick_xaxis_pressed']!.value).toBe(1);
    expect(s['xr_standard_thumbstick_yaxis_pressed']!.value).toBe(0.25);
    expect(s['x_button_pressed']).toEqual({ value: 1, touched: true });
    expect(s['y_button_pressed']).toEqual({ value: 0, touched: true });
    expect(s['thumbrest_pressed']).toEqual({ value: 0, touched: true });
    expect(s['a_button_pressed']).toBeUndefined();
  });

  it('the right hand’s face buttons are A and B; a stick at rest sits in the middle', () => {
    const s = partStates('right', pad({ 4: button(1) }));
    expect(s['a_button_pressed']).toEqual({ value: 1, touched: true });
    expect(s['b_button_pressed']).toEqual({ value: 0, touched: false });
    expect(s['x_button_pressed']).toBeUndefined();
    expect(s['xr_standard_thumbstick_xaxis_pressed']!.value).toBe(0.5);
    expect(s['xr_standard_thumbstick_yaxis_pressed']!.value).toBe(0.5);
    // A finger on the stick lights the stick, whichever of its three nodes carries the mesh.
    const t = partStates('right', pad({ 3: button(0, true) }));
    expect(t['xr_standard_thumbstick_xaxis_pressed']!.touched).toBe(true);
    expect(t['xr_standard_thumbstick_yaxis_pressed']!.touched).toBe(true);
  });

  it('a gamepad that says too little, or nonsense, moves nothing out of range', () => {
    expect(partStates('left', undefined)).toEqual({});
    const s = partStates('left', { buttons: [{ pressed: true, touched: true, value: 7 }], axes: [0, 0, Number.NaN, -9] });
    expect(s['xr_standard_trigger_pressed']!.value).toBe(1);
    expect(s['xr_standard_squeeze_pressed']).toEqual({ value: 0, touched: false });
    expect(s['xr_standard_thumbstick_xaxis_pressed']!.value).toBe(0.5);
    expect(s['xr_standard_thumbstick_yaxis_pressed']!.value).toBe(0);
  });

  it('between rest and full travel: the place goes straight across, the turn the short way round', () => {
    const rest = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    const full = { position: { x: 1, y: -2, z: 4 }, rotation: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } };
    expect(mixPose(rest, full, 0)).toEqual(rest);
    const half = mixPose(rest, full, 0.5);
    expect(half.position).toEqual({ x: 0.5, y: -1, z: 2 });
    // Half of a quarter turn about x.
    expect(half.rotation.x).toBeCloseTo(Math.sin(Math.PI / 8), 6);
    expect(half.rotation.w).toBeCloseTo(Math.cos(Math.PI / 8), 6);
    const end = mixPose(rest, full, 1);
    expect(end.rotation.x).toBeCloseTo(Math.SQRT1_2, 6);
    // The same turn written the other way round is not gone the long way to.
    const other = mixPose(rest, { position: full.position, rotation: { x: -Math.SQRT1_2, y: 0, z: 0, w: -Math.SQRT1_2 } }, 0.5);
    expect(Math.abs(other.rotation.x)).toBeCloseTo(Math.sin(Math.PI / 8), 6);
    expect(Math.hypot(other.rotation.x, other.rotation.y, other.rotation.z, other.rotation.w)).toBeCloseTo(1, 6);
  });
});

const fromDisk = (async (url: string) => {
  const bytes = readFileSync(fileURLToPath(url));
  return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}) as unknown as typeof fetch;

async function loaded(profile: (typeof CONTROLLER_PROFILES)[number], hand: 'left' | 'right') {
  const scene = new Scene(new NullEngine());
  const node = await loadControllerModel(controllerModelUrl(profile, hand), hand, scene, fromDisk);
  node.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  node.setEnabled(true);
  const mesh = (name: string): AbstractMesh => scene.meshes.find((m) => m.name === name)!;
  /** Where a part's mesh is in the scene: the middle of its points. */
  const middle = (name: string): Vector3 => {
    const m = mesh(name);
    for (const n of scene.meshes) n.computeWorldMatrix(true);
    for (const n of scene.transformNodes) n.computeWorldMatrix(true);
    m.computeWorldMatrix(true);
    const positions = m.getVerticesData('position')!;
    const sum = new Vector3(0, 0, 0);
    for (let i = 0; i + 2 < positions.length; i += 3) sum.addInPlace(Vector3.TransformCoordinates(new Vector3(positions[i]!, positions[i + 1]!, positions[i + 2]!), m.getWorldMatrix()));
    return sum.scale(3 / positions.length);
  };
  return { node, scene, mesh, middle };
}

describe('the real models, moved by a gamepad', () => {
  for (const profile of ['meta-quest-touch-plus', 'oculus-touch-v3', 'meta-quest-touch-pro'] as const) {
    it(`${profile}: every part the gamepad speaks of is found in the model, and each moves when its input does and only then`, async () => {
      const c = await loaded(profile, 'left');
      expect(c.node.parts?.().sort()).toEqual(
        ['thumbrest_pressed', 'x_button_pressed', 'xr_standard_squeeze_pressed', 'xr_standard_thumbstick_pressed', 'xr_standard_thumbstick_xaxis_pressed', 'xr_standard_thumbstick_yaxis_pressed', 'xr_standard_trigger_pressed', 'y_button_pressed'].sort(),
      );
      c.node.setInput!(partStates('left', pad()));
      const rest = { trigger: c.middle('trigger'), squeeze: c.middle('squeeze'), x: c.middle('x_button'), y: c.middle('y_button'), stick: c.middle('thumbstick') };
      // The trigger pulled all the way: it has moved, by millimetres not metres, and nothing else has.
      c.node.setInput!(partStates('left', pad({ 0: button(1) })));
      const pulled = Vector3.Distance(c.middle('trigger'), rest.trigger);
      expect(pulled).toBeGreaterThan(0.001);
      expect(pulled).toBeLessThan(0.03);
      expect(Vector3.Distance(c.middle('squeeze'), rest.squeeze)).toBeLessThan(1e-6);
      expect(Vector3.Distance(c.middle('x_button'), rest.x)).toBeLessThan(1e-6);
      // Half way is between the two.
      c.node.setInput!(partStates('left', pad({ 0: button(0.5) })));
      const half = Vector3.Distance(c.middle('trigger'), rest.trigger);
      expect(half).toBeGreaterThan(pulled * 0.2);
      expect(half).toBeLessThan(pulled * 0.8);
      // Let go, it is back where it was.
      c.node.setInput!(partStates('left', pad()));
      expect(Vector3.Distance(c.middle('trigger'), rest.trigger)).toBeLessThan(1e-6);
      // Squeeze, and each face button.
      c.node.setInput!(partStates('left', pad({ 1: button(1), 4: button(1) })));
      expect(Vector3.Distance(c.middle('squeeze'), rest.squeeze)).toBeGreaterThan(0.0005);
      expect(Vector3.Distance(c.middle('x_button'), rest.x)).toBeGreaterThan(0.0002);
      expect(Vector3.Distance(c.middle('y_button'), rest.y)).toBeLessThan(1e-6);
    });

    it(`${profile}: the stick tilts with its axes, opposite ways for opposite pushes, and goes down when pressed`, async () => {
      const c = await loaded(profile, 'right');
      c.node.setInput!(partStates('right', pad()));
      const rest = c.middle('thumbstick');
      c.node.setInput!(partStates('right', pad({}, [0, 0, 1, 0])));
      const right = c.middle('thumbstick').subtract(rest);
      c.node.setInput!(partStates('right', pad({}, [0, 0, -1, 0])));
      const left = c.middle('thumbstick').subtract(rest);
      expect(right.length()).toBeGreaterThan(0.0005);
      expect(Vector3.Dot(right.normalizeToNew(), left.normalizeToNew())).toBeLessThan(-0.5);
      c.node.setInput!(partStates('right', pad({}, [0, 0, 0, 1])));
      const back = c.middle('thumbstick').subtract(rest);
      expect(back.length()).toBeGreaterThan(0.0005);
      expect(Math.abs(Vector3.Dot(back.normalizeToNew(), right.normalizeToNew()))).toBeLessThan(0.6);
      c.node.setInput!(partStates('right', pad({ 3: button(1) })));
      expect(c.middle('thumbstick').subtract(rest).length()).toBeGreaterThan(0.0002);
    });
  }

  it('the part a finger rests on is lit, and only that part, and stops being lit when the finger lifts', async () => {
    const c = await loaded('meta-quest-touch-plus', 'right');
    c.node.setInput!(partStates('right', pad()));
    const plain = c.mesh('a_button').material;
    expect(plain).toBeTruthy();
    expect(c.mesh('trigger').material).toBe(plain);
    c.node.setInput!(partStates('right', pad({ 4: button(0, true) })));
    const lit = c.mesh('a_button').material as unknown as { emissiveColor: { r: number; g: number; b: number } };
    expect(lit).not.toBe(plain);
    expect(lit.emissiveColor.r + lit.emissiveColor.g + lit.emissiveColor.b).toBeGreaterThan(0.2);
    // Soft: a tint, not a lamp.
    expect(Math.max(lit.emissiveColor.r, lit.emissiveColor.g, lit.emissiveColor.b)).toBeLessThanOrEqual(0.6);
    expect(c.mesh('b_button').material).toBe(plain);
    expect(c.mesh('trigger').material).toBe(plain);
    expect(c.mesh('controller_mesh').material).toBe(plain);
    c.node.setInput!(partStates('right', pad()));
    expect(c.mesh('a_button').material).toBe(plain);
    // A finger on the stick lights the stick once, though three of its nodes say so.
    c.node.setInput!(partStates('right', pad({ 3: button(0, true) })));
    expect(c.mesh('thumbstick').material).not.toBe(plain);
    // Let go of the model, and what it made to light its parts goes with it.
    const before = c.scene.materials.length;
    c.node.dispose();
    expect(c.scene.materials.length).toBeLessThan(before);
    expect(c.scene.materials.filter((m) => m.name.startsWith('vr-controller-touch'))).toHaveLength(0);
  });

  it('the general model moves its trigger, squeeze and stick too', async () => {
    const c = await loaded('generic-trigger-squeeze-thumbstick', 'left');
    expect(c.node.parts?.()).toEqual(expect.arrayContaining(['xr_standard_trigger_pressed', 'xr_standard_squeeze_pressed', 'xr_standard_thumbstick_xaxis_pressed']));
    c.node.setInput!(partStates('left', pad()));
    const rest = c.middle('trigger');
    c.node.setInput!(partStates('left', pad({ 0: button(1) })));
    expect(Vector3.Distance(c.middle('trigger'), rest)).toBeGreaterThan(0.0005);
  });
});

describe('in a session, and on the flat preview', () => {
  it('what the hand’s gamepad says each frame reaches the model that is shown', async () => {
    const got: unknown[] = [];
    const node: ControllerModelNode = { place: () => undefined, setEnabled: () => undefined, dispose: () => undefined, setInput: (s) => void got.push(s) };
    const models = createControllerModels({ load: async () => node });
    const grip = { origin: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    models.show('left', ['meta-quest-touch-plus'], grip, pad({ 0: button(1) }));
    await new Promise((r) => setTimeout(r, 0));
    models.show('left', ['meta-quest-touch-plus'], grip, pad({ 0: button(1) }));
    expect(got).toHaveLength(1);
    expect((got[0] as Record<string, { value: number }>)['xr_standard_trigger_pressed']!.value).toBe(1);
    // A headset that gives no gamepad leaves the model at rest and still shows it.
    expect(models.show('left', ['meta-quest-touch-plus'], grip)).toBe(true);
    const chunk = src('xr/xrChunk.ts');
    expect(chunk).toMatch(/controllers\.show\(hand, h\?\.profiles, grip, h\?\.input\)/);
  });

  it('an address can press, tilt and touch, so a moved model is looked at without a headset', () => {
    const left = inputFromAddress('?press=trigger,x&squeeze=0.5&stick=0.8,-1&touch=y,thumbrest', 'left')!;
    expect(left.buttons[0]).toEqual({ pressed: true, touched: true, value: 1 });
    expect(left.buttons[1]).toEqual({ pressed: false, touched: true, value: 0.5 });
    expect(left.buttons[4]!.value).toBe(1);
    expect(left.buttons[5]).toEqual({ pressed: false, touched: true, value: 0 });
    expect(left.buttons[6]!.touched).toBe(true);
    expect(left.axes.slice(2)).toEqual([0.8, -1]);
    // The first face button is X on the left and A on the right; either name presses it on either hand.
    expect(inputFromAddress('?press=a', 'left')!.buttons[4]!.value).toBe(1);
    expect(inputFromAddress('?touch=stick', 'right')!.buttons[3]!.touched).toBe(true);
    expect(inputFromAddress('?trigger=0.25', 'right')!.buttons[0]!.value).toBe(0.25);
    // Nothing asked, nothing pressed; nonsense presses nothing.
    expect(inputFromAddress('?vr-panel=preview', 'left')).toBeNull();
    expect(inputFromAddress('?press=warp&stick=x,y&trigger=lots', 'left')!.buttons.every((b) => b?.value === 0)).toBe(true);
    const preview = src('xr/vrControllerPreview.ts');
    expect(preview).toContain('inputFromAddress(search, hand)');
    expect(preview).toMatch(/node\.setInput\?\.\(partStates\(hand, [a-z]+\)\)/);
  });
});
