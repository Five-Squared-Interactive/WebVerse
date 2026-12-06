// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the portal interaction orchestrator.
// Real NullEngine scene + FreeCamera + box portal (so the crosshair ray math is
// exercised for real); fakes for input / navigation / overlay / canvas.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createPortalInteraction } from '../../src/interaction/portalInteraction';
import type { PortalEntry } from '../../src/scene/entityRegistry';
import type { VemlLink } from '../../src/veml/documentModel';

function link(label: string): VemlLink {
  return { href: `${label || 'x'}.veml`, resolvedHref: `https://host/${label || 'x'}.veml`, label };
}

function portalEntry(mesh: AbstractMesh, tag: string, l: VemlLink): PortalEntry {
  return { entity: { tag } as PortalEntry['entity'], link: l, meshes: [mesh] };
}

function portalBox(scene: Scene, z: number, tag: string): AbstractMesh {
  const box = CreateBox(tag, { size: 2 }, scene);
  box.position = new Vector3(0, 0, z);
  const mat = new StandardMaterial(`${tag}-mat`, scene);
  mat.emissiveColor = new Color3(0.1, 0.1, 0.1);
  box.material = mat;
  return box;
}

function setup(locked = true) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('cam', new Vector3(0, 0, 0), scene);
  camera.rotation.set(0, 0, 0); // faces +Z (LH) — the crosshair looks down +Z
  camera.computeWorldMatrix();
  let portals: PortalEntry[] = [];
  let isLocked = locked;
  const navigate = vi.fn(() => Promise.resolve(null));
  const overlay = {
    showFocus: vi.fn(),
    placeFocus: vi.fn(),
    hideFocus: vi.fn(),
    setReticleVisible: vi.fn(),
    dispose: vi.fn(),
  };
  const clock = { at: 0 };
  const handlers = new Map<string, (ev: Event) => void>();
  const canvas = {
    addEventListener: (t: string, h: (ev: Event) => void) => handlers.set(t, h),
    removeEventListener: (t: string) => handlers.delete(t),
    clientWidth: 800,
    clientHeight: 600,
  };
  const interaction = createPortalInteraction({
    getActive: () => ({ camera }),
    getPortals: () => portals,
    navigation: { navigate },
    input: { isPointerLocked: () => isLocked },
    doc: {} as unknown as Document,
    canvas,
    overlay,
    now: () => clock.at,
  });
  return {
    clock,
    scene,
    navigate,
    overlay,
    interaction,
    setPortals: (p: PortalEntry[]) => (portals = p),
    setLocked: (v: boolean) => (isLocked = v),
    fire: (type: string, ev: Partial<Event>) => handlers.get(type)?.(ev as Event),
    dispose: () => {
      interaction.dispose();
      engine.dispose();
    },
  };
}

