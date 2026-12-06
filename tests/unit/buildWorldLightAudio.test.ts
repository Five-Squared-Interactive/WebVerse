// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests for light/audio DISPATCH through buildWorld:
// registration, disposal → count 0, walkable exclusion, tag-skip, and the
// scaletransform-only reject path. A fake soundFactory + injected gate keep it
// AudioContext-free.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createAudioGestureGate } from '../../src/scene/audioGesture';
import type { SoundFactory, SpatialSound } from '../../src/scene/audioEntity';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function parse(xml: string) {
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

function fakeFactory(): { factory: SoundFactory; disposed: () => number } {
  let disposedCount = 0;
  const factory: SoundFactory = (_n, _u, _s, o) => {
    let playing = false;
    const sound: SpatialSound = {
      loop: o.loop,
      spatialSound: o.spatialSound,
      get isPlaying() {
        return playing;
      },
      setPosition() {},
      setVolume() {},
      setPlaybackRate() {},
      stop() {},
      play() {
        playing = true;
      },
      dispose() {
        disposedCount++;
      },
    };
    return sound;
  };
  return { factory, disposed: () => disposedCount };
}

const WORLD = `<?xml version="1.0"?><veml><environment>
  <entity xsi:type="planemesh" tag="floor">
    <transform xsi:type="scaletransform">
      <position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="40" y="1" z="40"></scale>
    </transform>
    <color>#333333ff</color>
  </entity>
  <entity xsi:type="light" tag="key"><transform xsi:type="scaletransform">
    <position x="0" y="10" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
  </transform><light-type>directional</light-type></entity>
  <entity xsi:type="light" tag="fill"><transform xsi:type="scaletransform">
    <position x="4" y="3" z="4"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
  </transform><light-type>point</light-type><range>12</range></entity>
  <entity xsi:type="audio" tag="amb"><transform xsi:type="scaletransform">
    <position x="6" y="1" z="2"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
  </transform><audio-file>assets/blip.wav</audio-file><auto-play>true</auto-play><loop>true</loop><volume>0.5</volume></entity>
</environment></veml>`;

describe('buildWorld light/audio dispatch (Story 2.4)', () => {
  it('registers lights + audio; disposeAll returns count to 0 and disposes the sound', async () => {
    const w = makeScene();
    const registry = createEntityRegistry();
    const gate = createAudioGestureGate();
    const { factory, disposed } = fakeFactory();
    await buildWorld(parse(WORLD), w.scene, registry, { audioGate: gate, soundFactory: factory });

    // floor + 2 lights + 1 audio = 4 entities.
    expect(registry.count).toBe(4);
    expect(registry.findByTag('key')!.type).toBe('light');
    expect(registry.findByTag('fill')!.type).toBe('light');
    expect(registry.findByTag('amb')!.type).toBe('audio');

    registry.disposeAll();
    expect(registry.count).toBe(0);
    expect(disposed()).toBe(1); // the sound was disposed with the entity
    w.dispose();
  });

  it('lights and audio never enter walkableMeshes() (only the floor mesh)', async () => {
    const w = makeScene();
    const registry = createEntityRegistry();
    const gate = createAudioGestureGate();
    const { factory } = fakeFactory();
    await buildWorld(parse(WORLD), w.scene, registry, { audioGate: gate, soundFactory: factory });
    const walkables = registry.walkableMeshes();
    expect(walkables).toHaveLength(1); // the floor primitive only
    expect(walkables[0]!.name).toContain('floor');
    w.dispose();
  });

  it('threads autoplay through the gate: pending before gesture, plays after', async () => {
    const w = makeScene();
    const registry = createEntityRegistry();
    const gate = createAudioGestureGate();
    const built: Array<{ tag: string; sound?: { isPlaying: boolean } }> = [];
    const { factory } = fakeFactory();
    await buildWorld(parse(WORLD), w.scene, registry, {
      audioGate: gate,
      soundFactory: factory,
      onAudioBuilt: (info) => built.push(info),
    });
    expect(built).toHaveLength(1);
    expect(built[0]!.sound!.isPlaying).toBe(false); // deferred
    gate.notifyGesture();
    expect(built[0]!.sound!.isPlaying).toBe(true); // plays on gesture
    w.dispose();
  });

  it('skips a tag-less light and a light with a sizetransform (scaletransform-only)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registry = createEntityRegistry();
    const gate = createAudioGestureGate();
    const { factory } = fakeFactory();
    const xml = `<?xml version="1.0"?><veml><environment>
      <entity xsi:type="light"><transform xsi:type="scaletransform">
        <position x="0" y="1" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
      </transform><light-type>point</light-type></entity>
      <entity xsi:type="light" tag="bad"><transform xsi:type="sizetransform">
        <position x="0" y="1" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><size x="1" y="1" z="1"></size>
      </transform></entity>
    </environment></veml>`;
    await buildWorld(parse(xml), w.scene, registry, { audioGate: gate, soundFactory: factory });
    expect(registry.count).toBe(0); // both skipped
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    w.dispose();
  });
});
