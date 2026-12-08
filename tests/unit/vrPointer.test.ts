// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier: VR pointers. The pure per-hand pointer logic
// (`src/xr/vrPointer.ts`) is Babylon-free with every Babylon-touching bit
// INJECTED — so these tests drive it with plain fakes AND with the REAL
// `pickPortal` (proving the VR portal pick is the SAME raycast, not a
// fork). Headless has NO XR controller — live pointing/select/teleport are
// MANUAL; here we prove the config/routing/dispatch that ARE testable.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import {
  pickPortal,
  pickGroundPoint,
  PORTAL_MAX_REACH_M,
  TELEPORT_MAX_REACH_M,
  type PortalCandidate,
} from '../../src/interaction/portalPicker';
import {
  createVrPointer,
  resolveVrPointerConfig,
  type VrPointerAffordanceLike,
  type VrPointerDeps,
  type VrPointerHandFrame,
} from '../../src/xr/vrPointer';

// --- resolveVrPointerConfig (parse + defaults) ------------------------------

describe('resolveVrPointerConfig (Story 5.3 — per-hand modes + defaults)', () => {
  it('maps ui / teleport / none per hand', () => {
    expect(resolveVrPointerConfig({ leftVrPointer: 'ui', rightVrPointer: 'teleport' })).toEqual({
      left: 'ui',
      right: 'teleport',
    });
    expect(resolveVrPointerConfig({ leftVrPointer: 'none', rightVrPointer: 'none' })).toEqual({
      left: 'none',
      right: 'none',
    });
  });

  it('lowercases + quote-strips (Unity .ToLower().Replace(\\", ...))', () => {
    expect(resolveVrPointerConfig({ leftVrPointer: '"UI"', rightVrPointer: ' Teleport ' })).toEqual({
      left: 'ui',
      right: 'teleport',
    });
  });

  it('a world that says nothing: the left hand teleports and the right points and selects', () => {
    expect(resolveVrPointerConfig(undefined)).toEqual({ left: 'teleport', right: 'ui' });
    expect(resolveVrPointerConfig({})).toEqual({ left: 'teleport', right: 'ui' });
  });

  it('a world that wants no ray on a hand says so, and is heard', () => {
    expect(resolveVrPointerConfig({ leftVrPointer: 'none' })).toEqual({ left: 'none', right: 'ui' });
  });

  it('an UNKNOWN value falls back to that hand default (no throw)', () => {
    expect(resolveVrPointerConfig({ leftVrPointer: 'wobble', rightVrPointer: 'zap' })).toEqual({
      left: 'teleport', // left default
      right: 'ui', // right default
    });
  });

  it('resolves each hand INDEPENDENTLY', () => {
    expect(resolveVrPointerConfig({ leftVrPointer: 'teleport' })).toEqual({
      left: 'teleport',
      right: 'ui', // right absent → default ui
    });
  });
});

// --- Test rig: a scene + fakes wiring the REAL pickPortal/pickGroundPoint ----

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** A recording affordance (in-world visuals are MANUAL — we assert the calls). */
function recordingAffordance(): VrPointerAffordanceLike & {
  portalFocus: Record<string, string | null>;
  teleportShown: Record<string, boolean>;
} {
  const portalFocus: Record<string, string | null> = { left: null, right: null };
  const teleportShown: Record<string, boolean> = { left: false, right: false };
  return {
    portalFocus,
    teleportShown,
    showRay: () => {},
    hideRay: () => {},
    showPortalFocus: (hand, _mesh, label) => {
      portalFocus[hand] = label;
    },
    clearPortalFocus: (hand) => {
      portalFocus[hand] = null;
    },
    showTeleportTarget: (hand, _p, valid) => {
      teleportShown[hand] = valid;
    },
    hideTeleportTarget: (hand) => {
      teleportShown[hand] = false;
    },
  };
}

function hand(
  h: 'left' | 'right',
  overrides: Partial<VrPointerHandFrame> = {},
): VrPointerHandFrame {
  return {
    hand: h,
    origin: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 0, z: 1 },
    trigger: false,
    present: true,
    ...overrides,
  };
}

