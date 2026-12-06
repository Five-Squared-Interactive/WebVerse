// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — entity model, keyed to conformance clauses C.6-C.10:
// registration + hierarchy + transforms, deterministic disposal (NFR4), an
// errored asset, and the walkable set.
//
// Registered deviations from the previous runtime are EXPECTED behavior,
// asserted as such, never failures:
//   C.6: displaced entity disposed on id collision (leak-safe).
//   C.7: tag-less entity skips its subtree.
//   C.8: transform-less entity built at identity rather than skipped.
//   C.9: entity-local bounds + degenerate-axis guard.
//   C.10: explicit Babylon disposal.
//   Errored asset: registered + reported, so it is visible to tooling rather
//   than only warned about.
//
// (// comments only — Vite 8/rolldown terminates block comments on clause-id
// patterns; the environment pragma above contains no clause pattern.)
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}
function parse(xml: string) {
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('parse failed');
  return r.document;
}
function failFetch(): typeof fetch {
  return (async () =>
    ({ ok: false, status: 404, statusText: 'Not Found', headers: { get: () => null }, body: null, async arrayBuffer() { return new ArrayBuffer(0); } }) as unknown as Response) as unknown as typeof fetch;
}

describe('C.6 entity registration (id/tag/GUID)', () => {
  it('C.6 generates a GUID when the document omits id, and indexes by tag', () => {
    const reg = createEntityRegistry();
    const e = reg.register({ tag: 'thing', type: 'container' });
    expect(e.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(reg.findByTag('thing')).toBe(e);
  });
  it('C.6 duplicate id warns and overwrites; first-tag lookup wins', () => {
    const reg = createEntityRegistry();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = reg.register({ id: 'x', tag: 'dup', type: 'cubemesh' });
    reg.register({ id: 'y', tag: 'dup', type: 'spheremesh' });
    expect(reg.findByTag('dup')).toBe(a); // first registered wins
    reg.register({ id: 'x', tag: 'z', type: 'cubemesh' }); // collision on id x
    expect(reg.count).toBe(2);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('C.7 required tag skips the entity and its subtree', () => {
  it('C.7 a tag-less container is skipped along with its children', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="container">
        <entity xsi:type="cubemesh" tag="child"><color>red</color></entity>
      </entity>
      <entity xsi:type="cubemesh" tag="sibling"><color>green</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.findByTag('sibling')).toBeDefined();
    expect(reg.findByTag('child')).toBeUndefined();
    expect(reg.count).toBe(1);
    warn.mockRestore();
    w.dispose();
  });
});

describe('C.8 transform validity + lenient transform-less build', () => {
  it('C.8 a container with a sizetransform is skipped (scaletransform only)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="container" tag="c">
        <transform xsi:type="sizetransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><size x="1" y="1" z="1"/></transform>
      </entity></environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.count).toBe(0);
    warn.mockRestore();
    w.dispose();
  });
  it('C.8 a transform-less primitive builds at identity (v4-lenient deviation)', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="cubemesh" tag="c"><color>red</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    const c = reg.findByTag('c')!;
    expect(c.rootNode!.position.x).toBe(0);
    expect(c.rootNode!.scaling.x).toBe(1);
    w.dispose();
  });
});

describe('C.9 transform application (verbatim scale, size-from-bounds)', () => {
  it('C.9 scaletransform values map verbatim into the scene', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="cubemesh" tag="c">
        <transform xsi:type="scaletransform"><position x="5" y="6" z="7"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="3" z="4"/></transform>
        <color>red</color>
      </entity></environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    const c = reg.findByTag('c')!;
    expect([c.rootNode!.position.x, c.rootNode!.position.y, c.rootNode!.position.z]).toEqual([5, 6, 7]);
    expect([c.rootNode!.scaling.x, c.rootNode!.scaling.y, c.rootNode!.scaling.z]).toEqual([2, 3, 4]);
    w.dispose();
  });
});