describe('createPortalInteraction (Story 4.4)', () => {
  it('crosshair (locked) focuses the dead-ahead portal and shows its label', () => {
    const t = setup(true);
    const box = portalBox(t.scene, 6, 'portal-b');
    t.setPortals([portalEntry(box, 'portal-b', link('To World B'))]);
    t.interaction.update();
    // The name, the address the client resolved (the card says its site), and no pointer to sit at: the middle.
    expect(t.overlay.showFocus).toHaveBeenCalledWith('To World B', 'https://host/To World B.veml', null);
    expect(t.overlay.setReticleVisible).toHaveBeenLastCalledWith(true);
    expect(t.interaction.focusedPortal()).toEqual({
      tag: 'portal-b',
      label: 'To World B',
      href: 'https://host/To World B.veml',
    });
    t.dispose();
  });

  it('an UNLABELED link falls back to the href as the label', () => {
    const t = setup(true);
    const box = portalBox(t.scene, 6, 'portal-dead');
    t.setPortals([portalEntry(box, 'portal-dead', link(''))]);
    t.interaction.update();
    // Label fallback = the RAW authored href (friendlier than the resolved
    // absolute — story D2); link('').href === 'x.veml'.
    expect(t.overlay.showFocus).toHaveBeenCalledWith('x.veml', 'https://host/x.veml', null);
    t.dispose();
  });

  it('with the pointer free, the card is put at the pointer and follows it', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'portal-b');
    t.setPortals([portalEntry(box, 'portal-b', link('To World B'))]);
    t.fire('mousemove', { offsetX: 400, offsetY: 300 } as Partial<Event>);
    t.interaction.update();
    expect(t.overlay.showFocus).toHaveBeenCalledWith('To World B', 'https://host/To World B.veml', { x: 400, y: 300 });
    t.fire('mousemove', { offsetX: 410, offsetY: 310 } as Partial<Event>);
    t.interaction.update();
    expect(t.overlay.showFocus).toHaveBeenCalledTimes(1);
    expect(t.overlay.placeFocus).toHaveBeenLastCalledWith({ x: 410, y: 310 });
    // They click into the world: the card moves to the middle, under the aiming dot.
    t.setLocked(true);
    t.interaction.update();
    expect(t.overlay.placeFocus).toHaveBeenLastCalledWith(null);
    t.dispose();
  });

  it('activation routes through the seam with the ABSOLUTE resolved href (activateFocused + real click)', () => {
    const t = setup(true);
    const l = link('To World B');
    const box = portalBox(t.scene, 6, 'portal-b');
    t.setPortals([portalEntry(box, 'portal-b', l)]);
    t.interaction.update();
    t.interaction.activateFocused();
    expect(t.navigate).toHaveBeenCalledWith(l.resolvedHref);
    t.navigate.mockClear();
    t.fire('click', {});
    expect(t.navigate).toHaveBeenCalledWith(l.resolvedHref);
    t.dispose();
  });

  it('with the pointer free, a click goes through a door only once its card has been up for a moment', () => {
    const t = setup(false);
    const l = link('To World B');
    const box = portalBox(t.scene, 6, 'portal-b');
    t.setPortals([portalEntry(box, 'portal-b', l)]);
    t.fire('mousemove', { offsetX: 400, offsetY: 300 } as Partial<Event>);
    t.interaction.update();
    // A click meant for the world, landing where a door happens to be: not a choice to go through it.
    t.clock.at = 100;
    t.fire('click', {});
    expect(t.navigate).not.toHaveBeenCalled();
    t.clock.at = 400;
    t.fire('click', {});
    expect(t.navigate).toHaveBeenCalledWith(l.resolvedHref);
    t.dispose();
  });

  it('applies an emissive highlight on focus and restores it when the portal is gone', () => {
    const t = setup(true);
    const box = portalBox(t.scene, 6, 'portal-b');
    const original = (box.material as StandardMaterial).emissiveColor.clone();
    t.setPortals([portalEntry(box, 'portal-b', link('To World B'))]);
    t.interaction.update();
    expect((box.material as StandardMaterial).emissiveColor.equals(original)).toBe(false); // boosted
    // The portal disappears (world torn down) → next update clears + restores.
    t.setPortals([]);
    t.interaction.update();
    expect((box.material as StandardMaterial).emissiveColor.equals(original)).toBe(true);
    expect(t.overlay.hideFocus).toHaveBeenCalled();
    t.dispose();
  });

  it('mode: unlocked with NO cursor has no aim → no focus; reticle hidden when unlocked', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'portal-b');
    t.setPortals([portalEntry(box, 'portal-b', link('To World B'))]);
    t.interaction.update();
    expect(t.interaction.focusedPortal()).toBeNull(); // the cursor-pick path needs a cursor
    expect(t.overlay.setReticleVisible).toHaveBeenLastCalledWith(false);
    t.dispose();
  });

  it('no focus when the aim ray hits no portal (empty world)', () => {
    const t = setup(true);
    t.setPortals([]); // nothing to hit
    t.interaction.update();
    expect(t.interaction.focusedPortal()).toBeNull();
    expect(t.overlay.showFocus).not.toHaveBeenCalled();
    t.dispose();
  });
});