interface Rig {
  deps: VrPointerDeps;
  navigate: ReturnType<typeof vi.fn>;
  teleport: ReturnType<typeof vi.fn>;
  affordance: ReturnType<typeof recordingAffordance>;
  makeRay: ReturnType<typeof vi.fn>;
}

function makeRig(scene: Scene, config: VrPointerDeps['config'], portals: PortalCandidate[], walkable: import('@babylonjs/core/Meshes/abstractMesh').AbstractMesh[]): Rig {
  const navigate = vi.fn();
  const teleport = vi.fn();
  const affordance = recordingAffordance();
  // The REAL Ray factory — so the REAL pickPortal/pickGroundPoint run.
  const makeRay = vi.fn(
    (o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, len: number) =>
      new Ray(new Vector3(o.x, o.y, o.z), new Vector3(d.x, d.y, d.z).normalize(), len),
  );
  const deps: VrPointerDeps = {
    config,
    makeRay: makeRay as unknown as VrPointerDeps['makeRay'],
    // THE REUSE PROOF: the injected pickPortal IS the portal picker's pickPortal.
    pickPortal: pickPortal as unknown as VrPointerDeps['pickPortal'],
    getPortals: () => portals as unknown as ReturnType<VrPointerDeps['getPortals']>,
    pickGround: pickGroundPoint as unknown as VrPointerDeps['pickGround'],
    getWalkableMeshes: () => walkable as unknown as readonly unknown[],
    navigate,
    teleport,
    affordance,
    reachPortalM: PORTAL_MAX_REACH_M,
    reachTeleportM: TELEPORT_MAX_REACH_M,
  };
  return { deps, navigate, teleport, affordance, makeRay };
}

function portalCandidate(scene: Scene, atZ: number, href: string, label = ''): PortalCandidate {
  const box = CreateBox(`portal:${href}`, { size: 1 }, scene);
  box.position = new Vector3(0, 0, atZ);
  return { link: { href, resolvedHref: href, label } as PortalCandidate['link'], meshes: [box] };
}

// --- ui pointer → pickPortal REUSE + trigger-navigate (shared history) -------

describe('VR ui pointer — pickPortal REUSE + trigger-navigate (Story 5.3 AC1)', () => {
  it('uses the SAME 4.4 pickPortal (injected real fn) to focus the aimed portal', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml', 'To B');
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [portal], []);
    const pointer = createVrPointer(rig.deps);

    pointer.update([hand('right', { direction: { x: 0, y: 0, z: 1 } })]);
    // The real pickPortal ran (via the injected fn + real Ray) and focused it.
    expect(rig.affordance.portalFocus.right).toBe('To B');
    // Cross-check: the SAME pickPortal + an equivalent ray yields the SAME hit
    // (proves the VR path is the desktop raycast, not a fork).
    const desktop = pickPortal(new Ray(new Vector3(0, 0, 0), new Vector3(0, 0, 1), PORTAL_MAX_REACH_M), [portal]);
    expect(desktop!.candidate.link.resolvedHref).toBe('https://host/b.veml');
    dispose();
  });

  it('trigger RISING edge on a focused portal → navigate(resolvedHref) via the shared seam', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml', 'To B');
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [portal], []);
    const pointer = createVrPointer(rig.deps);

    // Frame 1: aim, trigger up → focus, no navigate.
    pointer.update([hand('right', { trigger: false })]);
    expect(rig.navigate).not.toHaveBeenCalled();
    // Frame 2: trigger down (rising) → navigate ONCE with the resolved href.
    pointer.update([hand('right', { trigger: true })]);
    expect(rig.navigate).toHaveBeenCalledTimes(1);
    expect(rig.navigate).toHaveBeenCalledWith('https://host/b.veml');
    // Frame 3: trigger HELD → no repeat navigate (edge-detected).
    pointer.update([hand('right', { trigger: true })]);
    expect(rig.navigate).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('no navigate when the ray misses every portal', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml');
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [portal], []);
    const pointer = createVrPointer(rig.deps);
    // Aim sideways (miss), trigger down → nothing focused, no navigate.
    pointer.update([hand('right', { direction: { x: 1, y: 0, z: 0 }, trigger: true })]);
    expect(rig.affordance.portalFocus.right).toBeNull();
    expect(rig.navigate).not.toHaveBeenCalled();
    dispose();
  });
});