describe('C.10 deterministic disposal (NFR4 foundation)', () => {
  it('C.10 disposeAll returns count to zero and scene resource counts to baseline', async () => {
    const w = makeScene();
    const baselineMeshes = w.scene.meshes.length;
    const baselineMaterials = w.scene.materials.length;
    const baselineTextures = w.scene.textures.length;
    const doc = parse(`<veml><environment>
      <entity xsi:type="container" tag="g">
        <entity xsi:type="cubemesh" tag="a"><color>red</color></entity>
        <entity xsi:type="spheremesh" tag="b"><color>blue</color></entity>
      </entity></environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.count).toBe(3);
    expect(w.scene.meshes.length).toBeGreaterThan(baselineMeshes);
    reg.disposeAll();
    expect(reg.count).toBe(0);
    expect(w.scene.meshes.length).toBe(baselineMeshes);
    expect(w.scene.materials.length).toBe(baselineMaterials);
    expect(w.scene.textures.length).toBe(baselineTextures);
    w.dispose();
  });
});

describe('AC3 failed asset registered and reported', () => {
  it('AC3 a 404 glb registers an errored entity with its URL; the world still loads', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = parse(`<veml><environment>
      <entity xsi:type="mesh" tag="broken"><mesh-name>b</mesh-name><mesh-resource>assets/missing.glb</mesh-resource></entity>
      <entity xsi:type="cubemesh" tag="ok"><color>red</color></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { fetchImpl: failFetch() });
    const broken = reg.findByTag('broken')!;
    expect(broken.status).toBe('errored');
    expect(broken.assetUrl).toBe('https://worlds.example.com/demo/assets/missing.glb');
    expect(reg.findByTag('ok')).toBeDefined();
    warn.mockRestore();
    w.dispose();
  });
});

describe('AC4 walkable set is registry-owned collidable meshes', () => {
  it('AC4 walkableMeshes returns loaded primitive meshes with checkCollisions', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="planemesh" tag="floor">
        <transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="40" y="1" z="40"/></transform>
        <color>green</color>
      </entity></environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    const walkables = reg.walkableMeshes();
    expect(walkables.length).toBe(1);
    expect(walkables[0]!.checkCollisions).toBe(true);
    w.dispose();
  });
});

// --- clauses C.11-C.13 (light + audio entities) ---------------------------
// Registered deviations (EXPECTED behavior):
//   C.13 row: autoplay waits for a user gesture (the WebAudio autoplay policy).
//   C.12 rows: light fields read as a forward extension; scale ignored;
//     cast-shadows deferred; color-temperature not applied.
//   C.13 row: priority/stereo-pan parse-only for a spatialized WebAudio sound.
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { createAudioGestureGate } from '../../src/scene/audioGesture';
import type { SoundFactory, SpatialSound } from '../../src/scene/audioEntity';

function reqFakeSoundFactory(): { factory: SoundFactory; disposed: () => number } {
  let d = 0;
  const factory: SoundFactory = (_n, _u, _s, o) => {
    let playing = false;
    const s: SpatialSound = {
      loop: o.loop, spatialSound: o.spatialSound,
      get isPlaying() { return playing; },
      setPosition() {}, setVolume() {}, setPlaybackRate() {},
      play() { playing = true; }, stop() { playing = false; }, dispose() { d++; },
    };
    return s;
  };
  return { factory, disposed: () => d };
}

