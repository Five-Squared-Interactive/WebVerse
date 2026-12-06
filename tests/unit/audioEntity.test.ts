// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests for the audio entity builder. A FAKE soundFactory
// asserts wiring + the gesture-gate state machine WITHOUT a real AudioContext
// (NullEngine/node has none). The real Babylon Sound is exercised in the e2e.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { parseVeml } from '../../src/veml/parser';
import type { VemlAudioEntity } from '../../src/veml/documentModel';
import { createAudioEntity, type SpatialSound, type SoundFactory } from '../../src/scene/audioEntity';
import { createAudioGestureGate } from '../../src/scene/audioGesture';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

interface FakeSound extends SpatialSound {
  name: string;
  url: string;
  playCalls: number;
  disposed: boolean;
  position: Vector3 | null;
  volume: number;
  playbackRate: number | null;
}

function fakeFactory(): { factory: SoundFactory; sounds: FakeSound[] } {
  const sounds: FakeSound[] = [];
  const factory: SoundFactory = (name, url, _scene, options) => {
    const s: FakeSound = {
      name,
      url,
      loop: options.loop,
      spatialSound: options.spatialSound,
      volume: options.volume,
      playbackRate: null,
      position: null,
      playCalls: 0,
      disposed: false,
      get isPlaying() {
        return this.playCalls > 0 && !this.disposed;
      },
      setPosition(p) {
        this.position = p;
      },
      setVolume(v) {
        this.volume = v;
      },
      setPlaybackRate(r) {
        this.playbackRate = r;
      },
      stop() {},
      play() {
        this.playCalls++;
      },
      dispose() {
        this.disposed = true;
      },
    };
    sounds.push(s);
    return s;
  };
  return { factory, sounds };
}

function audioEntity(inner: string, tag = 'a'): VemlAudioEntity {
  const xml = `<?xml version="1.0"?><veml><environment>
    <entity xsi:type="audio" tag="${tag}">
      <transform xsi:type="scaletransform">
        <position x="6" y="1" z="2"></position>
        <rotation x="0" y="0" z="0" w="1"></rotation>
        <scale x="1" y="1" z="1"></scale>
      </transform>
      ${inner}
    </entity>
  </environment></veml>`;
  const result = parseVeml(xml, BASE);
  if (!result.ok) throw new Error('parse failed');
  return result.document.environment.entities[0] as VemlAudioEntity;
}

describe('audio entity builder (Story 2.4 AC2)', () => {
  it('creates a spatial sound at the entity position honoring volume/loop', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, sounds } = fakeFactory();
    const entity = audioEntity(
      '<audio-file>assets/blip.wav</audio-file><auto-play>false</auto-play><loop>true</loop><volume>0.5</volume>',
    );
    const built = createAudioEntity(entity, w.scene, gate, factory);
    expect(sounds).toHaveLength(1);
    const s = sounds[0]!;
    expect(s.spatialSound).toBe(true);
    expect(s.loop).toBe(true);
    expect(s.volume).toBe(0.5);
    expect(s.url).toBe('https://worlds.example.com/demo/assets/blip.wav');
    expect(s.position!.x).toBeCloseTo(6, 5);
    expect(s.position!.y).toBeCloseTo(1, 5);
    expect(s.position!.z).toBeCloseTo(2, 5);
    expect(built.spatial).toBe(true);
    expect(built.autoPlay).toBe(false);
    w.dispose();
  });

  it('DEFERS autoplay until the first gesture, then plays (the AC headline)', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, sounds } = fakeFactory();
    const entity = audioEntity('<audio-file>assets/blip.wav</audio-file><auto-play>true</auto-play>');
    createAudioEntity(entity, w.scene, gate, factory);
    const s = sounds[0]!;
    expect(s.playCalls).toBe(0); // NOT playing before a gesture
    expect(gate.pendingCount()).toBe(1);

    gate.notifyGesture();
    expect(s.playCalls).toBe(1); // plays at the first user gesture
    w.dispose();
  });

  it('plays immediately if the user already gestured (later world)', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    gate.notifyGesture();
    const { factory, sounds } = fakeFactory();
    createAudioEntity(
      audioEntity('<audio-file>assets/blip.wav</audio-file><auto-play>true</auto-play>'),
      w.scene,
      gate,
      factory,
    );
    expect(sounds[0]!.playCalls).toBe(1);
    w.dispose();
  });

  it('non-autoplay audio NEVER plays on gesture', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, sounds } = fakeFactory();
    createAudioEntity(
      audioEntity('<audio-file>assets/blip.wav</audio-file><auto-play>false</auto-play>'),
      w.scene,
      gate,
      factory,
    );
    gate.notifyGesture();
    expect(sounds[0]!.playCalls).toBe(0);
    w.dispose();
  });

  it('disposal removes the gate callback FIRST, then disposes the sound (no resurrection)', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, sounds } = fakeFactory();
    const built = createAudioEntity(
      audioEntity('<audio-file>assets/blip.wav</audio-file><auto-play>true</auto-play>'),
      w.scene,
      gate,
      factory,
    );
    // Simulate registry disposal (LIFO order).
    for (let i = built.disposers.length - 1; i >= 0; i--) built.disposers[i]!();
    const s = sounds[0]!;
    expect(s.disposed).toBe(true);
    expect(gate.pendingCount()).toBe(0);

    // A gesture AFTER unload must not resurrect the disposed sound.
    gate.notifyGesture();
    expect(s.playCalls).toBe(0);
    w.dispose();
  });

  it('applies non-zero pitch as playback rate; leaves default 0 alone', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const withPitch = fakeFactory();
    createAudioEntity(
      audioEntity('<audio-file>assets/blip.wav</audio-file><pitch>1.5</pitch>'),
      w.scene,
      gate,
      withPitch.factory,
    );
    expect(withPitch.sounds[0]!.playbackRate).toBe(1.5);

    const noPitch = fakeFactory();
    createAudioEntity(audioEntity('<audio-file>assets/blip.wav</audio-file>'), w.scene, gate, noPitch.factory);
    expect(noPitch.sounds[0]!.playbackRate).toBeNull(); // pitch 0 default = untouched
    w.dispose();
  });

  it('missing audio-file warns, creates no sound, and does not throw', () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, sounds } = fakeFactory();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // audio-file is minOccurs 1; construct a model with it absent.
    const entity = audioEntity('<audio-file>assets/blip.wav</audio-file>');
    (entity as { audioFile?: unknown }).audioFile = undefined;
    const built = createAudioEntity(entity, w.scene, gate, factory);
    expect(sounds).toHaveLength(0);
    expect(built.sound).toBeUndefined();
    expect(built.disposers).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('audio-file'));
    warn.mockRestore();
    w.dispose();
  });
});
