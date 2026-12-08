// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A controller's model read by the headset's own loader, measured: which way it lies about the grip once it is in
// the scene. A model is made pointing along the headset's minus z; in the scene a level grip points along plus z,
// so the body of a controller, which is ahead of the hand that holds it, must lie on the plus z side.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { loadControllerModel } from '../../src/xr/vrControllerLoader';
import { CONTROLLER_PROFILES, controllerModelUrl } from '../../src/xr/vrControllerModels';
import { poseInScene } from '../../src/xr/xrPose';

const fromDisk = (async (url: string) => {
  const bytes = readFileSync(fileURLToPath(url));
  return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}) as unknown as typeof fetch;

async function measured(profile: (typeof CONTROLLER_PROFILES)[number], hand: 'left' | 'right', orientation = { x: 0, y: 0, z: 0, w: 1 }) {
  const scene = new Scene(new NullEngine());
  const before = scene.meshes.length;
  const node = await loadControllerModel(controllerModelUrl(profile, hand), hand, scene, fromDisk);
  const pose = poseInScene({ x: 0, y: 0, z: 0 }, orientation)!;
  node.place(pose.origin, pose.rotation);
  node.setEnabled(true);
  const meshes = scene.meshes.slice(before).filter((m) => m.getTotalVertices() > 0);
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    m.computeWorldMatrix(true);
    m.refreshBoundingInfo({});
    const b = m.getBoundingInfo().boundingBox;
    min = [Math.min(min[0]!, b.minimumWorld.x), Math.min(min[1]!, b.minimumWorld.y), Math.min(min[2]!, b.minimumWorld.z)];
    max = [Math.max(max[0]!, b.maximumWorld.x), Math.max(max[1]!, b.maximumWorld.y), Math.max(max[2]!, b.maximumWorld.z)];
  }
  // The lowest point of the whole model, vertex by vertex, in the scene.
  let lowest = [0, Infinity, 0];
  for (const m of meshes) {
    const positions = m.getVerticesData('position') ?? [];
    const world = m.getWorldMatrix();
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const p = Vector3.TransformCoordinates(new Vector3(positions[i]!, positions[i + 1]!, positions[i + 2]!), world);
      if (p.y < lowest[1]!) lowest = [p.x, p.y, p.z];
    }
  }
  return { node, scene, meshes, min, max, lowest, mid: [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2] };
}

describe('a controller’s model, read into the scene and held at a level grip', () => {
  for (const profile of CONTROLLER_PROFILES) {
    it(`${profile}: is the size of a thing held in a hand, lies ahead of the grip, and nothing picks it or collides with it`, async () => {
      const left = await measured(profile, 'left');
      expect(left.meshes.length).toBeGreaterThan(0);
      const size = left.max.map((v, i) => v - left.min[i]!);
      for (const s of size) {
        expect(s).toBeGreaterThan(0.02);
        expect(s).toBeLessThan(0.3);
      }
      // As measured from the files: each model's handle runs about 8 cm from the grip along the headset's plus z,
      // which is toward the wearer. In the scene that is minus z. Read without the mirror it would run ahead.
      expect(left.min[2]!).toBeLessThan(-0.07);
      expect(left.min[2]!).toBeGreaterThan(-0.09);
      if (profile !== 'oculus-touch-v3') expect(left.max[2]!).toBeLessThan(0.065);
      // The trigger is the lowest of it, just ahead of the grip.
      expect(left.lowest[1]!).toBeLessThan(-0.03);
      expect(left.lowest[2]!).toBeGreaterThan(0);
      for (const m of left.meshes) {
        expect(m.isPickable).toBe(false);
        expect(m.checkCollisions).toBe(false);
      }
    });

    it(`${profile}: a left and a right are each other’s mirror, side to side`, async () => {
      const left = await measured(profile, 'left');
      const right = await measured(profile, 'right');
      expect(left.mid[0]!).toBeCloseTo(-right.mid[0]!, 2);
      expect(left.mid[2]!).toBeCloseTo(right.mid[2]!, 2);
    });
  }

  it('turned to the right by the headset, it lies to the scene’s right', async () => {
    // A quarter turn clockwise seen from above: in the headset's coordinates, about y by minus a quarter turn.
    const s = Math.SQRT1_2;
    const turned = await measured('meta-quest-touch-plus', 'left', { x: 0, y: -s, z: 0, w: s });
    const level = await measured('meta-quest-touch-plus', 'left');
    expect(turned.mid[0]!).toBeCloseTo(level.mid[2]!, 2);
  });

  it('let go, it leaves nothing in the scene', async () => {
    const one = await measured('oculus-touch-v3', 'right');
    one.node.dispose();
    expect(one.scene.meshes.filter((m) => m.getTotalVertices() > 0)).toHaveLength(0);
  });
});
