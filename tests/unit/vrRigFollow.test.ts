// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// In a headset the visitor's view is carried by a rig, and the rig goes where the visitor's feet go. The feet are
// moved by more than the stick: a world's script puts a rider on a tram and carries them, a car's seat takes them
// with it, a teleport lands them. The rig followed only the walking step, so a rider's view stayed behind, and
// sank: each frame the script lifted the feet back to the tram and the step's fall was all the rig ever saw.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRigFollow } from '../../src/xr/vrRigFollow';

const read = (path: string): string => readFileSync(join(__dirname, '../../src', path), 'utf8');

function rig() {
  const feet = { x: 0, y: 0, z: 0 };
  const view = { x: 0, y: 0, z: 0 };
  const follow = createRigFollow(() => ({ ...feet }));
  const frame = (): void => {
    const d = follow.moved();
    view.x += d.x;
    view.y += d.y;
    view.z += d.z;
  };
  return { feet, view, follow, frame };
}

describe('the rig goes where the feet go, whatever moved them', () => {
  it('the first frame of a session moves nothing: the rig is already where the visitor stands', () => {
    const r = rig();
    r.feet.x = 40;
    r.feet.z = -12;
    r.frame();
    expect(r.view).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('a step taken inside the frame is followed', () => {
    const r = rig();
    r.frame();
    r.feet.x += 0.02;
    r.feet.z += 0.03;
    r.frame();
    expect(r.view.x).toBeCloseTo(0.02, 9);
    expect(r.view.z).toBeCloseTo(0.03, 9);
  });

  it('a world’s script that puts the visitor on a tram between frames takes the view with it', () => {
    const r = rig();
    r.frame();
    // Boarding: the script sets the visitor down in the tram, twelve metres off and half a metre up.
    r.feet.x = 12;
    r.feet.y = 0.5;
    r.frame();
    expect(r.view).toEqual({ x: 12, y: 0.5, z: 0 });
  });

  it('a rider is carried, and does not sink: the script’s lift and the step’s fall cancel, as they do for the feet', () => {
    const r = rig();
    r.frame();
    r.feet.y = 0.5;
    r.frame();
    for (let i = 0; i < 300; i++) {
      // Between frames the tram's script moves the rider along and back up to the tram's floor.
      r.feet.x += 0.1;
      r.feet.y = 0.5;
      // Inside the frame the walking step lets them fall a little, the tram's floor being no ground to it.
      r.feet.y -= 0.004;
      r.frame();
    }
    expect(r.view.x).toBeCloseTo(30, 6);
    expect(r.view.y).toBeGreaterThan(0.49);
    expect(r.view.y).toBeLessThanOrEqual(0.5);
  });

  it('a car’s seat carrying the feet, and a teleport, are followed the same way, once each', () => {
    const r = rig();
    r.frame();
    r.feet.z = 8;
    r.frame();
    r.frame();
    r.frame();
    expect(r.view.z).toBe(8);
    // A teleport asks at once, and the frame after it finds nothing left to follow.
    r.feet.x = -5;
    const d = r.follow.moved();
    expect(d.x).toBe(-5);
    r.frame();
    expect(r.view.x).toBe(0);
  });

  it('feet that are for a moment nowhere move the rig nowhere, and it picks up again from where they next are', () => {
    const r = rig();
    r.frame();
    r.feet.x = Number.NaN;
    r.frame();
    expect(r.view).toEqual({ x: 0, y: 0, z: 0 });
    r.feet.x = 3;
    r.frame();
    expect(Number.isFinite(r.view.x)).toBe(true);
    expect(r.view.x).toBe(3);
  });

  it('a session begun again starts from where the visitor then stands, not from where the last one left them', () => {
    const r = rig();
    r.frame();
    r.feet.x = 100; // walked on a screen, out of the headset
    r.follow.reset();
    r.frame();
    expect(r.view.x).toBe(0);
    r.feet.x = 101;
    r.frame();
    expect(r.view.x).toBe(1);
  });

  it('the headset’s frame and its teleport both move the rig by what the feet moved, and by nothing else', () => {
    const chunk = read('xr/xrChunk.ts');
    expect(chunk).toContain('const rigFollow = createRigFollow(');
    // Twice: after the walking step, and at once on a teleport.
    expect(chunk.match(/rigFollow\.moved\(\)/g)).toHaveLength(2);
    // The old rule, the step's own before and after, is gone.
    expect(chunk).not.toMatch(/after\.x - before\.x/);
    expect(chunk).toMatch(/onStateChange\(\(presenting\) => \{\s*if \(presenting\) rigFollow\.reset\(\);/);
  });
});
