// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A glb's sound, as the KHR_audio_emitter draft carries it
 * (KhronosGroup/glTF#2137): the pure reader that turns the parsed glTF JSON
 * into emitter specs the shell's existing audio code builds. VEML 4.0 keeps
 * audio in the asset layer; this is where the shell reads it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { buildGltfAudio, readAudioEmitters } from '../../src/scene/gltfAudio';
import { createAudioGestureGate } from '../../src/scene/audioGesture';
import type { SoundFactory, SoundFactoryOptions, SpatialSound } from '../../src/scene/audioEntity';

const GLB = 'https://worlds.example/w/abc/assets/model.0123456789.glb';

function gltf(ext: unknown, nodes: unknown[] = [{ name: 'Floor' }, { name: 'audio:Fountain', extensions: { KHR_audio_emitter: { emitter: 0 } } }]) {
  return { asset: { version: '2.0' }, extensionsUsed: ['KHR_audio_emitter'], nodes, extensions: { KHR_audio_emitter: ext } };
}

const FULL = {
  audio: [{ uri: 'audio-abcdef0123.mp3', mimeType: 'audio/mpeg' }],
  sources: [{ audio: 0, gain: 0.5, loop: true, autoPlay: true }],
  emitters: [
    {
      type: 'positional',
      gain: 0.8,
      sources: [0],
      positional: { refDistance: 2, maxDistance: 30, rolloffFactor: 1.5, distanceModel: 'linear' },
    },
  ],
};

describe('readAudioEmitters (#444 test 3)', () => {
  it('a node emitter becomes one spec: its node, the URL beside the glb, loop, autoplay, gains multiplied, distances', () => {
    expect(readAudioEmitters(gltf(FULL), GLB)).toEqual([
      {
        node: 1,
        name: 'audio:Fountain',
        url: 'https://worlds.example/w/abc/assets/audio-abcdef0123.mp3',
        loop: true,
        autoPlay: true,
        volume: 0.4,
        refDistance: 2,
        maxDistance: 30,
        rolloffFactor: 1.5,
        distanceModel: 'linear',
      },
    ]);
  });

  it("the draft's defaults: gain 1, no loop, no autoplay, inverse model, ref 1, max 10000, rolloff 1", () => {
    const bare = { audio: [{ uri: 'a.mp3' }], sources: [{ audio: 0 }], emitters: [{ type: 'positional', sources: [0] }] };
    expect(readAudioEmitters(gltf(bare), GLB)).toEqual([
      expect.objectContaining({
        loop: false,
        autoPlay: false,
        volume: 1,
        refDistance: 1,
        maxDistance: 10000,
        rolloffFactor: 1,
        distanceModel: 'inverse',
      }),
    ]);
  });

  it('an emitter mixing two sources gives one spec per source', () => {
    const two = {
      audio: [{ uri: 'a.mp3' }, { uri: 'b.mp3' }],
      sources: [{ audio: 0 }, { audio: 1, gain: 0.25 }],
      emitters: [{ type: 'positional', sources: [0, 1] }],
    };
    expect(readAudioEmitters(gltf(two), GLB).map((s) => [s.url.split('/').pop(), s.volume])).toEqual([
      ['a.mp3', 1],
      ['b.mp3', 0.25],
    ]);
  });

  it('nothing to play: no extension, or malformed entries, are ignored and never throw', () => {
    expect(readAudioEmitters({ asset: { version: '2.0' } }, GLB)).toEqual([]);
    expect(readAudioEmitters(gltf('not an object'), GLB)).toEqual([]);
    // Out-of-range emitter, source and audio indices.
    expect(readAudioEmitters(gltf({ ...FULL, emitters: [] }), GLB)).toEqual([]);
    expect(readAudioEmitters(gltf({ ...FULL, sources: [{ audio: 7 }] }), GLB)).toEqual([]);
    expect(readAudioEmitters(gltf({ ...FULL, emitters: [{ type: 'positional', sources: [3] }] }), GLB)).toEqual([]);
    // Audio embedded in a bufferView needs the glb's binary chunk to be read: without it, nothing.
    expect(readAudioEmitters(gltf({ ...FULL, audio: [{ bufferView: 0, mimeType: 'audio/mpeg' }] }), GLB)).toEqual([]);
  });

  it('audio embedded in the glb plays from its own bytes, held as an address the page owns', async () => {
    const doc = { ...gltf({ ...FULL, audio: [{ bufferView: 0, mimeType: 'audio/mpeg' }] }), bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: 3 }] };
    const bin = new Uint8Array([9, 9, 9, 9, 1, 2, 3, 9]);
    const [emitter] = readAudioEmitters(doc, GLB, bin);
    expect(emitter?.url.startsWith('blob:')).toBe(true);
    expect(emitter?.ownedUrl).toBe(true);
    expect([...new Uint8Array(await (await fetch(emitter!.url)).arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('only http(s) or a path: a javascript:/data: uri makes no sound', () => {
    for (const uri of ['javascript:alert(1)', 'data:audio/mpeg;base64,AAAA']) {
      expect(readAudioEmitters(gltf({ ...FULL, audio: [{ uri }] }), GLB)).toEqual([]);
    }
    expect(readAudioEmitters(gltf({ ...FULL, audio: [{ uri: 'https://cdn.example/x.mp3' }] }), GLB)[0]?.url).toBe(
      'https://cdn.example/x.mp3',
    );
  });

  it('a global emitter the scene names plays everywhere: no node, not placed', () => {
    const withGlobal = {
      ...gltf({ ...FULL, emitters: [FULL.emitters[0], { type: 'global', gain: 0.5, sources: [0] }] }),
      scenes: [{ nodes: [0, 1], extensions: { KHR_audio_emitter: { emitters: [1] } } }],
    };
    const read = readAudioEmitters(withGlobal, GLB);
    const global = read.find((e) => e.global === true);
    expect(global).toMatchObject({ node: -1, global: true, loop: true, autoPlay: true });
    expect(global?.volume).toBeCloseTo(0.25, 6);
    // A global emitter no scene names makes no sound; a node emitter still does.
    const unnamed = readAudioEmitters(gltf({ ...FULL, emitters: [{ ...FULL.emitters[0], type: 'global' }] }), GLB);
    expect(unnamed).toEqual([]);
  });

  const coned = (positional: Record<string, unknown>) => ({
    ...FULL,
    emitters: [{ ...FULL.emitters[0], positional: { ...FULL.emitters[0]!.positional, ...positional } }],
  });

  it('a cone: shapeType "cone" carries its full angles in radians and its outer gain', () => {
    const [spec] = readAudioEmitters(gltf(coned({ shapeType: 'cone', coneInnerAngle: 0.5, coneOuterAngle: 1.5, coneOuterGain: 0.25 })), GLB);
    expect(spec!.cone).toEqual({ innerAngle: 0.5, outerAngle: 1.5, outerGain: 0.25 });
  });

  it("the draft's cone defaults: both angles 2π, outer gain 0", () => {
    const [spec] = readAudioEmitters(gltf(coned({ shapeType: 'cone' })), GLB);
    expect(spec!.cone).toEqual({ innerAngle: 2 * Math.PI, outerAngle: 2 * Math.PI, outerGain: 0 });
  });

  it('no cone unless shapeType is "cone": cone fields on an omnidirectional emitter are ignored', () => {
    expect(readAudioEmitters(gltf(FULL), GLB)[0]!.cone).toBeUndefined();
    expect(readAudioEmitters(gltf(coned({ coneInnerAngle: 0.5, coneOuterAngle: 1.5 })), GLB)[0]!.cone).toBeUndefined();
  });

  it('out-of-range cone values are clamped: angles to [0, 2π], gain to [0, 1], outer never inside inner', () => {
    const [spec] = readAudioEmitters(gltf(coned({ shapeType: 'cone', coneInnerAngle: 9, coneOuterAngle: -1, coneOuterGain: 4 })), GLB);
    expect(spec!.cone).toEqual({ innerAngle: 2 * Math.PI, outerAngle: 2 * Math.PI, outerGain: 1 });
    const [narrow] = readAudioEmitters(gltf(coned({ shapeType: 'cone', coneInnerAngle: 1, coneOuterAngle: 0.5 })), GLB);
    expect(narrow!.cone).toMatchObject({ innerAngle: 1, outerAngle: 1 });
  });
});

// Building the sounds: the same fake-Sound approach as the declared
// audio entities (audioEntity.test.ts), because headless browsers have no
// audio device and a real Sound never loads there.
describe('buildGltfAudio (#444)', () => {
  interface Fake extends SpatialSound {
    name: string;
    url: string;
    options: SoundFactoryOptions;
    position: Vector3 | null;
    playCalls: number;
    disposed: boolean;
  }
  const fakes = (): { factory: SoundFactory; made: Fake[] } => {
    const made: Fake[] = [];
    const factory: SoundFactory = (name, url, _scene, options) => {
      const f: Fake = {
        name,
        url,
        options,
        loop: options.loop,
        spatialSound: options.spatialSound,
        position: null,
        playCalls: 0,
        disposed: false,
        get isPlaying() {
          return this.playCalls > 0 && !this.disposed;
        },
        setPosition(p) {
          this.position = p;
        },
        setVolume() {},
        setPlaybackRate() {},
        stop() {},
        play() {
          this.playCalls++;
        },
        dispose() {
          this.disposed = true;
        },
      };
      made.push(f);
      return f;
    };
    return { factory, made };
  };
  const world = () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // What the glTF loader builds: a node recorded as `/nodes/1`, under a moved parent.
    const parent = new TransformNode('mesh:model', scene);
    parent.position = new Vector3(10, 0, 0);
    const node = new TransformNode('audio:Fountain', scene);
    node.parent = parent;
    node.position = new Vector3(-2, 1, 0);
    (node as unknown as { _internalMetadata: unknown })._internalMetadata = { gltf: { pointers: ['/nodes/1'] } };
    return { scene, nodes: [parent, node], dispose: () => engine.dispose() };
  };
  const emitters = readAudioEmitters(gltf(FULL), GLB);

  it('builds a spatial sound from the URL and settings, at the node\'s absolute place', () => {
    const w = world();
    const { factory, made } = fakes();
    const built = buildGltfAudio(emitters, w.nodes, w.scene, createAudioGestureGate(), factory);
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toBe('https://worlds.example/w/abc/assets/audio-abcdef0123.mp3');
    expect(made[0]!.options).toMatchObject({ loop: true, volume: 0.4, spatialSound: true, refDistance: 2, maxDistance: 30, rolloffFactor: 1.5, distanceModel: 'linear' });
    expect([made[0]!.position!.x, made[0]!.position!.y, made[0]!.position!.z]).toEqual([8, 1, 0]);
    expect(built[0]!.position).toEqual({ x: 8, y: 1, z: 0 });
    w.dispose();
  });

  it('a sound let go twice (a quality swap, then the world itself) is disposed once, as Babylon allows', () => {
    const w = world();
    const { factory, made } = fakes();
    // Babylon's Sound.dispose throws when called again: its audio graph is gone by then.
    let disposals = 0;
    const throwingAgain: SoundFactory = (name, url, scene, options) => {
      const f = factory(name, url, scene, options);
      f.dispose = () => {
        disposals++;
        if (disposals > 1) throw new TypeError("Cannot read properties of undefined (reading 'dispose')");
      };
      return f;
    };
    for (const global of [false, true]) {
      disposals = 0;
      const each = emitters.map((e) => ({ ...e, global })) as unknown as Parameters<typeof buildGltfAudio>[0];
      const built = buildGltfAudio(each, w.nodes, w.scene, createAudioGestureGate(), throwingAgain);
      expect(built).toHaveLength(1);
      const letGo = (): void => {
        for (const b of built) for (const d of [...b.disposers].reverse()) d();
      };
      letGo();
      expect(letGo, global ? 'a global sound' : 'a sound at a node').not.toThrow();
      expect(disposals).toBe(1);
    }
    expect(made).toHaveLength(2);
    w.dispose();
  });

  it('autoplay waits for the first gesture, then plays', () => {
    const w = world();
    const gate = createAudioGestureGate();
    const { factory, made } = fakes();
    buildGltfAudio(emitters, w.nodes, w.scene, gate, factory);
    expect(made[0]!.playCalls).toBe(0);
    gate.notifyGesture();
    expect(made[0]!.playCalls).toBe(1);
    w.dispose();
  });

  it('a sound not marked autoPlay never plays on the gesture', () => {
    const w = world();
    const gate = createAudioGestureGate();
    const { factory, made } = fakes();
    const quiet = readAudioEmitters(gltf({ ...FULL, sources: [{ ...FULL.sources[0], autoPlay: false }] }), GLB);
    buildGltfAudio(quiet, w.nodes, w.scene, gate, factory);
    gate.notifyGesture();
    expect(made[0]!.playCalls).toBe(0);
    w.dispose();
  });

  it('torn down before the gesture (LIFO disposers): the late gesture never plays a disposed sound', () => {
    const w = world();
    const gate = createAudioGestureGate();
    const { factory, made } = fakes();
    const built = buildGltfAudio(emitters, w.nodes, w.scene, gate, factory);
    for (const d of [...built[0]!.disposers].reverse()) d();
    gate.notifyGesture();
    expect(made[0]!.disposed).toBe(true);
    expect(made[0]!.playCalls).toBe(0);
    w.dispose();
  });

  it('an emitter whose node is not in the loaded glb is skipped', () => {
    const w = world();
    const { factory, made } = fakes();
    const lost = emitters.map((e) => ({ ...e, node: 9 }));
    expect(buildGltfAudio(lost, w.nodes, w.scene, createAudioGestureGate(), factory)).toEqual([]);
    expect(made).toHaveLength(0);
    w.dispose();
  });

  // The cone faces the node's local -Z (the draft's rule). Checked against a
  // marker placed one unit along that axis, under the loader's handedness
  // root (z mirrored) and with the node turned 90° about Y, so the expected
  // direction comes from the scene graph, not from the code under test.
  const conedWorld = () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode('__root__', scene);
    root.scaling = new Vector3(1, 1, -1);
    const node = new TransformNode('audio:Horn', scene);
    node.parent = root;
    node.position = new Vector3(3, 1, 2);
    node.rotationQuaternion = Quaternion.RotationAxis(new Vector3(0, 1, 0), Math.PI / 2);
    (node as unknown as { _internalMetadata: unknown })._internalMetadata = { gltf: { pointers: ['/nodes/1'] } };
    const marker = new TransformNode('marker', scene);
    marker.parent = node;
    marker.position = new Vector3(0, 0, -1);
    marker.computeWorldMatrix(true);
    const along = marker.getAbsolutePosition().subtract(node.getAbsolutePosition()).normalize();
    return { scene, nodes: [root, node], along, dispose: () => engine.dispose() };
  };
  const conedEmitters = readAudioEmitters(
    gltf({
      ...FULL,
      emitters: [{ ...FULL.emitters[0], positional: { shapeType: 'cone', coneInnerAngle: 0.5, coneOuterAngle: 1.5, coneOuterGain: 0.25 } }],
    }),
    GLB,
  );

  it("a speaker turned 90°: the sound's cone points along the node's world -Z, with its angles and gain", () => {
    const w = conedWorld();
    const { factory, made } = fakes();
    const built = buildGltfAudio(conedEmitters, w.nodes, w.scene, createAudioGestureGate(), factory);
    const cone = made[0]!.options.cone!;
    expect(cone).toMatchObject({ innerAngle: 0.5, outerAngle: 1.5, outerGain: 0.25 });
    const round = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e6) / 1e6 + 0);
    expect(round(cone.direction)).toEqual(round(w.along));
    // Not trivially the default: the turn and the mirror both moved it.
    expect(round(cone.direction)).not.toEqual([0, 0, -1]);
    expect(round(built[0]!.direction!)).toEqual(round(w.along));
    w.dispose();
  });

  it('through the real glTF loader: the cone faces a marker placed one unit along the emitter node -Z in glTF space', async () => {
    // glTF space (right-handed): the emitter at (3, 1, 2), turned by a unit
    // quaternion; the marker at translation + R·(0, 0, -1), computed here.
    const q = [0.2, -0.5, 0.3, 0];
    q[3] = Math.sqrt(1 - q[0]! ** 2 - q[1]! ** 2 - q[2]! ** 2);
    const [x, y, z, w] = q as [number, number, number, number];
    const t = [3, 1, 2];
    const forward = [-(2 * (x * z + w * y)), -(2 * (y * z - w * x)), -(1 - 2 * (x * x + y * y))];
    const json = {
      asset: { version: '2.0' },
      extensionsUsed: ['KHR_audio_emitter'],
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [
        { name: 'audio:Horn', translation: t, rotation: q, extensions: { KHR_audio_emitter: { emitter: 0 } } },
        { name: 'Ahead', translation: t.map((v, i) => v + forward[i]!) },
      ],
      extensions: {
        KHR_audio_emitter: {
          ...FULL,
          emitters: [{ ...FULL.emitters[0], positional: { shapeType: 'cone', coneInnerAngle: 0.5, coneOuterAngle: 1.5 } }],
        },
      },
    };
    const text = new TextEncoder().encode(JSON.stringify(json));
    const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
    padded.set(text);
    const glb = new Uint8Array(12 + 8 + padded.length);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, glb.length, true);
    view.setUint32(12, padded.length, true);
    view.setUint32(16, 0x4e4f534a, true);
    glb.set(padded, 20);

    const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const container = await loadGlbContainer(glb.buffer, scene, 'horn.glb');
    container.addAllToScene();
    const nodes = [...container.transformNodes, ...container.meshes];
    const { factory, made } = fakes();
    buildGltfAudio(readAudioEmitters(json, GLB), nodes, scene, createAudioGestureGate(), factory);
    const byName = (n: string) => nodes.find((m) => m.name === n)!;
    for (const n of nodes) n.computeWorldMatrix(true);
    const along = byName('Ahead').getAbsolutePosition().subtract(byName('audio:Horn').getAbsolutePosition()).normalize();
    const d = made[0]!.options.cone!.direction;
    expect(d.x).toBeCloseTo(along.x, 6);
    expect(d.y).toBeCloseTo(along.y, 6);
    expect(d.z).toBeCloseTo(along.z, 6);
    engine.dispose();
  });

  it('an omnidirectional emitter gives the sound no cone and reports no direction', () => {
    const w = world();
    const { factory, made } = fakes();
    const built = buildGltfAudio(emitters, w.nodes, w.scene, createAudioGestureGate(), factory);
    expect(made[0]!.options.cone).toBeUndefined();
    expect(built[0]!.direction).toBeUndefined();
    w.dispose();
  });
});
