// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// The fog profile's volumes as the client places and draws them
// (specs/veml/profiles/fog.md, fog:volume): under their entity's node, never
// solid, the nearest drawn up to the tier's cap, and their chunk loaded only
// for a world that places one. The city's first case: a cone of light under a
// street lamp, a tram's headlight, and a low fog along a street.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { startFogVolumes } from '../../src/scene/fog/fogVolumes';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { qualityProfile } from '../../src/settings/quality';
import type { VemlFogVolume } from '../../src/veml/documentModel';

const lampCone: VemlFogVolume = { shape: 'cone', density: 0.15, color: { r: 1, g: 0.89, b: 0.66, a: 1 }, falloff: 0.5, glow: 0.6 };
const headlight: VemlFogVolume = { shape: 'cylinder', density: 0.1, color: { r: 1, g: 0.96, b: 0.86, a: 1 }, falloff: 0.6, glow: 0.8 };
const streetFog: VemlFogVolume = { shape: 'box', density: 0.2, color: { r: 0.79, g: 0.81, b: 0.84, a: 1 }, falloff: 0.8, glow: 0 };

// A chunk is only ever loaded dynamically, here as in the shell.
const loadChunk = () => import('../../src/scene/fog/fogVolumeChunk');
let chunk: Awaited<ReturnType<typeof loadChunk>>;
beforeAll(async () => {
  chunk = await loadChunk();
});
const createFogVolumeLayer = (...a: Parameters<typeof chunk.createFogVolumeLayer>) => chunk.createFogVolumeLayer(...a);

function scene() {
  const s = new Scene(new NullEngine());
  const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), s);
  s.activeCamera = camera;
  return { s, camera };
}
const volumeMeshes = (s: Scene): Mesh[] => s.meshes.filter((m) => m.name.startsWith('fog-volume:')) as Mesh[];

describe('the shader', () => {
  it('GLSL on WebGL2, WGSL on WebGPU, each sampling twelve points and stopping at the scene\'s depth', () => {
    const gl = chunk.selectFogVolumeShaderSources('webgl2');
    const wg = chunk.selectFogVolumeShaderSources('webgpu');
    expect(wg.shaderLanguage).not.toBe(gl.shaderLanguage);
    expect(gl.fragmentSource).toContain('gl_FragColor');
    expect(wg.fragmentSource).toContain('fragmentOutputs.color');
    for (const src of [gl.fragmentSource, wg.fragmentSource]) {
      expect(src).toContain(`${chunk.FOG_VOLUME_STEPS}`);
      expect(src).toContain('sceneDepth');
      // The eye inside: the ray is gathered from the eye, never from behind it.
      expect(src).toMatch(/max\(max\(max\(tn\.x, tn\.y\), tn\.z\), 0\.0\)/);
      // Surfaces inside: the ray stops at the first opaque surface the depth map holds, along the view's axis.
      expect(src).toMatch(/tOut = min\(tOut, z \/ max\(dot\(d, (uniforms\.)?camForward\), 1e-4\)\)/);
    }
  });
});

