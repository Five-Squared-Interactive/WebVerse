// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's sounds, mixed under the visitor's mute and volume.
 *
 *  1  A model's sound follows the node it belongs to, every frame: a tram's
 *     bell goes where the tram goes. A sound that plays everywhere is not
 *     placed.
 *  2  Play, stop and volume on an entity's sounds, by name or all at once; a
 *     script's volume multiplies the model's own.
 *  3  Nothing plays before the visitor's first press, tap or key; what was
 *     asked for before it plays then.
 *  4  The visitor's mute silences every sound, a script's included, and
 *     their volume scales every sound; a script cannot undo either.
 *  5  A sound from a file plays, at an entity (following it) or everywhere,
 *     and stops and changes volume by its handle.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createAudioGestureGate } from '../../src/scene/audioGesture';
import { createWorldSounds } from '../../src/scene/sound/worldSounds';
import type { SpatialSound } from '../../src/scene/audioEntity';

function fakeSound(spatial = true) {
  const s = {
    loop: false,
    spatialSound: spatial,
    isPlaying: false,
    volume: -1,
    position: null as Vector3 | null,
    plays: 0,
    stops: 0,
    setPosition(p: Vector3) {
      s.position = p.clone();
    },
    setVolume(v: number) {
      s.volume = v;
    },
    setPlaybackRate() {},
    play() {
      s.plays += 1;
      s.isPlaying = true;
    },
    stop() {
      s.stops += 1;
      s.isPlaying = false;
    },
    dispose() {},
  };
  return s;
}

function setup() {
  const scene = new Scene(new NullEngine());
  const tram = new TransformNode('tram', scene);
  const bellNode = new TransformNode('bell', scene);
  bellNode.parent = tram;
  bellNode.position.set(0, 2, 3);
  const gate = createAudioGestureGate();
  const sounds = createWorldSounds(gate, { muted: false, volume: 1 });
  const bell = fakeSound();
  const hum = fakeSound();
  const rain = fakeSound(false);
  sounds.addModelSound({ owner: tram, name: 'bell', sound: bell as unknown as SpatialSound, base: 0.8, follow: bellNode, autoPlay: false });
  sounds.addModelSound({ owner: tram, name: 'hum', sound: hum as unknown as SpatialSound, base: 0.5, follow: tram, autoPlay: true });
  sounds.addModelSound({ owner: tram, name: 'rain', sound: rain as unknown as SpatialSound, base: 1, autoPlay: true });
  return { scene, tram, gate, sounds, bell, hum, rain };
}

describe('placing (test 1)', () => {
  it('a model’s sound follows its node every frame; one that plays everywhere is not placed', () => {
    const t = setup();
    t.tram.position.set(10, 0, 0);
    t.sounds.tick();
    expect(t.bell.position!.x).toBeCloseTo(10, 6);
    expect(t.bell.position!.z).toBeCloseTo(3, 6);
    t.tram.position.set(20, 0, 5);
    t.sounds.tick();
    expect(t.bell.position!.x).toBeCloseTo(20, 6);
    expect(t.bell.position!.z).toBeCloseTo(8, 6);
    expect(t.rain.position).toBeNull();
  });
});

describe('play, stop and volume (test 2)', () => {
  it('by name or all of an entity’s sounds; a script’s volume multiplies the model’s own', () => {
    const t = setup();
    t.gate.notifyGesture();
    expect(t.sounds.names(t.tram)).toEqual(['bell', 'hum', 'rain']);
    expect(t.sounds.play(t.tram, 'bell')).toBe(true);
    expect(t.bell.plays).toBe(1);
    expect(t.sounds.play(t.tram, 'nothing')).toBe(false);
    expect(t.sounds.setVolume(t.tram, 0.5, 'bell')).toBe(true);
    expect(t.bell.volume).toBeCloseTo(0.4, 6);
    expect(t.sounds.stop(t.tram)).toBe(true);
    expect([t.bell.stops, t.hum.stops, t.rain.stops]).toEqual([1, 1, 1]);
    expect(t.sounds.setVolume(t.tram, 2)).toBe(true); // held to 1
    expect(t.hum.volume).toBeCloseTo(0.5, 6);
  });
});

