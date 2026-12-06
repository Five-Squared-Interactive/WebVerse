// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The real-Sound factory and a directional cone. Babylon's legacy `Sound`
 * aims a cone only through a sound attached to a node, so the factory sets the
 * world-space direction on the AudioV2 sound the legacy one wraps, which is
 * what Babylon's own attached path writes. Headless browsers have no audio
 * device, so `Sound` is replaced here by a stand-in shaped like Babylon 9's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';

interface Made {
  name: string;
  url: string | null;
  options: Record<string, unknown>;
  /** What `setAudioBuffer` was given, in order. */
  buffers: unknown[];
  coneCalls: Array<[number, number, number]>;
  _soundV2?: { spatial: { orientation: Vector3 } };
}
const made: Made[] = [];
let withV2 = true;

vi.mock('@babylonjs/core/Audio/sound', () => ({
  Sound: class {
    name: string;
    url: string | null;
    options: Record<string, unknown>;
    buffers: unknown[] = [];
    coneCalls: Array<[number, number, number]> = [];
    _soundV2?: { spatial: { orientation: Vector3 } };
    setAudioBuffer(buffer: unknown): void {
      this.buffers.push(buffer);
    }
    constructor(name: string, url: string | null, _scene: unknown, _ready: unknown, options: Record<string, unknown>) {
      this.name = name;
      this.url = url;
      this.options = options;
      // Babylon's default orientation is +X.
      if (withV2) this._soundV2 = { spatial: { orientation: new Vector3(1, 0, 0) } };
      made.push(this as unknown as Made);
    }
    setDirectionalCone(inner: number, outer: number, gain: number): void {
      this.coneCalls.push([inner, outer, gain]);
    }
  },
}));

const { createSound } = await import('../../src/scene/audioChunk');
const { ANY_ORIGIN, createWorldRules, setWorldAccess } = await import('../../src/net/worldRequests');
const { log } = await import('../../src/logging/runtimeLog');
const scene = {} as Scene;
const base = { loop: true, volume: 1, spatialSound: true };

describe('createSound: directional cones', () => {
  beforeEach(() => {
    made.length = 0;
    withV2 = true;
    // These sounds name files nobody serves; what is asked of the network is the next block's subject.
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(0), { status: 200 }));
  });

  it('a cone sets the world direction on the AudioV2 sound and the cone in degrees (full angles)', () => {
    createSound('audio:Horn', 'https://x/h.mp3', scene, {
      ...base,
      cone: { innerAngle: Math.PI / 6, outerAngle: Math.PI / 2, outerGain: 0.25, direction: { x: 0, y: 0, z: 1 } },
    });
    const s = made[0]!;
    const o = s._soundV2!.spatial.orientation;
    expect([o.x, o.y, o.z]).toEqual([0, 0, 1]);
    expect(s.coneCalls).toHaveLength(1);
    const [inner, outer, gain] = s.coneCalls[0]!;
    expect(inner).toBeCloseTo(30, 9);
    expect(outer).toBeCloseTo(90, 9);
    expect(gain).toBe(0.25);
  });

  it('no cone asked: no cone set and the orientation untouched', () => {
    createSound('audio:Fountain', 'https://x/f.mp3', scene, base);
    expect(made[0]!.coneCalls).toEqual([]);
    const o = made[0]!._soundV2!.spatial.orientation;
    expect([o.x, o.y, o.z]).toEqual([1, 0, 0]);
  });

  it('the direction cannot be set: the sound stays omnidirectional rather than face the wrong way', () => {
    withV2 = false;
    createSound('audio:Horn', 'https://x/h.mp3', scene, {
      ...base,
      cone: { innerAngle: 0.5, outerAngle: 1.5, outerGain: 0.25, direction: { x: 0, y: 0, z: 1 } },
    });
    expect(made[0]!.coneCalls).toEqual([]);
  });
});

describe('createSound: where the sound\'s bytes come from', () => {
  beforeEach(() => {
    made.length = 0;
    withV2 = true;
  });

  it('asks for the file as the world may ask and gives Babylon the bytes, never the address', async () => {
    const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
    const world = {} as Scene;
    setWorldAccess(
      world,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        calls.push({ url: String(input), credentials: init?.credentials });
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      }) as typeof fetch),
    );

    createSound('audio:Horn', 'https://evil.example/h.mp3', world, base);

    expect(made[0]!.url).toBeNull();
    await vi.waitFor(() => expect(made[0]!.buffers).toHaveLength(1));
    expect(calls).toEqual([{ url: 'https://evil.example/h.mp3', credentials: 'omit' }]);
    expect([...new Uint8Array(made[0]!.buffers[0] as ArrayBuffer)]).toEqual([1, 2, 3]);
  });

  it('a file on the page\'s own origin, named by a world from elsewhere, is not asked for: one line, a silent sound', async () => {
    const asked: string[] = [];
    const world = {} as Scene;
    setWorldAccess(
      world,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
      ) => {
        asked.push(String(input));
        return new Response(new Uint8Array([1]), { status: 200 });
      }) as typeof fetch),
    );
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});

    createSound('audio:Voicemail', 'https://client.example/account/voicemail.mp3', world, base);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(String(warn.mock.calls[0]![0])).toContain('[webverse]');
    expect(String(warn.mock.calls[0]![0])).toContain('/account/voicemail.mp3');
    expect(asked).toEqual([]);
    expect(made[0]!.buffers).toEqual([]);
    warn.mockRestore();
  });

  it('a sound written into the document itself is given to Babylon as it is', () => {
    createSound('audio:Beep', 'data:audio/wav;base64,UklGRg==', scene, base);
    expect(made[0]!.url).toBe('data:audio/wav;base64,UklGRg==');
  });
});
