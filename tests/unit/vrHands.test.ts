// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A visitor in a headset sees where their hands are. Each controller the
 * headset reports is drawn as a small plain shape at its place, pointing
 * the way it points, whatever the world lets that hand do: a hand with no
 * ray of its own is still a hand. The shapes are made in the page; nothing
 * is fetched for them.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { createVrPointer, type VrPointerAffordanceLike, type VrPointerDeps, type VrPointerHandFrame } from '../../src/xr/vrPointer';
import { createVrPointerAffordance } from '../../src/xr/vrPointerAffordance';

const frame = (hand: 'left' | 'right', over: Partial<VrPointerHandFrame> = {}): VrPointerHandFrame => ({
  hand,
  origin: { x: hand === 'left' ? -0.2 : 0.2, y: 1.1, z: 0.3 },
  direction: { x: 0, y: 0, z: 1 },
  trigger: false,
  present: true,
  ...over,
});

function pointer(config: VrPointerDeps['config'], withHands = true) {
  const showHand = vi.fn();
  const hideHand = vi.fn();
  const affordance: VrPointerAffordanceLike = {
    showRay: () => {},
    hideRay: () => {},
    showPortalFocus: () => {},
    clearPortalFocus: () => {},
    showTeleportTarget: () => {},
    hideTeleportTarget: () => {},
    ...(withHands ? { showHand, hideHand } : {}),
  };
  const vr = createVrPointer({
    config,
    makeRay: () => ({}) as never,
    pickPortal: () => null,
    getPortals: () => [],
    pickGround: () => null,
    getWalkableMeshes: () => [],
    navigate: () => {},
    teleport: () => {},
    affordance,
    reachPortalM: 10,
    reachTeleportM: 10,
  });
  return { vr, showHand, hideHand };
}

describe('each controller the headset reports is drawn', () => {
  it('whatever the world lets that hand do: a hand with no ray is still shown where it is', () => {
    const { vr, showHand } = pointer({ left: 'none', right: 'ui' });
    vr.update([frame('left'), frame('right')]);
    expect(showHand).toHaveBeenCalledTimes(2);
    expect(showHand).toHaveBeenCalledWith('left', { x: -0.2, y: 1.1, z: 0.3 }, { x: 0, y: 0, z: 1 });
    expect(showHand).toHaveBeenCalledWith('right', { x: 0.2, y: 1.1, z: 0.3 }, { x: 0, y: 0, z: 1 });
  });

  it('a controller that is put down or lost is put away, and all are when the session ends', () => {
    const { vr, showHand, hideHand } = pointer({ left: 'teleport', right: 'ui' });
    vr.update([frame('left'), frame('right', { present: false })]);
    expect(showHand).toHaveBeenCalledTimes(1);
    expect(hideHand).toHaveBeenCalledWith('right');
    hideHand.mockClear();
    vr.clear();
    expect(hideHand).toHaveBeenCalledWith('left');
    expect(hideHand).toHaveBeenCalledWith('right');
  });

  it('a surface that draws no hands is still driven as before', () => {
    const { vr } = pointer({ left: 'none', right: 'ui' }, false);
    expect(() => {
      vr.update([frame('left'), frame('right')]);
      vr.clear();
    }).not.toThrow();
  });
});

describe('the shape drawn for a controller', () => {
  const scene = (): { scene: Scene; dispose(): void } => {
    const engine = new NullEngine();
    return { scene: new Scene(engine), dispose: () => engine.dispose() };
  };

  it('stands at the controller, a hand\'s size, and is nothing a ray or a foot can touch', () => {
    const s = scene();
    const a = createVrPointerAffordance(s.scene);
    a.showHand!('left', { x: -0.2, y: 1.1, z: 0.3 }, { x: 0, y: 0, z: 1 });
    const mesh = s.scene.getMeshByName('vrptr:left:hand')!;
    expect(mesh).not.toBeNull();
    expect(mesh.isEnabled()).toBe(true);
    expect(mesh.isPickable).toBe(false);
    expect(mesh.checkCollisions).toBe(false);
    expect(mesh.position.asArray().map((v) => Math.round(v * 100) / 100)).toEqual([-0.2, 1.1, 0.3]);
    const size = mesh.getBoundingInfo().boundingBox.extendSize.scale(2);
    for (const side of [size.x, size.y, size.z]) {
      expect(side).toBeGreaterThan(0.02);
      expect(side).toBeLessThan(0.2);
    }
    // One shape a hand, made once and moved after.
    a.showHand!('left', { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 });
    expect(s.scene.meshes.filter((m) => m.name === 'vrptr:left:hand')).toHaveLength(1);
    expect(mesh.position.asArray()).toEqual([0, 1, 0]);
    a.hideHand!('left');
    expect(mesh.isEnabled()).toBe(false);
    a.showHand!('right', { x: 0.2, y: 1.1, z: 0.3 }, { x: 0, y: 0, z: 1 });
    a.dispose();
    expect(s.scene.getMeshByName('vrptr:left:hand')).toBeNull();
    expect(s.scene.getMeshByName('vrptr:right:hand')).toBeNull();
    s.dispose();
  });

  it('is made in the page: the code that draws it loads no model and names no address', () => {
    const source = readFileSync(join(__dirname, '../../src/xr/vrPointerAffordance.ts'), 'utf8');
    expect(source).not.toMatch(/https?:\/\//);
    expect(source).not.toMatch(/SceneLoader|ImportMesh|LoadAssetContainer|webXRInput|motionController/i);
  });
});

describe('where the controller is drawn and where its ray starts', () => {
  it('the shape is at the grip, where the hand holds it; the ray is from where it points', () => {
    const { vr, showHand } = pointer({ left: 'none', right: 'ui' });
    vr.update([frame('right', { grip: { origin: { x: 0.2, y: 1.0, z: 0.25 }, direction: { x: 0, y: -0.5, z: 0.866 } } })]);
    expect(showHand).toHaveBeenCalledWith('right', { x: 0.2, y: 1.0, z: 0.25 }, { x: 0, y: -0.5, z: 0.866 });
  });

  it('a headset that reports no grip has the shape drawn where the ray starts', () => {
    const { vr, showHand } = pointer({ left: 'none', right: 'ui' });
    vr.update([frame('right')]);
    expect(showHand).toHaveBeenCalledWith('right', { x: 0.2, y: 1.1, z: 0.3 }, { x: 0, y: 0, z: 1 });
  });

  it('the chunk takes both poses across by the one conversion, and reads the grip where there is one', () => {
    const chunk = readFileSync(join(__dirname, '../../src/xr/xrChunk.ts'), 'utf8');
    expect(chunk).toContain("poseInScene(pose?.transform?.position, pose?.transform?.orientation)");
    expect(chunk).toMatch(/src\.gripSpace \? frame\.getPose\(src\.gripSpace, refSpace\)/);
    // No pose is taken across by hand any more: the unmirrored forward is gone.
    expect(chunk).not.toMatch(/new Vector3\(0, 0, -1\)\.applyRotationQuaternion/);
  });
});
