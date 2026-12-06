// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Shell port: apps/webverse loads VEML 4.0 via
 * packages/veml-parse. Covered here:
 *   1  §1.4 routing (4.0 → veml-parse path; 3.1 → legacy prototype parser)
 *   2  worldSession end-to-end 4.0 load (entities + entry-point arrival)
 *   3  fragment binding on a 4.0 world (+ unknown-fragment fallback)
 *   4  portals: 4.0 link label-as-attribute ≡ 3.1 element-text form
 *   5  §5.2 locomotion hints reach the document model (→ controller)
 *   6  tolerance: unknown 4.0 element warns, world still loads
 *   7  HTML: primary prefixed form ≡ its XML equivalent
 *   8  sugar: ergonomic tags expand losslessly onto the primary form
 *   9  demo: the converted 4.0 world parses with zero warnings; 3.1 fixtures
 *      still parse (legacy path pinned)
 *   10 ingest-shape 3.1 documents still load via the legacy path
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { parseWorldText } from '../../src/veml/parse40';
import { parseVemlHtml, expandSugarToPrimary } from '../../src/veml/htmlDialect';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

const HALF_PI = Math.PI / 2;
const URL40 = 'https://example.test/worlds/port/world.veml';

const W40 = `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Port World</title></metadata>
  <environment>
    <locomotion gravity="1.62" jump-height="2"/>
    <entry-point id="default">
      <position x="2" y="0" z="-5"/>
      <rotation x="0" y="0.7071068" z="0" w="0.7071068"/>
    </entry-point>
    <entry-point id="gallery-east">
      <position x="20" y="0" z="0"/>
    </entry-point>
    <primitive tag="floor" shape="plane" color="#3a5f3aff">
      <transform>
        <position x="0" y="0" z="0"/>
        <scale x="20" y="1" z="20"/>
      </transform>
    </primitive>
    <primitive tag="portal" shape="cube" color="#8a2be2ff">
      <transform><position x="4" y="1" z="6"/></transform>
      <link href="../other/index.veml" label="Other World"/>
    </primitive>
  </environment>
</veml>`;

const W31_PORTAL = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Legacy portal</title></metadata>
  <environment>
    <entity xsi:type="cubemesh" tag="portal">
      <transform xsi:type="scaletransform">
        <position x="4" y="1" z="6"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/>
      </transform>
      <link href="../other/index.veml">Other World</link>
      <color>#8a2be2ff</color>
    </entity>
  </environment>
</veml>`;

function makeInput(): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward: 0, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('1 — §1.4 routing (issue #47)', () => {
  it('a 4.0-namespace document parses via the veml-parse path (declaredVersion 4.0)', async () => {
    const r = await parseWorldText(W40, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('4.0');
    expect(r.document.metadata.title).toBe('Port World');
  });

  it('a 3.1-namespace document still parses via the legacy prototype parser', async () => {
    const r = await parseWorldText(W31_PORTAL, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('3.1');
  });

  it('a namespace-less document WITH version routes 4.0 (§1.4 discriminator)', async () => {
    const r = await parseWorldText(W40.replace(' xmlns="http://www.fivesqd.com/schemas/veml/4.0"', ''), URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('4.0');
  });
});

describe('2 — worldSession loads a 4.0 world end-to-end (issue #47)', () => {
  it('builds the entities and arrives at entry-point id="default" with the authored pose', async () => {
    vi.stubGlobal('fetch', async () => new Response(W40, { status: 200 }));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({ engine, input: makeInput(), noWorld: makeNoWorld(noScene) });

    const result = await session.loadWorld('/port.veml');
    expect(result.ok).toBe(true);

    const st = session.state();
    expect(st.spawn.feet.x).toBeCloseTo(2, 5);
    expect(st.spawn.feet.z).toBeCloseTo(-5, 5);
    expect(st.spawn.yawRad).toBeCloseTo(HALF_PI, 4);

    const { camera, controller } = session.active();
    expect(camera.position.x).toBeCloseTo(2, 4);
    expect(camera.position.z).toBeCloseTo(-5, 4);
    expect(controller.yaw).toBeCloseTo(HALF_PI, 4);
    // The two primitives were built into the scene (floor + portal + any
    // session scaffolding meshes — at minimum the world meshes exist).
    expect(session.active().scene.meshes.length).toBeGreaterThanOrEqual(2);

    session.dispose();
    engine.dispose();
  });
});

describe('3 — fragment binding on a 4.0 world (issue #47)', () => {
  it('#gallery-east arrives at that entry point', async () => {
    const r = await parseWorldText(W40, `${URL40}#gallery-east`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.spawn?.position.x).toBe(20);
  });

  it('an unknown fragment falls back to default with a warning', async () => {
    const r = await parseWorldText(W40, `${URL40}#no-such-place`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.spawn?.position.x).toBe(2);
    expect(r.report.warnings.map((w) => w.name).join(' ')).toContain('unknown-fragment');
  });
});

