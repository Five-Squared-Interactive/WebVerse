// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bar, in a headset. A visitor in VR sees only what the engine draws,
 * so the bar's buttons are drawn for them: a panel called up with a
 * controller button, pointed at and pressed with the trigger, that can be
 * docked to the left hand. What a button does is the page's around the
 * world, as on a screen; the panel only says which was pressed.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPEN, OPEN_ROWS, PANEL_PX, itemAt, panelItems, panelPoseAhead, panelPoseOnHand, rayOnPanel, type PanelPose } from '../../src/xr/vrPanelLayout';
import { createVrPanel, panelCalled, type VrPanelSurface } from '../../src/xr/vrPanelController';
import { plateWords } from '../../src/xr/vrPanelSurface';

const ids = (o: Parameters<typeof panelItems>[0]): string[] => panelItems(o).map((i) => i.id);

describe('what the panel offers', () => {
  it('called up: back, forward and reload, home base, leave VR at the right, and dock to hand on a row of its own', () => {
    expect(ids({ docked: false, home: true })).toEqual(['back', 'forward', 'reload', 'home', 'leave', 'dock']);
    expect(panelItems({ docked: false, home: true }).map((i) => i.label)).toEqual(['Back', 'Forward', 'Reload', 'Home base', 'Leave VR', 'Dock to hand']);
    const by = Object.fromEntries(panelItems({ docked: false, home: true }).map((i) => [i.id, i]));
    // Back, Forward and Reload are round, as on the bar on a screen; the rest are pills.
    for (const id of ['back', 'forward', 'reload']) expect(by[id]!.w, id).toBe(by[id]!.h);
    for (const id of ['home', 'leave', 'dock']) expect(by[id]!.w, id).toBeGreaterThan(by[id]!.h);
    expect(by['leave']!.x + by['leave']!.w).toBe(PANEL_PX.open.w - by['back']!.x);
    expect(by['dock']!.y).toBeGreaterThan(by['back']!.y + by['back']!.h);
    expect(by['dock']!.x).toBe(by['back']!.x);
  });

  it('a pill is as wide as its words measure, so no words run past its edge, whatever the face they are painted in', () => {
    // Three faces: narrow, as estimated without a browser, and wide (a page whose own face is broad).
    for (const perLetter of [14, 22, 34]) {
      const measure = (words: string): number => words.length * perLetter;
      const items = panelItems({ docked: false, home: true }, measure);
      for (const item of items.filter((i) => i.w !== i.h)) {
        const room = item.w - OPEN.before - OPEN.sign - OPEN.toWords;
        expect(room, `${item.id} at ${perLetter}px a letter`).toBeGreaterThanOrEqual(measure(item.label) + OPEN.after - 1);
      }
      // And in the broadest of them the row still fits: Home base stops short of Leave VR.
      const by = Object.fromEntries(items.map((i) => [i.id, i]));
      if (perLetter <= 22) expect(by['home']!.x + by['home']!.w).toBeLessThan(by['leave']!.x);
    }
  });

  it('the place’s name and address sit between the two rows, clear of both', () => {
    const items = panelItems({ docked: false, home: true });
    const back = items.find((i) => i.id === 'back')!;
    const dock = items.find((i) => i.id === 'dock')!;
    expect(OPEN_ROWS.title - OPEN.titlePx / 2).toBeGreaterThanOrEqual(back.y + back.h);
    expect(OPEN_ROWS.address + OPEN.addressPx / 2).toBeLessThanOrEqual(dock.y);
    expect(OPEN_ROWS.address - OPEN.addressPx / 2).toBeGreaterThanOrEqual(OPEN_ROWS.title + OPEN.titlePx / 2);
    expect(dock.y + dock.h).toBeLessThanOrEqual(PANEL_PX.open.h - OPEN.pad);
  });

  it('docked to the hand: the short strip, with undock in place of dock', () => {
    expect(ids({ docked: true, home: true })).toEqual(['back', 'home', 'reload', 'leave', 'undock']);
  });

  it('with no home base to go to (a world on its own page), the button for it is not there', () => {
    expect(ids({ docked: false, home: false })).toEqual(['back', 'forward', 'reload', 'leave', 'dock']);
    expect(ids({ docked: true, home: false })).toEqual(['back', 'reload', 'leave', 'undock']);
  });

  it('every button is inside the panel, a size a ray can hold on, and none overlaps another', () => {
    for (const o of [
      { docked: false, home: true },
      { docked: true, home: true },
    ]) {
      const items = panelItems(o);
      const size = PANEL_PX[o.docked ? 'docked' : 'open'];
      for (const a of items) {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(size.w);
        expect(a.y + a.h).toBeLessThanOrEqual(size.h);
        expect(Math.min(a.w, a.h)).toBeGreaterThanOrEqual(96);
        for (const b of items) {
          if (a === b) continue;
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
          expect(apart, `${a.id} and ${b.id}`).toBe(true);
        }
      }
    }
  });

  it('a point on the panel is on one button or on none', () => {
    const items = panelItems({ docked: false, home: true });
    const back = items[0]!;
    expect(itemAt(items, back.x + back.w / 2, back.y + back.h / 2)).toBe('back');
    expect(itemAt(items, 1, 1)).toBeNull();
  });
});