// --- teleport pointer → ground pick + trigger-teleport -------------------------

describe('VR teleport pointer — ground-only pick + trigger-teleport (Story 5.3 AC2)', () => {
  // A realistic teleport aim: the controller ~2 m up, aiming forward + down at a
  // wide floor ahead (so the down-ray reliably strikes the ground top).
  const teleAim = { origin: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 1 } };
  function bigFloor(scene: Scene): import('@babylonjs/core/Meshes/abstractMesh').AbstractMesh {
    const floor = CreateBox('floor', { width: 40, height: 0.2, depth: 40 }, scene);
    floor.position = new Vector3(0, 0, 10);
    // A mesh with no material is picked by its bounds alone, which says how far its middle is, not its top.
    floor.material = new StandardMaterial('floor', scene);
    return floor;
  }

  it('picks a WALKABLE ground point while the trigger is held, with the real ground pick, and goes there when it is let go', () => {
    const { scene, dispose } = makeScene();
    const floor = bigFloor(scene);
    const rig = makeRig(scene, { left: 'teleport', right: 'none' }, [], [floor]);
    const pointer = createVrPointer(rig.deps);

    pointer.update([hand('left', { ...teleAim, trigger: false })]);
    expect(rig.affordance.teleportShown.left).toBe(false);
    // Trigger down → the disc, and nobody moved.
    pointer.update([hand('left', { ...teleAim, trigger: true })]);
    expect(rig.affordance.teleportShown.left).toBe(true);
    expect(rig.teleport).not.toHaveBeenCalled();
    // Let go → there, once, on the floor's top.
    pointer.update([hand('left', { ...teleAim, trigger: false })]);
    expect(rig.teleport).toHaveBeenCalledTimes(1);
    expect((rig.teleport.mock.calls[0]![0] as { y: number }).y).toBeCloseTo(0.1, 3);
    pointer.update([hand('left', { ...teleAim, trigger: false })]);
    expect(rig.teleport).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('AC2 — a ray with NO walkable ground ahead → no target, no teleport (sky/backdrop excluded)', () => {
    const { scene, dispose } = makeScene();
    // No walkable meshes at all (sky/backdrop are never in the walkable set).
    const rig = makeRig(scene, { left: 'teleport', right: 'none' }, [], []);
    const pointer = createVrPointer(rig.deps);
    pointer.update([hand('left', { direction: { x: 0, y: 1, z: 0 }, trigger: true })]);
    expect(rig.affordance.teleportShown.left).toBe(false);
    expect(rig.teleport).not.toHaveBeenCalled();
    dispose();
  });

  it('only ever queries getWalkableMeshes() for teleport candidates (never scene.meshes)', () => {
    const { scene, dispose } = makeScene();
    const floor = bigFloor(scene);
    const walkableSpy = vi.fn(() => [floor]);
    const rig = makeRig(scene, { left: 'teleport', right: 'none' }, [], [floor]);
    rig.deps.getWalkableMeshes = walkableSpy as unknown as VrPointerDeps['getWalkableMeshes'];
    const pointer = createVrPointer(rig.deps);
    pointer.update([hand('left', { ...teleAim, trigger: true })]);
    expect(walkableSpy).toHaveBeenCalled();
    dispose();
  });
});

// --- Per-hand routing + none + not-present --------------------------------------

describe('VR pointer — per-hand routing (Story 5.3)', () => {
  it('routes each hand to ITS configured mode simultaneously', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml', 'To B');
    const floor = CreateBox('floor', { width: 40, height: 0.2, depth: 40 }, scene);
    floor.position = new Vector3(0, 0, 10);
    floor.material = new StandardMaterial('floor', scene);
    const rig = makeRig(scene, { left: 'ui', right: 'teleport' }, [portal], [floor]);
    const pointer = createVrPointer(rig.deps);

    pointer.update([
      // ui hand → portal + navigate (origin at 0, aim straight +Z at the portal).
      hand('left', { direction: { x: 0, y: 0, z: 1 }, trigger: true }),
      // teleport hand → ground + teleport (controller up, aim forward+down).
      hand('right', { origin: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 1 }, trigger: true }),
    ]);
    expect(rig.navigate).toHaveBeenCalledWith('https://host/b.veml');
    expect(rig.teleport).not.toHaveBeenCalled();
    pointer.update([hand('left'), hand('right', { origin: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 1 }, trigger: false })]);
    expect(rig.teleport).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('a NONE hand ignores its trigger and shows no affordance', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml');
    const rig = makeRig(scene, { left: 'none', right: 'none' }, [portal], []);
    const pointer = createVrPointer(rig.deps);
    pointer.update([hand('left', { trigger: true }), hand('right', { trigger: true })]);
    expect(rig.navigate).not.toHaveBeenCalled();
    expect(rig.teleport).not.toHaveBeenCalled();
    expect(rig.makeRay).not.toHaveBeenCalled(); // none → no ray built
    dispose();
  });

  it('an ABSENT controller (present:false) clears its affordance and never fires', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml', 'To B');
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [portal], []);
    const pointer = createVrPointer(rig.deps);
    // Present + focused first.
    pointer.update([hand('right', { trigger: false })]);
    expect(rig.affordance.portalFocus.right).toBe('To B');
    // Now absent → cleared, trigger ignored.
    pointer.update([hand('right', { present: false, trigger: true })]);
    expect(rig.affordance.portalFocus.right).toBeNull();
    expect(rig.navigate).not.toHaveBeenCalled();
    dispose();
  });
});

