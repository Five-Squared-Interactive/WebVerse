// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's sounds, under the visitor's mute and volume.
 *
 * Every sound a world makes passes through here: those its models carry and
 * those its scripts play from files. Each is heard at its own volume, times
 * the volume a script set on it, times the visitor's volume, and not at all
 * while the visitor has muted. The visitor's choice is applied last and no
 * world can change it. Nothing plays before the visitor's first press, tap or
 * key (the gesture gate); what was asked for meanwhile plays then. A sound
 * that belongs to a node follows it every frame, so a tram's bell goes where
 * the tram goes.
 */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AudioGestureGate } from '../audioGesture';
import type { SpatialSound } from '../audioEntity';

/** The visitor's choice: no world can change it. */
export interface SoundMaster {
  muted: boolean;
  /** 0 to 1. */
  volume: number;
}

export interface ModelSound {
  /** The entity's node whose model carries it: what a script names it by. Absent, no script reaches it. */
  owner?: TransformNode;
  name: string;
  sound: SpatialSound;
  /** Its own volume, from the model. */
  base: number;
  /** The node it sounds from, followed every frame; absent, it plays everywhere. */
  follow?: TransformNode;
  autoPlay: boolean;
}

export interface WorldSounds {
  /** A sound a model or a declared audio entity carries; what it returns takes it out of the mix, before its owner disposes it. */
  addModelSound(sound: ModelSound): () => void;
  /** The names of the sounds an entity's model carries. */
  names(owner: TransformNode): string[];
  /** Play, stop or set the volume (0 to 1) of an entity's sounds: the one named, or all. False when there is none. */
  play(owner: TransformNode, name?: string): boolean;
  stop(owner: TransformNode, name?: string): boolean;
  setVolume(owner: TransformNode, volume: number, name?: string): boolean;
  /** A sound from a file, played at `follow` or everywhere, under a handle. */
  playFile(sound: SpatialSound, options: { loop: boolean; volume: number; follow?: TransformNode; id?: string }): string;
  stopFile(id: string): boolean;
  setFileVolume(id: string, volume: number): boolean;
  setMaster(master: SoundMaster): void;
  /** Once a frame: each sound to where its node now is. */
  tick(): void;
  /** Each sound, whether it is playing and the volume it is heard at (for a test to read; nothing is listened to). */
  report(): Array<{ name: string; playing: boolean; volume: number }>;
  dispose(): void;
}

interface Channel {
  name: string;
  sound: SpatialSound;
  base: number;
  /** The volume a script set, 0 to 1. */
  gain: number;
  follow?: TransformNode;
  /** Waiting for the first gesture to play. */
  unhold?: () => void;
  /** The volume it was last set to. */
  heard?: number;
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

export function createWorldSounds(gate: AudioGestureGate, initial: SoundMaster): WorldSounds {
  let master: SoundMaster = { muted: initial.muted, volume: clamp01(initial.volume) };
  const byOwner = new Map<TransformNode, Channel[]>();
  const files = new Map<string, Channel>();
  let fileIds = 0;
  /** Where sounds no script can name are kept (a declared audio entity's). */
  const unowned = {} as TransformNode;

  const level = (c: Channel): void => {
    c.heard = master.muted ? 0 : clamp01(c.base * c.gain * master.volume);
    c.sound.setVolume(c.heard);
  };
  const place = (c: Channel): void => {
    if (!c.follow || c.follow.isDisposed()) return;
    c.sound.setPosition(c.follow.computeWorldMatrix(true).getTranslation());
  };
  /** Plays now, or at the first gesture; a later stop cancels what was waiting. */
  const start = (c: Channel): void => {
    c.unhold?.();
    c.unhold = gate.onGesture(() => {
      c.unhold = undefined;
      c.sound.play();
    });
  };
  const halt = (c: Channel): void => {
    c.unhold?.();
    c.unhold = undefined;
    c.sound.stop();
  };
  const pick = (owner: TransformNode, name?: string): Channel[] => {
    const all = byOwner.get(owner) ?? [];
    return name === undefined ? all : all.filter((c) => c.name === name);
  };
  const each = (list: Channel[], fn: (c: Channel) => void): boolean => {
    for (const c of list) fn(c);
    return list.length > 0;
  };
  const all = (): Channel[] => [...[...byOwner.values()].flat(), ...files.values()];

  return {
    addModelSound(s) {
      const c: Channel = { name: s.name, sound: s.sound, base: s.base, gain: 1, ...(s.follow ? { follow: s.follow } : {}) };
      const key = s.owner ?? unowned;
      const list = byOwner.get(key) ?? [];
      list.push(c);
      byOwner.set(key, list);
      level(c);
      place(c);
      if (s.autoPlay) start(c);
      let out = false;
      return () => {
        if (out) return;
        out = true;
        c.unhold?.();
        c.unhold = undefined;
        const now = byOwner.get(key);
        if (!now) return;
        const at = now.indexOf(c);
        if (at >= 0) now.splice(at, 1);
        if (now.length === 0) byOwner.delete(key);
      };
    },
    names: (owner) => (byOwner.get(owner) ?? []).map((c) => c.name),
    play: (owner, name) => each(pick(owner, name), start),
    stop: (owner, name) => each(pick(owner, name), halt),
    setVolume: (owner, volume, name) =>
      each(pick(owner, name), (c) => {
        c.gain = clamp01(volume);
        level(c);
      }),
    playFile(sound, o) {
      const id = o.id ?? `sound-${(fileIds += 1)}`;
      const c: Channel = { name: id, sound, base: clamp01(o.volume), gain: 1, ...(o.follow ? { follow: o.follow } : {}) };
      sound.loop = o.loop;
      files.set(id, c);
      level(c);
      place(c);
      start(c);
      return id;
    },
    stopFile(id) {
      const c = files.get(id);
      if (!c) return false;
      halt(c);
      return true;
    },
    setFileVolume(id, volume) {
      const c = files.get(id);
      if (!c) return false;
      c.gain = clamp01(volume);
      level(c);
      return true;
    },
    setMaster(next) {
      const m = { muted: next.muted, volume: clamp01(next.volume) };
      if (m.muted === master.muted && m.volume === master.volume) return;
      master = m;
      for (const c of all()) level(c);
    },
    tick() {
      for (const c of all()) place(c);
    },
    report: () => all().map((c) => ({ name: c.name, playing: c.sound.isPlaying, volume: c.heard ?? 0 })),
    dispose() {
      // A model's sounds are its model's to dispose; the mix lets go of them. The sounds from files are the mix's own.
      for (const c of all()) c.unhold?.();
      for (const c of files.values()) c.sound.dispose();
      byOwner.clear();
      files.clear();
    },
  };
}