describe('where the panel stands and where a ray meets it', () => {
  const head = { origin: { x: 2, y: 1.6, z: -3 }, direction: { x: 0, y: -0.3, z: 0.954 } };

  it('called up, it stands a little over a metre ahead of the visitor, just under eye height, facing them and upright', () => {
    const p = panelPoseAhead(head);
    expect(p.center.x).toBeCloseTo(2, 5);
    expect(p.center.z - head.origin.z).toBeGreaterThan(1);
    expect(p.center.z - head.origin.z).toBeLessThan(1.4);
    expect(p.center.y).toBeLessThan(head.origin.y);
    expect(p.center.y).toBeGreaterThan(head.origin.y - 0.4);
    // Upright whichever way the head tips, and square to where they look along the ground.
    expect(p.up).toEqual({ x: 0, y: 1, z: 0 });
    expect(p.forward.y).toBe(0);
    expect(p.forward.z).toBeCloseTo(1, 5);
    expect(p.right.x).toBeCloseTo(1, 5);
  });

  it('docked, it rides just above the left hand, turned to the visitor, and is small', () => {
    const p = panelPoseOnHand({ x: 1.8, y: 1.0, z: -2.7 }, head);
    expect(p.center.x).toBeCloseTo(1.8, 5);
    expect(p.center.y).toBeGreaterThan(1.0);
    expect(p.center.y).toBeLessThan(1.25);
    expect(p.width).toBeLessThan(panelPoseAhead(head).width / 2);
  });

  const pose: PanelPose = { center: { x: 0, y: 1.5, z: 2 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: 1 }, width: 1, height: 0.5 };
  const size = { w: 1000, h: 500 };

  it('a ray straight at its middle meets it at its middle, and one at its top left corner near that corner', () => {
    expect(rayOnPanel({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, pose, size)).toMatchObject({ x: 500, y: 250 });
    const corner = rayOnPanel({ x: -0.45, y: 1.7, z: 0 }, { x: 0, y: 0, z: 1 }, pose, size)!;
    expect(corner.x).toBeCloseTo(50, 3);
    expect(corner.y).toBeCloseTo(50, 3);
  });

  it('a ray that misses it, points away from it, or runs along it meets nothing', () => {
    expect(rayOnPanel({ x: 2, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, pose, size)).toBeNull();
    expect(rayOnPanel({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0, z: -1 }, pose, size)).toBeNull();
    expect(rayOnPanel({ x: 0, y: 1.5, z: 0 }, { x: 1, y: 0, z: 0 }, pose, size)).toBeNull();
    // From behind it: a panel is pressed from its face.
    expect(rayOnPanel({ x: 0, y: 1.5, z: 4 }, { x: 0, y: 0, z: -1 }, pose, size)).toBeNull();
  });
});

function rig(o: { home?: boolean } = {}) {
  const shown: Array<{ ids: string[]; hover: string | null; docked: boolean; title: string; address: string }> = [];
  const placed: PanelPose[] = [];
  let hidden = 0;
  const surface: VrPanelSurface = {
    show: (view) => void shown.push({ ids: view.items.map((i) => i.id), hover: view.hover, docked: view.docked, title: view.title, address: view.address }),
    place: (pose) => void placed.push(pose),
    hide: () => void (hidden += 1),
  };
  const bar = vi.fn();
  const leave = vi.fn();
  const panel = createVrPanel({ surface, home: o.home ?? true, title: () => 'Home base', address: () => 'webverse.fivesqd.com', bar, leave });
  const head = { origin: { x: 0, y: 1.6, z: 0 }, direction: { x: 0, y: 0, z: 1 } };
  /** A right hand pointing from the visitor's shoulder at a point on the open panel, in panel pixels. */
  const aimAt = (id: string | null, trigger = false) => {
    const pose = placed.at(-1)!;
    const docked = shown.at(-1)?.docked ?? false;
    const size = PANEL_PX[docked ? 'docked' : 'open'];
    const item = id === null ? null : panelItems({ docked, home: o.home ?? true }).find((i) => i.id === id)!;
    const px = item ? { x: item.x + item.w / 2, y: item.y + item.h / 2 } : { x: 6, y: 6 };
    const target = {
      x: pose.center.x + pose.right.x * (px.x / size.w - 0.5) * pose.width + pose.up.x * (0.5 - px.y / size.h) * pose.height,
      y: pose.center.y + pose.right.y * (px.x / size.w - 0.5) * pose.width + pose.up.y * (0.5 - px.y / size.h) * pose.height,
      z: pose.center.z + pose.right.z * (px.x / size.w - 0.5) * pose.width + pose.up.z * (0.5 - px.y / size.h) * pose.height,
    };
    const origin = { x: 0.2, y: 1.2, z: 0.1 };
    const d = { x: target.x - origin.x, y: target.y - origin.y, z: target.z - origin.z };
    const len = Math.hypot(d.x, d.y, d.z);
    return { hand: 'right' as const, origin, direction: { x: d.x / len, y: d.y / len, z: d.z / len }, trigger, present: true };
  };
  const leftHand = { hand: 'left' as const, origin: { x: -0.25, y: 1.0, z: 0.3 }, direction: { x: 0, y: 0, z: 1 }, trigger: false, present: true };
  const frame = (menu: boolean, hands: ReturnType<typeof aimAt>[] | Array<typeof leftHand | ReturnType<typeof aimAt>> = []) => panel.update({ menu, head, hands });
  return { panel, shown, placed, hidden: () => hidden, bar, leave, frame, aimAt, leftHand, head };
}

describe('calling the panel up and putting it away', () => {
  it('is closed until the button is pressed; a press opens it ahead of the visitor, and another puts it away', () => {
    const r = rig();
    r.frame(false);
    expect(r.panel.open()).toBe(false);
    expect(r.shown).toEqual([]);
    r.frame(true);
    expect(r.panel.open()).toBe(true);
    expect(r.placed).toHaveLength(1);
    expect(r.shown.at(-1)).toMatchObject({ docked: false, title: 'Home base', address: 'webverse.fivesqd.com' });
    r.frame(false);
    r.frame(true);
    expect(r.panel.open()).toBe(false);
    expect(r.hidden()).toBe(1);
  });

  it('a button held down is one press, however long it is held', () => {
    const r = rig();
    for (let i = 0; i < 30; i += 1) r.frame(true);
    expect(r.panel.open()).toBe(true);
    expect(r.placed).toHaveLength(1);
  });

  it('once called up it stays where it was put while the visitor looks around', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.panel.update({ menu: false, head: { origin: { x: 0, y: 1.6, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, hands: [] });
    expect(r.placed).toHaveLength(1);
  });
});

describe('pointing at a button and pulling the trigger', () => {
  it('the button under the ray is shown held, and the hand on the panel is not also pressing what lies behind it', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    const taken = r.frame(false, [r.aimAt('back')]);
    expect(r.shown.at(-1)!.hover).toBe('back');
    expect([...taken]).toEqual(['right']);
    // Pointing past the panel: nothing held, and the hand is the world's again.
    const away = { ...r.aimAt('back'), direction: { x: 1, y: 0, z: 0 } };
    expect([...r.frame(false, [away])]).toEqual([]);
    expect(r.shown.at(-1)!.hover).toBeNull();
  });

  it('a pull on Back, Forward, Reload or Home base says which, once a pull, and not while the trigger is held', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    for (const id of ['back', 'forward', 'reload', 'home']) {
      r.frame(false, [r.aimAt(id, false)]);
      r.frame(false, [r.aimAt(id, true)]);
      r.frame(false, [r.aimAt(id, true)]);
      r.frame(false, [r.aimAt(id, true)]);
      r.frame(false, [r.aimAt(id, false)]);
    }
    expect(r.bar.mock.calls.map((c) => c[0])).toEqual(['back', 'forward', 'reload', 'home']);
  });

  it('a trigger already held when the ray comes onto a button presses nothing: the pull has to start on it', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.aimAt(null, true)]);
    r.frame(false, [r.aimAt('reload', true)]);
    expect(r.bar).not.toHaveBeenCalled();
  });

  it('a pull on the panel between its buttons does nothing', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.aimAt(null, false)]);
    r.frame(false, [r.aimAt(null, true)]);
    expect(r.bar).not.toHaveBeenCalled();
    expect(r.leave).not.toHaveBeenCalled();
  });

  it('Leave VR leaves, and the panel is put away', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.aimAt('leave', false)]);
    r.frame(false, [r.aimAt('leave', true)]);
    expect(r.leave).toHaveBeenCalledTimes(1);
    expect(r.bar).not.toHaveBeenCalled();
    expect(r.panel.open()).toBe(false);
  });
});