// --- ui pointer → a button, when no portal is under the ray ----------------------

describe('VR ui pointer — the trigger presses a button the ray hits', () => {
  it('with no portal under the ray, a trigger rising edge picks the entity along the ray and clicks it once', () => {
    const { scene, dispose } = makeScene();
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [], []);
    const pickEntity = vi.fn(() => 'button-1');
    const clickEntity = vi.fn();
    const pointer = createVrPointer({ ...rig.deps, pickEntity, clickEntity });

    pointer.update([hand('right', { trigger: false })]);
    expect(clickEntity).not.toHaveBeenCalled();
    pointer.update([hand('right', { trigger: true })]);
    expect(clickEntity).toHaveBeenCalledTimes(1);
    expect(clickEntity).toHaveBeenCalledWith('button-1');
    // Held: no repeat.
    pointer.update([hand('right', { trigger: true })]);
    expect(clickEntity).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('a focused portal wins: the trigger navigates and no entity is picked or clicked', () => {
    const { scene, dispose } = makeScene();
    const portal = portalCandidate(scene, 6, 'https://host/b.veml', 'To B');
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [portal], []);
    const pickEntity = vi.fn(() => 'button-1');
    const clickEntity = vi.fn();
    const pointer = createVrPointer({ ...rig.deps, pickEntity, clickEntity });
    pointer.update([hand('right', { trigger: false })]);
    pointer.update([hand('right', { trigger: true })]);
    expect(rig.navigate).toHaveBeenCalledWith('https://host/b.veml');
    expect(pickEntity).not.toHaveBeenCalled();
    expect(clickEntity).not.toHaveBeenCalled();
    dispose();
  });

  it('nothing under the ray, or no entity seam at all: a trigger does nothing and throws nothing', () => {
    const { scene, dispose } = makeScene();
    const rig = makeRig(scene, { left: 'none', right: 'ui' }, [], []);
    const clickEntity = vi.fn();
    const miss = createVrPointer({ ...rig.deps, pickEntity: () => null, clickEntity });
    miss.update([hand('right', { trigger: true })]);
    expect(clickEntity).not.toHaveBeenCalled();
    const bare = createVrPointer(rig.deps);
    expect(() => bare.update([hand('right', { trigger: true })])).not.toThrow();
    dispose();
  });
});
