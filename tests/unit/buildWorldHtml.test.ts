// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * buildWorld builds the 4.0 `html` entity (§4.6): a quad in the entity's local
 * XY plane plus a sandboxed iframe, registered, never walkable, disposed with
 * the world. It is no longer a capability gap. Without a DOM host (a headless
 * embedder) the quad still builds and the gap is reported honestly.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createCapabilityRegistry, DEGRADE_TIER_REASONS } from '../../src/capabilities/capabilityRegistry';
import type { HtmlSurface } from '../../src/scene/htmlEntity';

const BASE = 'http://worlds.example/w/index.veml';

const WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Panel</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane">
      <transform><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="20" y="1" z="20"/></transform>
    </primitive>
    <html tag="panel" id="panel-1" url="panel/index.html" on-message="panel.event">
      <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
    </html>
  </environment>
</veml>`;

function parse() {
  const r = parseWorld40Xml(WORLD, BASE);
  if (!r.ok) throw new Error('fixture parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

function makeScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

describe('the html entity builds (§4.6)', () => {
  it('a quad and a sandboxed iframe, registered and not walkable; disposed with the world', async () => {
    const { scene, dispose } = makeScene();
    const registry = createEntityRegistry();
    const capabilities = createCapabilityRegistry();
    const built: HtmlSurface[] = [];
    await buildWorld(parse(), scene, registry, {
      capabilityRegistry: capabilities,
      htmlHost: { document },
      onHtmlBuilt: (s) => built.push(s),
    });

    const entry = registry.get('panel-1');
    expect(entry?.type).toBe('html');
    expect(registry.walkableMeshes().map((m) => m.name)).not.toContain(entry?.rootNode?.name);
    expect(built).toHaveLength(1);
    expect(built[0]!.onMessage).toBe('panel.event');

    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute('src')).toBe('http://worlds.example/w/panel/index.html');
    const sandbox = iframe!.getAttribute('sandbox') ?? '';
    expect(sandbox.split(/\s+/)).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-same-origin');
    expect(iframe!.getAttribute('referrerpolicy')).toBe('no-referrer');

    expect(capabilities.report().gaps.find((g) => g.feature === 'html')).toBeUndefined();

    registry.disposeAll();
    expect(document.querySelector('iframe')).toBeNull();
    dispose();
  });

  it('without a DOM host the quad builds and the gap is reported as degraded', async () => {
    const { scene, dispose } = makeScene();
    const registry = createEntityRegistry();
    const capabilities = createCapabilityRegistry();
    await buildWorld(parse(), scene, registry, { capabilityRegistry: capabilities });
    expect(registry.get('panel-1')?.type).toBe('html');
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    const gap = capabilities.report().gaps.find((g) => g.feature === 'html');
    expect(gap?.kind).toBe('degraded');
    registry.disposeAll();
    dispose();
  });

  it('html is no longer in the degrade table', () => {
    expect('html' in DEGRADE_TIER_REASONS).toBe(false);
  });
});