// On a phone a tap is the visitor's press, with nothing weaker than a click: the
// first tap on a door shows where it leads (the card, as the pointer resting on
// it does), and a second tap on the same door, once the card has been up for a
// moment, goes through. A drag or a long press is not a tap, each finger is its
// own, and the click a browser sends after a tap never goes through a door.
describe('a tap on a door', () => {
  const touch = (id: number, x: number, y: number, t: number) =>
    ({ pointerType: 'touch', pointerId: id, button: 0, offsetX: x, offsetY: y, timeStamp: t }) as unknown as Partial<Event>;
  const tap = (t: ReturnType<typeof setup>, id: number, x: number, y: number, at: number) => {
    t.fire('pointerdown', touch(id, x, y, at));
    t.fire('pointerup', touch(id, x + 2, y + 1, at + 100));
  };
  // A world's door: a 3.x portal, and a 4.0 world's <link> on an entity, which reach the client as the same kind of door.
  const doors = [
    ['a portal', link('To World B')],
    ['a link', { href: '../gallery/index.veml', resolvedHref: 'https://worlds.example/gallery/index.veml', label: 'Gallery' }],
  ] as const;

  for (const [kind, l] of doors) {
    it(`${kind}: the first tap shows where it leads, and a second goes through`, () => {
      const t = setup(false);
      const box = portalBox(t.scene, 6, 'door');
      t.setPortals([portalEntry(box, 'door', l)]);
      tap(t, 1, 400, 300, 1000);
      t.interaction.update();
      // The card says to tap again, not to click.
      expect(t.overlay.showFocus).toHaveBeenCalledWith(l.label, l.resolvedHref, { x: 400, y: 300 }, 'tap');
      expect(t.navigate).not.toHaveBeenCalled();
      t.clock.at = 400;
      tap(t, 1, 400, 300, 2000);
      expect(t.navigate).toHaveBeenCalledWith(l.resolvedHref);
      t.dispose();
    });
  }

  it('a second tap too soon after the card went up does not go through', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'door');
    t.setPortals([portalEntry(box, 'door', link('To World B'))]);
    tap(t, 1, 400, 300, 1000);
    t.interaction.update();
    t.clock.at = 100;
    tap(t, 1, 400, 300, 1200);
    expect(t.navigate).not.toHaveBeenCalled();
    t.dispose();
  });

  it('a drag that lifts over a door, or a long press on one, does nothing', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'door');
    t.setPortals([portalEntry(box, 'door', link('To World B'))]);
    t.fire('pointerdown', touch(1, 340, 300, 1000));
    t.fire('pointerup', touch(1, 400, 300, 1150));
    t.fire('pointerdown', touch(2, 400, 300, 2000));
    t.fire('pointerup', touch(2, 400, 300, 2900));
    t.interaction.update();
    t.clock.at = 5000;
    t.fire('pointerdown', touch(3, 340, 300, 6000));
    t.fire('pointerup', touch(3, 400, 300, 6150));
    expect(t.overlay.showFocus).not.toHaveBeenCalled();
    expect(t.navigate).not.toHaveBeenCalled();
    t.dispose();
  });

  it('each finger is its own, and a cancelled touch is forgotten', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'door');
    t.setPortals([portalEntry(box, 'door', link('To World B'))]);
    t.fire('pointerdown', touch(1, 100, 100, 1000));
    t.fire('pointerdown', touch(2, 400, 300, 1010));
    t.fire('pointerup', touch(1, 400, 300, 1050));
    t.fire('pointercancel', touch(2, 400, 300, 1060));
    t.fire('pointerup', touch(2, 400, 300, 1070));
    t.interaction.update();
    expect(t.overlay.showFocus).not.toHaveBeenCalled();
    expect(t.navigate).not.toHaveBeenCalled();
    t.dispose();
  });

  it('the click a browser sends after a tap never goes through a door', () => {
    const t = setup(false);
    const box = portalBox(t.scene, 6, 'door');
    t.setPortals([portalEntry(box, 'door', link('To World B'))]);
    tap(t, 1, 400, 300, 1000);
    t.interaction.update();
    t.clock.at = 400;
    t.fire('click', { pointerType: 'touch' } as unknown as Partial<Event>);
    expect(t.navigate).not.toHaveBeenCalled();
    t.dispose();
  });
});
