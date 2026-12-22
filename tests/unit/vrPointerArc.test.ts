// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A hand's ray in a headset: drawn only when it points at something it can act on, and a teleport that is an arc
// held on the trigger and taken on its release. The pointer's logic is driven here with plain stand-ins; what a
// visitor sees in the headset is looked at in the headset.
import { describe, expect, it, vi } from 'vitest';
import { createVrPointer, teleportArc, type VrPointerDeps, type VrPointerHandFrame, type VrVec3 } from '../../src/xr/vrPointer';

interface FakeRay {
  o: VrVec3;
  d: VrVec3;
  len: number;
}

function rig(o: { ground?: boolean; portal?: boolean; entity?: string | null; acts?: (id: string) => boolean; config?: VrPointerDeps['config'] } = {}) {
  const rays: Array<{ hand: string; part: number; origin: VrVec3; direction: VrVec3; length: number }> = [];
  const hidden: Array<{ hand: string; from: number }> = [];
  const disc: { at: VrVec3 | null } = { at: null };
  const teleport = vi.fn();
  const navigate = vi.fn();
  const clickEntity = vi.fn();
  const makeRay = vi.fn((origin: VrVec3, direction: VrVec3, len: number): FakeRay => {
    const n = Math.hypot(direction.x, direction.y, direction.z) || 1;
    return { o: origin, d: { x: direction.x / n, y: direction.y / n, z: direction.z / n }, len };
  });
  const deps: VrPointerDeps = {
    config: o.config ?? { left: 'teleport', right: 'ui' },
    makeRay: makeRay as unknown as VrPointerDeps['makeRay'],
    pickPortal: (() => (o.portal ? { candidate: { link: { label: 'To B', resolvedHref: 'https://host/b.veml' } }, mesh: {} } : null)) as unknown as VrPointerDeps['pickPortal'],
    getPortals: () => [],
    // Level ground at height 0, everywhere, when there is ground at all.
    pickGround: ((ray: FakeRay) => {
      if (o.ground === false || ray.d.y >= 0) return null;
      const t = -ray.o.y / ray.d.y;
      if (t < 0 || t > ray.len) return null;
      return { point: { x: ray.o.x + ray.d.x * t, y: 0, z: ray.o.z + ray.d.z * t }, mesh: {} };
    }) as unknown as VrPointerDeps['pickGround'],
    getWalkableMeshes: () => [],
    navigate,
    teleport,
    pickEntity: () => o.entity ?? null,
    clickEntity,
    ...(o.acts ? { canActOn: o.acts } : {}),
    affordance: {
      showRay: (hand, origin, direction, length, part = 0) => void rays.push({ hand, part, origin, direction, length }),
      hideRay: (hand, from = 0) => void hidden.push({ hand, from }),
      showPortalFocus: () => undefined,
      clearPortalFocus: () => undefined,
      showTeleportTarget: (_hand, point, valid) => void (disc.at = valid ? point : null),
      hideTeleportTarget: () => void (disc.at = null),
    },
    reachPortalM: 50,
    reachTeleportM: 50,
  };
  return { deps, rays, hidden, disc, teleport, navigate, clickEntity, makeRay };
}

const hand = (h: 'left' | 'right', over: Partial<VrPointerHandFrame> = {}): VrPointerHandFrame => ({
  hand: h,
  origin: { x: 0, y: 1.2, z: 0 },
  direction: { x: 0, y: 0, z: 1 },
  trigger: false,
  present: true,
  ...over,
});

describe('the arc a teleport is aimed along', () => {
  it('leaves the hand the way it points and falls, each piece steeper than the last', () => {
    const arc = teleportArc({ x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 1 });
    expect(arc.length).toBeGreaterThan(8);
    expect(arc[0]).toEqual({ x: 0, y: 1.2, z: 0 });
    for (let i = 2; i < arc.length; i++) {
      const before = arc[i - 1]!.y - arc[i - 2]!.y;
      const now = arc[i]!.y - arc[i - 1]!.y;
      expect(now, `piece ${i}`).toBeLessThan(before);
      expect(arc[i]!.z).toBeGreaterThan(arc[i - 1]!.z);
    }
    // It never drifts sideways from where the hand points.
    expect(arc.every((p) => p.x === 0)).toBe(true);
  });

  it('a hand pointing up still comes down: the arc reaches below where it began', () => {
    const arc = teleportArc({ x: 0, y: 1.2, z: 0 }, { x: 0, y: 0.7, z: 0.7 });
    expect(Math.max(...arc.map((p) => p.y))).toBeGreaterThan(1.5);
    expect(arc.at(-1)!.y).toBeLessThan(0);
  });
});

