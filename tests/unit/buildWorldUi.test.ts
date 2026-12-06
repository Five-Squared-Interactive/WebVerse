// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: buildWorld builds the world-space UI tier. A canvas
// frame + text/image/button children register, parent to the frame, stay OUT
// of the walkable set (signage is not ground), and dispose cleanly (textures
// back to baseline). input/dropdown DEGRADE via the
// capability registry. jsdom -> DOMParser; NullEngine -> scene.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createCapabilityRegistry } from '../../src/capabilities/capabilityRegistry';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}
function parse(xml: string) {
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('fixture parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

const UI_WORLD = `<veml><environment>
  <entity xsi:type="canvas" tag="sign">
    <transform xsi:type="scaletransform">
      <position x="0" y="1.75" z="4"></position>
      <rotation x="0" y="0" z="0" w="1"></rotation>
      <scale x="3" y="2" z="1"></scale>
    </transform>
    <entity xsi:type="text" tag="title" text="Welcome" font-size="48" color="#ffffffff">
      <transform xsi:type="canvastransform">
        <position-percent x="0.5" y="0.25"></position-percent>
        <size-percent x="0.8" y="0.2"></size-percent>
      </transform>
    </entity>
    <entity xsi:type="image" tag="logo">
      <transform xsi:type="canvastransform">
        <position-percent x="0.5" y="0.5"></position-percent>
        <size-percent x="0.4" y="0.4"></size-percent>
      </transform>
      <image-file>assets/ui-label.png</image-file>
    </entity>
    <entity xsi:type="button" tag="enter" on-click-event="go()" color="#3c7ad2ff">
      <transform xsi:type="canvastransform">
        <position-percent x="0.5" y="0.8"></position-percent>
        <size-percent x="0.6" y="0.15"></size-percent>
      </transform>
    </entity>
    <entity xsi:type="input" tag="name-field"></entity>
  </entity>
  <entity xsi:type="dropdown" tag="menu"></entity>
</environment></veml>`;

describe('buildWorld world-space UI (Story 2.6 AC1)', () => {
  it('builds a canvas frame + text/image/button children, parented, non-walkable', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    const caps = createCapabilityRegistry();
    await buildWorld(parse(UI_WORLD), w.scene, reg, { capabilityRegistry: caps });

    // canvas + 3 UI children built (input/dropdown degrade, not built).
    expect(reg.count).toBe(4);
    const byTag = Object.fromEntries(reg.all().map((e) => [e.tag, e]));
    expect(byTag['sign']!.type).toBe('canvas');
    expect(byTag['title']!.type).toBe('text');
    expect(byTag['logo']!.type).toBe('image');
    expect(byTag['enter']!.type).toBe('button');
    for (const t of ['sign', 'title', 'logo', 'enter']) {
      expect(byTag[t]!.status).toBe('loaded');
    }

    // Children parent to the canvas frame node.
    const frame = byTag['sign']!.rootNode!;
    expect(byTag['title']!.rootNode!.parent).toBe(frame);
    expect(byTag['logo']!.rootNode!.parent).toBe(frame);
    expect(byTag['enter']!.rootNode!.parent).toBe(frame);

    // Signage is NOT walkable ground — no UI plane enters the walkable set.
    expect(reg.walkableMeshes().length).toBe(0);

    warn.mockRestore();
    w.dispose();
  });

  it('honors position-percent/size-percent on the built children', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    await buildWorld(parse(UI_WORLD), w.scene, reg, { capabilityRegistry: createCapabilityRegistry() });
    const title = reg.findByTag('title')!.rootNode!;
    title.computeWorldMatrix(true);
    // size-percent (0.8, 0.2) -> local scale; position-percent (0.5, 0.25) -> centered.
    expect(title.scaling.x).toBeCloseTo(0.8);
    expect(title.scaling.y).toBeCloseTo(0.2);
    expect(title.position.x).toBeCloseTo(0);
    expect(title.position.y).toBeCloseTo(0.25);
    warn.mockRestore();
    w.dispose();
  });

  it('input degrades (kind:degraded) and dropdown degrades (kind:unknown) — AC2', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    const caps = createCapabilityRegistry();
    await buildWorld(parse(UI_WORLD), w.scene, reg, { capabilityRegistry: caps });

    const report = caps.report();
    const input = report.gaps.find((g) => g.feature === 'input');
    const dropdown = report.gaps.find((g) => g.feature === 'dropdown');
    expect(input?.kind).toBe('degraded');
    expect(dropdown?.kind).toBe('unknown');
    // Neither was built.
    expect(reg.findByTag('name-field')).toBeUndefined();
    expect(reg.findByTag('menu')).toBeUndefined();
    warn.mockRestore();
    w.dispose();
  });

  it('a canvastransform ON a canvas is rejected (canvas + subtree skipped)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    await buildWorld(
      parse(`<veml><environment>
        <entity xsi:type="canvas" tag="bad">
          <transform xsi:type="canvastransform">
            <position-percent x="0.5" y="0.5"></position-percent>
            <size-percent x="1" y="1"></size-percent>
          </transform>
          <entity xsi:type="text" tag="child" text="x" font-size="10"></entity>
        </entity>
      </environment></veml>`),
      w.scene,
      reg,
      { capabilityRegistry: createCapabilityRegistry() },
    );
    expect(reg.count).toBe(0); // canvas skipped, child not reached
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Canvas Transform not allowed'));
    warn.mockRestore();
    w.dispose();
  });

  it('disposal returns registry count and scene textures to baseline (NFR4)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reg = createEntityRegistry();
    const baselineTextures = w.scene.textures.length;
    await buildWorld(parse(UI_WORLD), w.scene, reg, { capabilityRegistry: createCapabilityRegistry() });
    // The text DynamicTexture + the image Texture entered the scene.
    expect(w.scene.textures.length).toBeGreaterThan(baselineTextures);
    reg.disposeAll();
    expect(reg.count).toBe(0);
    expect(w.scene.textures.length).toBe(baselineTextures);
    warn.mockRestore();
    w.dispose();
  });
});