describe('docking it to the hand', () => {
  it('Dock to hand makes it the short strip and it follows the left hand; Undock stands it ahead again', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.leftHand, r.aimAt('dock', false)]);
    r.frame(false, [r.leftHand, r.aimAt('dock', true)]);
    expect(r.shown.at(-1)).toMatchObject({ docked: true, ids: ['back', 'home', 'reload', 'leave', 'undock'] });
    const before = r.placed.length;
    r.frame(false, [{ ...r.leftHand, origin: { x: -0.3, y: 1.1, z: 0.4 } }]);
    r.frame(false, [{ ...r.leftHand, origin: { x: -0.1, y: 1.2, z: 0.5 } }]);
    expect(r.placed.length).toBe(before + 2);
    expect(r.placed.at(-1)!.center.x).toBeCloseTo(-0.1, 5);
    // Undock.
    r.frame(false, [r.leftHand]);
    r.frame(false, [r.leftHand, r.aimAt('undock', false)]);
    r.frame(false, [r.leftHand, r.aimAt('undock', true)]);
    expect(r.shown.at(-1)).toMatchObject({ docked: false });
    expect(r.placed.at(-1)!.width).toBeGreaterThan(0.5);
  });

  it('docked with the left hand out of sight, it waits where it last was and is not lost', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.leftHand, r.aimAt('dock', false)]);
    r.frame(false, [r.leftHand, r.aimAt('dock', true)]);
    const at = r.placed.length;
    r.frame(false, []);
    expect(r.placed.length).toBe(at);
    expect(r.panel.open()).toBe(true);
  });

  it('the choice is kept while the session lasts: put away docked, it comes back docked', () => {
    const r = rig();
    r.frame(true);
    r.frame(false);
    r.frame(false, [r.leftHand, r.aimAt('dock', false)]);
    r.frame(false, [r.leftHand, r.aimAt('dock', true)]);
    r.frame(false, [r.leftHand]);
    r.frame(true, [r.leftHand]);
    r.frame(false, [r.leftHand]);
    r.frame(true, [r.leftHand]);
    expect(r.shown.at(-1)).toMatchObject({ docked: true });
  });
});