describe('a layer of volumes', () => {
  it('each goes under its entity\'s node, and is never solid: not selected, not collided with', () => {
    const { s, camera } = scene();
    const lamp = new TransformNode('lamp-light', s);
    const layer = createFogVolumeLayer(s, camera, 'webgl2', 8);
    layer.add(lampCone, lamp);
    layer.add(streetFog, null);
    const [cone, fog] = volumeMeshes(s);
    expect(cone!.parent).toBe(lamp);
    expect(fog!.parent).toBeNull();
    for (const m of [cone!, fog!]) {
      expect(m.isPickable).toBe(false);
      expect(m.checkCollisions).toBe(false);
    }
    // Back faces only, so an eye inside still sees it; no depth test, the depth map stops each ray.
    const material = cone!.material!;
    expect(material.cullBackFaces).toBe(false);
    expect(material.disableDepthWrite).toBe(true);
    layer.dispose();
    expect(volumeMeshes(s)).toHaveLength(0);
  });

  it('draws the nearest first, as many as the cap allows, and none at a cap of 0', () => {
    const { s, camera } = scene();
    const layer = createFogVolumeLayer(s, camera, 'webgl2', 2);
    const at = (x: number) => {
      const n = new TransformNode(`lamp-${x}`, s);
      n.position.set(x, 3, 0);
      layer.add(lampCone, n);
    };
    [40, 5, 20, 2].forEach(at);
    layer.update();
    expect(layer.counts()).toEqual({ placed: 4, drawn: 2 });
    const visible = volumeMeshes(s).filter((m) => m.isVisible).map((m) => (m.parent as TransformNode).name).sort();
    expect(visible).toEqual(['lamp-2', 'lamp-5']);
    layer.setCap(0);
    layer.update();
    expect(layer.counts().drawn).toBe(0);
    expect(s.customRenderTargets).toHaveLength(0);
    layer.dispose();
  });

  it('a volume whose entity is hidden is not drawn', () => {
    const { s, camera } = scene();
    const tram = new TransformNode('tram', s);
    const layer = createFogVolumeLayer(s, camera, 'webgl2', 8);
    layer.add(headlight, tram);
    tram.setEnabled(false);
    layer.update();
    expect(layer.counts().drawn).toBe(0);
    tram.setEnabled(true);
    layer.update();
    expect(layer.counts().drawn).toBe(1);
    layer.dispose();
  });

  it('every tier caps them, a phone\'s lowest', () => {
    expect(qualityProfile('low').fogVolumes).toBe(8);
    expect(qualityProfile('ultra').fogVolumes).toBe(64);
    expect(qualityProfile('medium').fogVolumes).toBeLessThan(qualityProfile('high').fogVolumes);
  });
});

describe('starting them', () => {
  it('a world with no volume loads nothing', () => {
    const { s, camera } = scene();
    const loader = vi.fn();
    startFogVolumes(s, camera, 'webgl2', [], () => 8, loader).dispose();
    expect(loader).not.toHaveBeenCalled();
  });

  it('a chunk that fails to load leaves clear air and one line in the console', async () => {
    const { s, camera } = scene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const handle = startFogVolumes(s, camera, 'webgl2', [{ volume: lampCone, node: null }], () => 8, () => Promise.reject(new Error('offline')));
      await new Promise((r) => setTimeout(r, 0));
      expect(handle.layer()).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      handle.dispose();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the builder hands them over', () => {
  it('once per entity, with the node the entity is placed by; and they never enter the registry', async () => {
    const parsed = parseWorld40Xml(
      `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:fog="http://www.fivesqd.com/schemas/veml/4.0/profiles/fog" version="4.0">
        <metadata><title>t</title><profile>fog</profile></metadata>
        <environment>
          <primitive tag="street" shape="cube"/>
          <entity tag="lamp-light"><fog:volume shape="cone"/><fog:volume shape="sphere"/></entity>
          <entity tag="tram"><primitive tag="tram-body" shape="cube"/><fog:volume shape="cylinder"/></entity>
        </environment>
      </veml>`,
      'https://host/world.veml',
    );
    if (!parsed.ok) throw new Error('fixture parse failed');
    const { s } = scene();
    const registry = createEntityRegistry();
    const handed: Array<{ shapes: string[]; node: string }> = [];
    await buildWorld(parsed.document, s, registry, {
      onFogVolumes: (volumes, node) => handed.push({ shapes: volumes.map((v) => v.shape), node: node.name }),
    });
    expect(handed).toHaveLength(2);
    expect(handed.find((h) => h.shapes.length === 2)!.node).toBe(registry.findByTag('lamp-light')!.rootNode!.name);
    expect(handed.find((h) => h.shapes[0] === 'cylinder')!.node).toBe(registry.findByTag('tram')!.rootNode!.name);
    expect(registry.count).toBe(4);
  });
});