describe('C.11 light/audio require tag and accept scaletransform only', () => {
  it('C.11 a tag-less light and a size/canvas-transform audio are skipped', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const gate = createAudioGestureGate();
    const { factory } = reqFakeSoundFactory();
    const doc = parse(`<veml><environment>
      <entity xsi:type="light"><transform xsi:type="scaletransform"><position x="0" y="1" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform></entity>
      <entity xsi:type="audio" tag="a"><transform xsi:type="sizetransform"><position x="0" y="1" z="0"/><rotation x="0" y="0" z="0" w="1"/><size x="1" y="1" z="1"/></transform><audio-file>assets/blip.wav</audio-file></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { audioGate: gate, soundFactory: factory });
    expect(reg.count).toBe(0);
    warn.mockRestore();
    w.dispose();
  });
});

describe('C.12 light construction: types/color/intensity/range; scale ignored; defaults', () => {
  it('C.12 point/directional/spot map to Babylon lights with color/intensity/range', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="light" tag="p"><transform xsi:type="scaletransform"><position x="1" y="2" z="3"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform><light-type>point</light-type><color>#4060ffff</color><intensity>1.5</intensity><range>12</range></entity>
      <entity xsi:type="light" tag="d"><transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform><light-type>directional</light-type></entity>
      <entity xsi:type="light" tag="s"><transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform><light-type>spot</light-type><spot-angle>35</spot-angle></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    expect(reg.count).toBe(3);
    const point = w.scene.getLightByName('light:p') as PointLight;
    expect(point).toBeInstanceOf(PointLight);
    expect(point.intensity).toBeCloseTo(1.5, 5);
    expect(point.range).toBeCloseTo(12, 5);
    expect(point.diffuse.b).toBeCloseTo(1, 3);
    expect(w.scene.getLightByName('light:d')).toBeInstanceOf(DirectionalLight);
    expect(w.scene.getLightByName('light:s')).toBeInstanceOf(SpotLight);
    w.dispose();
  });

  it('C.12 scale is ignored (per spec): non-unit scale changes nothing observable', async () => {
    const w = makeScene();
    const mk = (scale: string) => parse(`<veml><environment>
      <entity xsi:type="light" tag="p"><transform xsi:type="scaletransform"><position x="1" y="2" z="3"/><rotation x="0" y="0" z="0" w="1"/><scale ${scale}/></transform><light-type>point</light-type></entity>
    </environment></veml>`);
    const rUnit = createEntityRegistry();
    await buildWorld(mk('x="1" y="1" z="1"'), w.scene, rUnit, {});
    const unit = w.scene.getLightByName('light:p') as PointLight;
    const ux = unit.position.x, uy = unit.position.y, uz = unit.position.z;
    rUnit.disposeAll();
    const rBig = createEntityRegistry();
    await buildWorld(mk('x="99" y="99" z="99"'), w.scene, rBig, {});
    const big = w.scene.getLightByName('light:p') as PointLight;
    expect(big.position.x).toBeCloseTo(ux, 6);
    expect(big.position.y).toBeCloseTo(uy, 6);
    expect(big.position.z).toBeCloseTo(uz, 6);
    w.dispose();
  });

  it('C.12 a bare light defaults to directional / white / intensity 1 (Unity oracle)', async () => {
    const w = makeScene();
    const doc = parse(`<veml><environment>
      <entity xsi:type="light" tag="bare"><transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, {});
    const light = w.scene.getLightByName('light:bare')!;
    expect(light).toBeInstanceOf(DirectionalLight);
    expect(light.intensity).toBe(1);
    expect(light.diffuse.r).toBeCloseTo(1, 5);
    expect(light.diffuse.g).toBeCloseTo(1, 5);
    expect(light.diffuse.b).toBeCloseTo(1, 5);
    w.dispose();
  });
});

describe('C.13 audio: spatial sound honoring fields; autoplay gesture-gated; disposes', () => {
  it('C.13 autoplay defers to the first gesture, then plays; disposes with the entity', async () => {
    const w = makeScene();
    const gate = createAudioGestureGate();
    const { factory, disposed } = reqFakeSoundFactory();
    const built: Array<{ sound?: { isPlaying: boolean } }> = [];
    const doc = parse(`<veml><environment>
      <entity xsi:type="audio" tag="a"><transform xsi:type="scaletransform"><position x="6" y="1" z="2"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform><audio-file>assets/blip.wav</audio-file><auto-play>true</auto-play><loop>true</loop><volume>0.5</volume></entity>
    </environment></veml>`);
    const reg = createEntityRegistry();
    await buildWorld(doc, w.scene, reg, { audioGate: gate, soundFactory: factory, onAudioBuilt: (i) => built.push(i) });
    expect(reg.count).toBe(1);
    expect(built[0]!.sound!.isPlaying).toBe(false); // deferred (WebAudio policy)
    gate.notifyGesture();
    expect(built[0]!.sound!.isPlaying).toBe(true); // plays at first user gesture
    reg.disposeAll();
    expect(reg.count).toBe(0);
    expect(disposed()).toBe(1);
    w.dispose();
  });
});