describe('the first gesture (test 3)', () => {
  it('holds every sound until it, and plays what was asked for then', () => {
    const t = setup();
    t.sounds.play(t.tram, 'bell');
    expect([t.bell.plays, t.hum.plays, t.rain.plays]).toEqual([0, 0, 0]);
    t.gate.notifyGesture();
    expect([t.bell.plays, t.hum.plays, t.rain.plays]).toEqual([1, 1, 1]);
  });
});

describe('the visitor’s mute and volume (test 4)', () => {
  it('silence and scale every sound, a script’s too, and a script cannot undo them', () => {
    const t = setup();
    t.gate.notifyGesture();
    t.sounds.setMaster({ muted: false, volume: 0.5 });
    expect(t.bell.volume).toBeCloseTo(0.4, 6);
    t.sounds.setMaster({ muted: true, volume: 0.5 });
    expect([t.bell.volume, t.hum.volume, t.rain.volume]).toEqual([0, 0, 0]);
    t.sounds.setVolume(t.tram, 1);
    expect(t.bell.volume).toBe(0);
    const file = fakeSound();
    t.sounds.playFile(file as unknown as SpatialSound, { loop: false, volume: 1 });
    expect(file.volume).toBe(0);
    t.sounds.setMaster({ muted: false, volume: 1 });
    expect(t.bell.volume).toBeCloseTo(0.8, 6);
    expect(file.volume).toBe(1);
  });
});

describe('a sound from a file (test 5)', () => {
  it('plays at an entity, following it, or everywhere, and stops and changes volume by its handle', () => {
    const t = setup();
    t.gate.notifyGesture();
    const at = fakeSound();
    const id = t.sounds.playFile(at as unknown as SpatialSound, { loop: true, volume: 0.6, follow: t.tram });
    expect(at.plays).toBe(1);
    t.tram.position.set(4, 0, 0);
    t.sounds.tick();
    expect(at.position!.x).toBeCloseTo(4, 6);
    expect(t.sounds.setFileVolume(id, 0.5)).toBe(true);
    expect(at.volume).toBeCloseTo(0.3, 6);
    expect(t.sounds.stopFile(id)).toBe(true);
    expect(at.stops).toBe(1);
    expect(t.sounds.stopFile('no-such')).toBe(false);
  });
});

// A model's sounds go with it: when its content is let go or replaced by a lighter file, its sounds leave the mix
// before they are disposed, and nothing in the mix touches a disposed sound again.
describe('a model’s sounds going with it', () => {
  /** A sound that, like the engine's, must not be used once disposed. */
  function strictSound() {
    const s = { ...fakeSound(), gone: false, uses: 0 };
    for (const k of ['setPosition', 'setVolume', 'play', 'stop', 'dispose'] as const) {
      const f = s[k] as (...a: unknown[]) => void;
      (s as Record<string, unknown>)[k] = (...a: unknown[]) => {
        if (s.gone) throw new Error(`${k} on a disposed sound`);
        if (k === 'dispose') s.gone = true;
        s.uses += 1;
        f(...a);
      };
    }
    return s;
  }

  it('leaves the mix when removed, and is never touched after', () => {
    const scene = new Scene(new NullEngine());
    const block = new TransformNode('block', scene);
    const gate = createAudioGestureGate();
    const sounds = createWorldSounds(gate, { muted: false, volume: 1 });
    const fountain = strictSound();
    const remove = sounds.addModelSound({ owner: block, name: 'fountain', sound: fountain as unknown as SpatialSound, base: 1, follow: block, autoPlay: true });
    // The model's own disposers: out of the mix, then the sound let go.
    remove();
    fountain.dispose();
    expect(sounds.names(block)).toEqual([]);
    expect(sounds.report()).toEqual([]);
    // Nothing that follows reaches it: the visitor's mute, a frame, the first gesture, the world's end.
    expect(() => {
      sounds.setMaster({ muted: true, volume: 1 });
      sounds.tick();
      gate.notifyGesture();
      sounds.dispose();
    }).not.toThrow();
  });
});