describe('where a press goes', () => {
  const read = (path: string): string => readFileSync(join(__dirname, '../../src', path), 'utf8');

  it('under a host the app tells the page around it; on its own it uses the page\'s own history, and has no home base', () => {
    const main = read('main.ts');
    expect(main).toContain("frame.onBar(action)");
    expect(main).toMatch(/action === 'back'\) window\.history\.back\(\)/);
    expect(main).toMatch(/action === 'forward'\) window\.history\.forward\(\)/);
    expect(main).toMatch(/action === 'reload'\) loadAgain\(\)/);
    expect(main).toMatch(/home: frame !== undefined/);
  });

  it('the session reads the upper face button of either hand to call the panel up, which no world\'s script is told of', () => {
    const chunk = read('xr/xrChunk.ts');
    expect(chunk).toContain('menu: panelCalled(');
    expect(chunk).toContain('panel.update({');
    // A hand on the panel pulls no trigger on the world behind it.
    expect(chunk).toMatch(/onPanel\.has\(h\.hand\) \? \{ \.\.\.h, trigger: false, onPanel: true \} : h/);
  });

  it('Leave VR is the session\'s own to do, and sends nothing', () => {
    expect(read('xr/xrChunk.ts')).toMatch(/leave: \(\) => void controller\.exit\(\)/);
  });
});

describe('a published world on its own page', () => {
  it('gives a visitor in a headset the same panel, with the page\'s own history and no home base', () => {
    const boot = readFileSync(join(__dirname, '../../src/boot/selfBootCore.ts'), 'utf8');
    expect(boot).toMatch(/bar: \{\s*home: false,/);
    expect(boot).toMatch(/action === 'back'\) win\.history\.back\(\)/);
    expect(boot).toMatch(/action === 'forward'\) win\.history\.forward\(\)/);
    expect(boot).toMatch(/action === 'reload'\) win\.location\.reload\(\)/);
  });
});