describe('teleporting: held on the trigger, taken on its release', () => {
  it('a hand at rest draws nothing and looks for nowhere to land', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left')]);
    expect(r.rays).toEqual([]);
    expect(r.disc.at).toBeNull();
    expect(r.makeRay).not.toHaveBeenCalled();
    expect(r.hidden.some((h) => h.hand === 'left' && h.from === 0)).toBe(true);
  });

  it('pressing draws the arc to a disc on the ground ahead, and goes nowhere yet', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true })]);
    expect(r.teleport).not.toHaveBeenCalled();
    expect(r.disc.at).not.toBeNull();
    expect(r.disc.at!.y).toBe(0);
    // A level hand at chest height lands a few metres ahead, not at the feet and not at the horizon.
    expect(r.disc.at!.z).toBeGreaterThan(2);
    expect(r.disc.at!.z).toBeLessThan(12);
    // The arc is several pieces, numbered from the hand, and it bends: the last points lower than the first.
    const parts = r.rays.filter((x) => x.hand === 'left');
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.map((x) => x.part)).toEqual(parts.map((_, i) => i));
    expect(parts.at(-1)!.direction.y).toBeLessThan(parts[0]!.direction.y);
    // It stops at the disc: the last piece ends on the ground, and pieces past it are put away.
    const last = parts.at(-1)!;
    const n = Math.hypot(last.direction.x, last.direction.y, last.direction.z);
    expect(last.origin.y + (last.direction.y / n) * last.length).toBeCloseTo(0, 3);
    expect(r.hidden.at(-1)).toEqual({ hand: 'left', from: parts.length });
  });

  it('holding goes nowhere; letting go goes to the disc, once, and puts the arc away', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true })]);
    p.update([hand('left', { trigger: true })]);
    expect(r.teleport).not.toHaveBeenCalled();
    const at = { ...r.disc.at! };
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).toHaveBeenCalledTimes(1);
    expect(r.teleport).toHaveBeenCalledWith(at);
    expect(r.disc.at).toBeNull();
    expect(r.hidden.at(-1)).toEqual({ hand: 'left', from: 0 });
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).toHaveBeenCalledTimes(1);
  });

  it('where the hand points when it lets go is what counts, not where it pointed when it pressed', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true })]);
    p.update([hand('left', { trigger: true, direction: { x: 1, y: 0, z: 0 } })]);
    p.update([hand('left', { trigger: false, direction: { x: 1, y: 0, z: 0 } })]);
    const to = r.teleport.mock.calls[0]![0] as VrVec3;
    expect(to.x).toBeGreaterThan(2);
    expect(Math.abs(to.z)).toBeLessThan(0.001);
  });

  it('let go over nothing to stand on: the arc was drawn, no disc, and the visitor stays where they are', () => {
    const r = rig({ ground: false });
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true })]);
    expect(r.rays.length).toBeGreaterThan(3);
    expect(r.disc.at).toBeNull();
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).not.toHaveBeenCalled();
    expect(r.hidden.at(-1)).toEqual({ hand: 'left', from: 0 });
  });

  it('a hand that goes away mid-aim takes nobody anywhere', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true })]);
    p.update([hand('left', { trigger: false, present: false })]);
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).not.toHaveBeenCalled();
    expect(r.disc.at).toBeNull();
  });

  it('a hand on the bar’s panel is pressing the panel: its trigger starts no teleport', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: false, onPanel: true })]);
    // Its ray is drawn, straight, since the panel is something it can act on.
    expect(r.rays.filter((x) => x.hand === 'left')).toHaveLength(1);
    expect(r.disc.at).toBeNull();
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).not.toHaveBeenCalled();
  });
});

describe('a trigger that pressed the bar’s panel presses nothing else until it is let go', () => {
  it('the panel goes away under a held trigger: no teleport is begun, and none is taken when it is let go', () => {
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { onPanel: true })]);
    // The press closed the panel; the trigger is still down, and the hand now points at the world.
    p.update([hand('left', { trigger: true })]);
    expect(r.disc.at).toBeNull();
    p.update([hand('left', { trigger: false })]);
    expect(r.teleport).not.toHaveBeenCalled();
    // Pressed afresh, it aims as ever.
    p.update([hand('left', { trigger: true })]);
    expect(r.disc.at).not.toBeNull();
  });

  it('nor does a pointing hand click what was behind the panel', () => {
    const r = rig({ entity: 'car-1' });
    const p = createVrPointer(r.deps);
    p.update([hand('right', { onPanel: true })]);
    p.update([hand('right', { trigger: true })]);
    expect(r.clickEntity).not.toHaveBeenCalled();
    p.update([hand('right', { trigger: false })]);
    p.update([hand('right', { trigger: true })]);
    expect(r.clickEntity).toHaveBeenCalledTimes(1);
  });
});