describe('4 — portals across the two grammars (issue #47)', () => {
  it('a 4.0 link (label attribute) produces the same portal model as the 3.1 element-text form', async () => {
    const r40 = await parseWorldText(W40, URL40);
    const r31 = await parseWorldText(W31_PORTAL, URL40);
    expect(r40.ok && r31.ok).toBe(true);
    if (!r40.ok || !r31.ok) return;
    const p40 = r40.document.environment.entities.find((e) => e.tag === 'portal');
    const p31 = r31.document.environment.entities.find((e) => e.tag === 'portal');
    expect(p40?.link?.href).toBe('../other/index.veml');
    expect(p40?.link?.label).toBe('Other World');
    expect(p40?.link?.href).toBe(p31?.link?.href);
    expect(p40?.link?.label).toBe(p31?.link?.label);
    expect(p40?.link?.resolvedHref).toBe(p31?.link?.resolvedHref);
  });
});

describe('5 — §5.2 locomotion hints on the 4.0 path (issue #47)', () => {
  it('gravity and jump-height land in the document model the controller wiring reads', async () => {
    const r = await parseWorldText(W40, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.locomotion).toEqual({ gravity: 1.62, jumpHeight: 2 });
  });
});

describe('lighting profile (issue #69) — declaration mapping + end-to-end honor', () => {
  const withProfile = (name: string): string =>
    W40.replace('</metadata>', `<profile>${name}</profile></metadata>`);

  it('<profile>lighting</profile> maps into metadata.profiles with NO unsupported warning', async () => {
    const r = await parseWorldText(withProfile('lighting'), URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.metadata.profiles).toContain('lighting');
    expect(r.report.warnings.map((w) => w.name).join(' ')).not.toContain('profile-unsupported');
  });

  it('an unimplemented profile warns veml:4.0-port:profile-unsupported and the world still loads (§2/§10 degrade)', async () => {
    // The example must be a profile the shell genuinely does not implement.
    // This case was written with `sky` before that profile graduated and was
    // implemented; `sky` is now honoured, so a deferred one stands in for it.
    const r = await parseWorldText(withProfile('cinematic-viewpoint'), URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.warnings.map((w) => w.name)).toContain('veml:4.0-port:profile-unsupported');
    expect(r.document.environment.entities.length).toBeGreaterThanOrEqual(2);
  });

  // The full chain: parse40 profiles → worldSession → buildWorld → gltfChunk
  // honor → applyEnvironment stand-down. embedded-light.glb carries one
  // KHR_lights_punctual point light named 'EmbeddedGlbLight'.
  const GLB_WORLD = (profileLine: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Lit World</title>${profileLine}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
    <asset tag="lit" src="assets/embedded-light.glb"/>
  </environment>
</veml>`;

  async function loadGlbWorld(profileLine: string): Promise<{
    lightNames: string[];
    defaultLightingApplied: boolean;
    dispose: () => void;
  }> {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const glbBytes = readFileSync(
      join(process.cwd(), 'tests', 'fixtures', 'assets', 'embedded-light.glb'),
    );
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('.glb')) {
        return new Response(new Uint8Array(glbBytes), { status: 200 });
      }
      return new Response(GLB_WORLD(profileLine), { status: 200 });
    });
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({ engine, input: makeInput(), noWorld: makeNoWorld(noScene) });
    const result = await session.loadWorld('/lit.veml');
    expect(result.ok).toBe(true);
    const scene = session.active().scene;
    return {
      lightNames: scene.lights.map((l) => l.name).sort(),
      defaultLightingApplied: session.state().background?.defaultLightingProfileApplied ?? false,
      dispose: () => {
        session.dispose();
        engine.dispose();
      },
    };
  }

  it('a lighting-profile world delivers its glb light and the default rig STANDS DOWN', async () => {
    const w = await loadGlbWorld('<profile>lighting</profile>');
    expect(w.lightNames).toContain('EmbeddedGlbLight');
    expect(w.lightNames).not.toContain('defaultLightingHemispheric');
    expect(w.lightNames).not.toContain('defaultLightingKey');
    expect(w.defaultLightingApplied).toBe(false);
    w.dispose();
  });

  it('the SAME world without the profile keeps the core default: glb light stripped, default rig injected', async () => {
    const w = await loadGlbWorld('');
    expect(w.lightNames).not.toContain('EmbeddedGlbLight');
    expect(w.lightNames).toContain('defaultLightingHemispheric');
    expect(w.lightNames).toContain('defaultLightingKey');
    expect(w.defaultLightingApplied).toBe(true);
    w.dispose();
  });
});

describe('6 — tolerance on the 4.0 path (issue #47)', () => {
  it('an unknown element warns and the world still loads with its entities', async () => {
    const withUnknown = W40.replace('</environment>', '<flurble mystery="yes"/></environment>');
    const r = await parseWorldText(withUnknown, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.warnings.length).toBeGreaterThan(0);
    expect(r.document.environment.entities.length).toBeGreaterThanOrEqual(2);
  });
});

describe('7 — HTML primary prefixed form (issue #47, decision #33)', () => {
  const PRIMARY_PAGE = `<!doctype html><html><head><title>page</title></head><body>
<veml-world version="4.0">
  <veml-metadata><veml-title>Port World</veml-title></veml-metadata>
  <veml-environment>
    <veml-locomotion gravity="1.62" jump-height="2"></veml-locomotion>
    <veml-entry-point id="default">
      <veml-position x="2" y="0" z="-5"></veml-position>
      <veml-rotation x="0" y="0.7071068" z="0" w="0.7071068"></veml-rotation>
    </veml-entry-point>
    <veml-entry-point id="gallery-east">
      <veml-position x="20" y="0" z="0"></veml-position>
    </veml-entry-point>
    <veml-primitive tag="floor" shape="plane" color="#3a5f3aff">
      <veml-transform>
        <veml-position x="0" y="0" z="0"></veml-position>
        <veml-scale x="20" y="1" z="20"></veml-scale>
      </veml-transform>
    </veml-primitive>
    <veml-primitive tag="portal" shape="cube" color="#8a2be2ff">
      <veml-transform><veml-position x="4" y="1" z="6"></veml-position></veml-transform>
      <veml-link href="../other/index.veml" label="Other World"></veml-link>
    </veml-primitive>
  </veml-environment>
</veml-world></body></html>`;

  it('a veml- prefixed primary-form page parses to the SAME document as its XML form', async () => {
    const fromHtml = parseVemlHtml(PRIMARY_PAGE, URL40);
    const fromXml = await parseWorldText(W40, URL40);
    expect(fromHtml.ok && fromXml.ok).toBe(true);
    if (!fromHtml.ok || !fromXml.ok) return;
    expect(fromHtml.report.declaredVersion).toBe('4.0');
    expect(fromHtml.document).toEqual(fromXml.document);
  });
});

describe('8 — ergonomic sugar expands losslessly onto the primary form (issue #47, decision #33)', () => {
  it('veml-cube with attribute shorthands expands to a primary-form page that parses equivalently', () => {
    const sugar = `<!doctype html><html><body>
<veml-world>
  <veml-spawn position="2 0 -5"></veml-spawn>
  <veml-cube tag="box" position="1 2 3" scale="2 2 2" color="#ff0000ff"
             link="../other/index.veml" link-label="Other World"></veml-cube>
</veml-world></body></html>`;

    const expanded = expandSugarToPrimary(sugar);
    // The expansion is PRIMARY-FORM text: prefixed 4.0 vocabulary, no
    // ergonomic tags left.
    expect(expanded).toContain('<veml-world version="4.0"');
    expect(expanded).toContain('veml-primitive');
    expect(expanded).toContain('shape="cube"');
    expect(expanded).not.toContain('veml-cube');
    expect(expanded).not.toContain('veml-spawn');

    // Lossless: parsing the expansion yields the same world content the
    // legacy ergonomic parser produced — entities, transform, link, spawn.
    const viaPrimary = parseVemlHtml(expanded, URL40);
    const viaLegacy = parseVemlHtml(sugar, URL40);
    expect(viaPrimary.ok && viaLegacy.ok).toBe(true);
    if (!viaPrimary.ok || !viaLegacy.ok) return;
    const a = viaPrimary.document.environment;
    const b = viaLegacy.document.environment;
    expect(a.spawn?.position).toEqual(b.spawn?.position);
    expect(a.entities).toHaveLength(b.entities.length);
    expect(a.entities[0]?.type).toBe('cubemesh');
    expect(a.entities[0]?.transform).toEqual(b.entities[0]?.transform);
    expect(a.entities[0]?.link).toEqual(b.entities[0]?.link);
  });
});

describe('9 — demo worlds (issue #47)', () => {
  it('the converted 4.0 example parses with ZERO warnings', async () => {
    const r = await parseWorldText(readFixture('veml40-example.veml'), FIXTURE_BASE_URL);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('4.0');
    expect(r.report.warnings).toEqual([]);
    expect(r.document.environment.entities.length).toBeGreaterThanOrEqual(3);
  });

  it('the 3.1-era demo fixtures still parse via the legacy path (pinned)', async () => {
    // Red-commit correction: gullfoss.veml is the NAMESPACE-LESS prototype-era
    // wire form (no xmlns, no version) — §1.4 routes it to the LEGACY parser
    // (declaredVersion 'none'), never to the 4.0 path. The pin is the routing,
    // not a 3.1 namespace this fixture never had.
    const r = await parseWorldText(readFixture('gullfoss.veml'), FIXTURE_BASE_URL);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('none');
    expect(r.document.metadata.title).toBe('Gullfoss');
  });
});

describe('10 — ingest-shape 3.1 documents are unaffected (issue #47)', () => {
  it('a 3.1-namespace mesh world (the shape veml-ingest emits) loads via legacy', async () => {
    const ingestShaped = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Ingested</title></metadata>
  <environment>
    <spawn><position x="0" y="0" z="-5"/></spawn>
    <entity xsi:type="meshentity" tag="model">
      <transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
      <mesh-name>model</mesh-name>
      <mesh-resource>model.glb</mesh-resource>
    </entity>
  </environment>
</veml>`;
    const r = await parseWorldText(ingestShaped, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.declaredVersion).toBe('3.1');
    expect(r.document.environment.entities).toHaveLength(1);
  });
});
