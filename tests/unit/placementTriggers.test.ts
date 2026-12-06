// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A palette item's triggers: bindings declared in its sidecar, read by the
// shell as data. `on` says when (click, touch, place), `animate` what to do
// with one of the placed copy's own clips (play, stop, toggle), and `action`
// names a world action fired with the placement's id. Unknown values are
// ignored, never fatal.

import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import { Animation } from '@babylonjs/core/Animations/animation';
import { clipsUnder, fireTrigger, hasAnimate, type Clip } from '../../src/scene/placements/placementTriggers';
import type { PrefabBinding } from '../../src/scene/placements/placements';

function clip(name: string): Clip & { calls: string[] } {
  const calls: string[] = [];
  const c = {
    name,
    isPlaying: false,
    calls,
    play(loop?: boolean) {
      c.isPlaying = true;
      calls.push(`play${loop ? ':loop' : ''}`);
    },
    stop() {
      c.isPlaying = false;
      calls.push('stop');
    },
  };
  return c;
}

const fire = (on: string, bindings: PrefabBinding[], clips: Clip[]) => {
  const acted: { name: string; data: unknown }[] = [];
  fireTrigger({ on, bindings, clips, placement: 'door-1', prefab_ref: 'assets/door.glb', act: (name, data) => acted.push({ name, data }) });
  return acted;
};

describe('placement triggers', () => {
  it('toggle plays the named clip, and the next one stops it', () => {
    const open = clip('Open');
    const other = clip('Wave');
    const b: PrefabBinding[] = [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }];
    fire('click', b, [open, other]);
    expect(open.calls).toEqual(['play']);
    fire('click', b, [open, other]);
    expect(open.calls).toEqual(['play', 'stop']);
    expect(other.calls).toEqual([]);
  });

  it('play loops when asked, and stop stops', () => {
    const spin = clip('Spin');
    fire('touch', [{ on: 'touch', animate: 'play', clip: 'Spin', loop: true }], [spin]);
    expect(spin.calls).toEqual(['play:loop']);
    fire('place', [{ on: 'place', animate: 'stop', clip: 'Spin' }], [spin]);
    expect(spin.calls).toEqual(['play:loop', 'stop']);
  });

  it('only bindings for this trigger run', () => {
    const open = clip('Open');
    fire('touch', [{ on: 'click', animate: 'play', clip: 'Open' }], [open]);
    expect(open.calls).toEqual([]);
  });

  it('unknown on and animate values are ignored, and so is a clip the model lacks', () => {
    const open = clip('Open');
    const acted = fire('click', [{ on: 'click', animate: 'explode', clip: 'Open' }, { on: 'hover', animate: 'play', clip: 'Open' }, { on: 'click', animate: 'play', clip: 'Missing' }], [open]);
    expect(open.calls).toEqual([]);
    expect(acted).toEqual([]);
    expect(fire('wave', [{ on: 'wave', action: 'x' }], [])).toEqual([]);
  });

  it('action fires the named world action once per trigger, with the placement', () => {
    const open = clip('Open');
    const acted = fire('click', [{ on: 'click', animate: 'play', clip: 'Open', action: 'door-opened' }], [open]);
    expect(acted).toEqual([{ name: 'door-opened', data: { id: 'door-1', prefab_ref: 'assets/door.glb', on: 'click' } }]);
    expect(open.calls).toEqual(['play']);
  });

  it('hasAnimate says whether any binding drives a clip', () => {
    expect(hasAnimate([{ on: 'click', action: 'x' }])).toBe(false);
    expect(hasAnimate([{ on: 'click', animate: 'toggle', clip: 'Open' }])).toBe(true);
    expect(hasAnimate(undefined)).toBe(false);
  });

  it('a copy\'s clips are the groups that animate nodes under its own root', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const a = new TransformNode('a', scene);
    const b = new TransformNode('b', scene);
    const partA = new TransformNode('a-part', scene);
    partA.parent = a;
    const partB = new TransformNode('b-part', scene);
    partB.parent = b;
    const anim = new Animation('x', 'position.x', 30, Animation.ANIMATIONTYPE_FLOAT);
    anim.setKeys([{ frame: 0, value: 0 }, { frame: 30, value: 1 }]);
    const ga = new AnimationGroup('Open', scene);
    ga.addTargetedAnimation(anim, partA);
    const gb = new AnimationGroup('Open', scene);
    gb.addTargetedAnimation(anim, partB);
    expect(clipsUnder(scene.animationGroups, a)).toEqual([ga]);
    expect(clipsUnder(scene.animationGroups, b)).toEqual([gb]);
    engine.dispose();
  });
});