describe('a pointing hand’s ray is drawn only when it points at something it can act on', () => {
  const shownFor = (r: ReturnType<typeof rig>): boolean => r.rays.some((x) => x.hand === 'right');

  it('at nothing: no ray', () => {
    const r = rig();
    createVrPointer(r.deps).update([hand('right')]);
    expect(shownFor(r)).toBe(false);
    expect(r.hidden.some((h) => h.hand === 'right' && h.from === 0)).toBe(true);
  });

  it('at a door to another world: a ray', () => {
    const r = rig({ portal: true });
    createVrPointer(r.deps).update([hand('right')]);
    expect(shownFor(r)).toBe(true);
  });

  it('at a thing that answers a press: a ray; at a thing that does not: none', () => {
    const acts = (id: string): boolean => id === 'car-1';
    const car = rig({ entity: 'car-1', acts });
    createVrPointer(car.deps).update([hand('right')]);
    expect(shownFor(car)).toBe(true);
    const wall = rig({ entity: 'wall', acts });
    createVrPointer(wall.deps).update([hand('right')]);
    expect(shownFor(wall)).toBe(false);
  });

  it('where nobody can say what answers a press, anything under the ray counts', () => {
    const r = rig({ entity: 'anything' });
    createVrPointer(r.deps).update([hand('right')]);
    expect(shownFor(r)).toBe(true);
  });

  it('on the bar’s panel: a ray, and the world behind the panel is not pressed', () => {
    const r = rig({ entity: 'car-1' });
    const p = createVrPointer(r.deps);
    p.update([hand('right', { onPanel: true })]);
    expect(shownFor(r)).toBe(true);
    p.update([hand('right', { onPanel: true, trigger: true })]);
    expect(r.clickEntity).not.toHaveBeenCalled();
    expect(p.aimed()).toBeNull();
  });

  it('the pointer says what the pointing hand is on, for the press that goes to the world', () => {
    const r = rig({ entity: 'tram-hill' });
    const p = createVrPointer(r.deps);
    expect(p.aimed()).toBeNull();
    p.update([hand('left'), hand('right')]);
    expect(p.aimed()).toBe('tram-hill');
    // A hand that goes away is on nothing.
    p.update([hand('left'), hand('right', { present: false })]);
    expect(p.aimed()).toBeNull();
  });

  it('a hidden ray still presses: the trigger on a thing clicks it as before', () => {
    const r = rig({ entity: 'wall', acts: () => false });
    const p = createVrPointer(r.deps);
    p.update([hand('right')]);
    p.update([hand('right', { trigger: true })]);
    expect(r.clickEntity).toHaveBeenCalledWith('wall');
  });
});

describe('a hand pointed up at the sky is not aiming anywhere', () => {
  it('steeper than the angle that throws farthest, the arc is drawn and lands nowhere: letting go stays put', () => {
    // Above half way to straight up a steeper aim only lands nearer, so it says nothing a lower one cannot;
    // and pointing at the sky is how a visitor says "nowhere".
    const r = rig();
    const p = createVrPointer(r.deps);
    p.update([hand('left', { trigger: true, direction: { x: 0, y: 10, z: 1 } })]);
    expect(r.rays.length).toBeGreaterThan(3);
    expect(r.disc.at).toBeNull();
    p.update([hand('left', { trigger: false, direction: { x: 0, y: 10, z: 1 } })]);
    expect(r.teleport).not.toHaveBeenCalled();
    // Lowered again while still held, it aims as ever.
    p.update([hand('left', { trigger: true, direction: { x: 0, y: 0.5, z: 1 } })]);
    expect(r.disc.at).not.toBeNull();
  });

  it('up to that angle it lands, and the farthest throw is at it', () => {
    const land = (y: number): number => {
      const r = rig();
      createVrPointer(r.deps).update([hand('left', { trigger: true, direction: { x: 0, y, z: 1 } })]);
      return r.disc.at?.z ?? -1;
    };
    expect(land(0)).toBeGreaterThan(2);
    expect(land(0.9)).toBeGreaterThan(land(0.3));
    expect(land(0.9)).toBeGreaterThan(5);
    expect(land(1.2)).toBe(-1);
  });
});