describe('the panel is looked at before it ships', () => {
  const read = (path: string): string => readFileSync(join(__dirname, '../../src', path), 'utf8');

  it('the app lays it flat on the page when its address asks, from code loaded only then', () => {
    const main = read('main.ts');
    expect(main).toMatch(/get\('vr-panel'\) === 'preview'\) void import\('\.\/xr\/vrPanelPreview'\)/);
    expect(main).not.toMatch(/import \{[^}]*\} from '\.\/xr\/vrPanelPreview'/);
  });

  it('what is laid flat is painted by the headset’s own painting and laid out by its own layout, never a copy', () => {
    const preview = read('xr/vrPanelPreview.ts');
    expect(preview).toContain("import { measureOnCanvas, paintDocked, paintOpen, panelFaces } from './vrPanelSurface';");
    expect(preview).toContain("panelItems({ docked: each.docked, home: each.home }, measure)");
    expect(preview).not.toMatch(/fillText|fillRect|arcTo/);
    // Both shapes, a button held in each, a long name, and a page with no home base.
    expect(preview).toMatch(/docked: false[^\n]*hover: 'home'/);
    expect(preview).toMatch(/docked: true[^\n]*hover: 'leave'/);
    expect(preview).toMatch(/home: false/);
    expect(preview).toContain('...LONG');
  });

  it('the headset’s surface lays its pills out from words it has measured in the face it paints them in', () => {
    const surface = read('xr/vrPanelSurface.ts');
    expect(surface).toContain('const measure = measureOnCanvas();');
    expect(surface).toMatch(/c\.font = PILL_FONT;\s*return c\.measureText\(words\)\.width;/);
    expect(read('xr/vrPanelController.ts')).toContain('panelItems({ docked, home: o.home }, o.surface.measure)');
  });
});

describe('the buttons that call the panel up', () => {
  const pad = (...down: number[]) => ({ buttons: Array.from({ length: 8 }, (_, i) => ({ pressed: down.includes(i) })) });

  it('the left hand’s menu button, where the headset’s browser passes it on, and the upper face button of either hand', () => {
    expect(panelCalled([{ handedness: 'left', gamepad: pad(7) }])).toBe(true);
    expect(panelCalled([{ handedness: 'left', gamepad: pad(5) }])).toBe(true);
    expect(panelCalled([{ handedness: 'right', gamepad: pad(5) }])).toBe(true);
    expect(panelCalled([{ handedness: 'left', gamepad: pad() }, { handedness: 'right', gamepad: pad(5) }])).toBe(true);
  });

  it('nothing a world’s script is told of calls it up: sticks, triggers, grips, nor the lower face buttons', () => {
    for (const hand of ['left', 'right']) {
      for (const i of [0, 1, 2, 3, 4, 6]) expect(panelCalled([{ handedness: hand, gamepad: pad(i) }]), `${hand} ${i}`).toBe(false);
    }
    // The right hand has no menu button: an eighth button there is something else.
    expect(panelCalled([{ handedness: 'right', gamepad: pad(7) }])).toBe(false);
  });

  it('a hand with no buttons to read, or none at all, calls nothing up', () => {
    expect(panelCalled([])).toBe(false);
    expect(panelCalled(undefined)).toBe(false);
    expect(panelCalled([{ handedness: 'left' }, { handedness: 'left', gamepad: null }, { handedness: 'left', gamepad: { buttons: [] } }])).toBe(false);
  });
});

describe('the panel carries no slack, and a docked button says what it is when aimed at', () => {
  it('called up, the panel ends its own edge below its last row', () => {
    const dock = panelItems({ docked: false, home: true }).find((i) => i.id === 'dock')!;
    expect(PANEL_PX.open.h).toBe(dock.y + dock.h + OPEN.pad);
  });

  it('docked, the plate names the button the ray is on, and the place when it is on none', () => {
    const view = { items: panelItems({ docked: true, home: true }), docked: true, title: 'Home base', address: 'a' };
    expect(plateWords({ ...view, hover: null })).toBe('Home base');
    expect(plateWords({ ...view, hover: 'leave' })).toBe('Leave VR');
    expect(plateWords({ ...view, hover: 'undock' })).toBe('Undock');
    expect(plateWords({ ...view, hover: 'back' })).toBe('Back');
  });
});
