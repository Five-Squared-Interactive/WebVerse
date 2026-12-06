// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tier: the veml-* HTML authoring dialect parser.
// jsdom supplies DOMParser('text/html') AND customElements (so the
// no-registration hard-constraint assertion is real).
import { describe, expect, it } from 'vitest';
import {
  containsVemlElement,
  isHtmlWorldUrl,
  mimeIsHtml,
  parseVemlHtml,
} from '../../src/veml/htmlDialect';
import { resolveWorldUri } from '../../src/veml/uriResolve';
import type { VemlDocument } from '../../src/veml/documentModel';

const BASE = 'https://worlds.example.com/demo/index.html';

function parse(html: string, url = BASE): VemlDocument {
  const result = parseVemlHtml(html, url);
  if (!result.ok) throw new Error(`expected ok parse; got ${result.report.errors[0]?.message}`);
  return result.document;
}

describe('detection helpers (G.1)', () => {
  it('isHtmlWorldUrl matches .html/.htm, query/hash excluded', () => {
    expect(isHtmlWorldUrl('https://x.example/world.html')).toBe(true);
    expect(isHtmlWorldUrl('https://x.example/world.htm')).toBe(true);
    expect(isHtmlWorldUrl('https://x.example/WORLD.HTML?q=1#z')).toBe(true);
    expect(isHtmlWorldUrl('https://x.example/world.veml')).toBe(false);
    expect(isHtmlWorldUrl('https://x.example/world')).toBe(false);
  });

  it('mimeIsHtml strips params and is case-insensitive', () => {
    expect(mimeIsHtml('text/html')).toBe(true);
    expect(mimeIsHtml('text/html; charset=utf-8')).toBe(true);
    expect(mimeIsHtml('TEXT/HTML')).toBe(true);
    expect(mimeIsHtml('text/xml')).toBe(false);
    expect(mimeIsHtml(null)).toBe(false);
    expect(mimeIsHtml(undefined)).toBe(false);
  });

  it('containsVemlElement detects any veml-* element', () => {
    const has = new DOMParser().parseFromString('<div><veml-cubemesh></veml-cubemesh></div>', 'text/html');
    const hasNot = new DOMParser().parseFromString('<div><p>hi</p></div>', 'text/html');
    expect(containsVemlElement(has)).toBe(true);
    expect(containsVemlElement(hasNot)).toBe(false);
  });
});

describe('element vocabulary (G.2)', () => {
  const doc = parse(`
    <veml-world title="Vocab">
      <veml-background color="green"></veml-background>
      <veml-spawn position="1 2 3" rotation="0 0 0 1"></veml-spawn>
      <veml-mesh tag="m" src="model.glb" mesh-name="Body" position="0 1 0"></veml-mesh>
      <veml-light tag="lt" light-type="point" color="white" intensity="2" range="10"></veml-light>
      <veml-container tag="c" position="5 0 0">
        <veml-cubemesh tag="kid" color="#ff0000"></veml-cubemesh>
      </veml-container>
    </veml-world>`);

  it('reads the veml-world root: title + declaredVersion none', () => {
    expect(doc.declaredVersion).toBe('none');
    expect(doc.metadata.title).toBe('Vocab');
    expect(doc.metadata.capabilities).toEqual([]);
  });

  it('reads structure elements: background + spawn', () => {
    expect(doc.environment.background).toEqual({ kind: 'color', color: 'green' });
    expect(doc.environment.spawn).toEqual({
      position: { x: 1, y: 2, z: 3 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
  });

  it('veml-<xsi-type> maps to the entity subtype; src -> the primary resource', () => {
    const mesh = doc.environment.entities[0]!;
    const light = doc.environment.entities[1]!;
    const container = doc.environment.entities[2]!;
    expect(mesh.type).toBe('mesh');
    expect(mesh.tag).toBe('m');
    // src fills mesh-resource (the type's first resource field).
    expect((mesh as { meshResources: { raw: string; resolved: string }[] }).meshResources).toEqual([
      { raw: 'model.glb', resolved: resolveWorldUri('model.glb', BASE) },
    ]);
    expect((mesh as { meshName?: string }).meshName).toBe('Body');
    expect(mesh.transform).toEqual({
      kind: 'scaletransform',
      position: { x: 0, y: 1, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
    });

    expect(light.type).toBe('light');
    expect(light).toMatchObject({ lightType: 'point', color: 'white', intensity: 2, range: 10, castShadows: false });

    // Nested veml-* elements are child entities (hierarchy nests as written).
    expect(container.type).toBe('container');
    expect(container.children).toHaveLength(1);
    expect(container.children[0]!.type).toBe('cubemesh');
    expect((container.children[0] as { color?: string }).color).toBe('#ff0000');
    // The child has no transform attrs -> transform absent (matches XML no-<transform>).
    expect(container.children[0]!.transform).toBeUndefined();
  });
});

describe('shorthand attributes -> model fields with XSD defaults (G.3)', () => {
  it('selects the transform kind from which shorthand is present', () => {
    const d = parse(`
      <veml-world>
        <veml-cubemesh tag="scaled" position="1 2 3" scale="2 2 2"></veml-cubemesh>
        <veml-mesh tag="sized" size="4 5 6"></veml-mesh>
        <veml-canvas tag="ui" position-percent="0.5 0.5" size-percent="0.25 0.25" align-horizontal="center"></veml-canvas>
        <veml-cubemesh tag="posonly" rotation="0 0 0 1"></veml-cubemesh>
        <veml-cubemesh tag="bare"></veml-cubemesh>
      </veml-world>`);
    const byTag = Object.fromEntries(d.environment.entities.map((e) => [e.tag, e]));
    expect(byTag['scaled']!.transform).toMatchObject({ kind: 'scaletransform', scale: { x: 2, y: 2, z: 2 } });
    expect(byTag['sized']!.transform).toMatchObject({ kind: 'sizetransform', size: { x: 4, y: 5, z: 6 } });
    expect(byTag['ui']!.transform).toMatchObject({
      kind: 'canvastransform',
      positionPercent: { x: 0.5, y: 0.5 },
      sizePercent: { x: 0.25, y: 0.25 },
      alignHorizontal: 'center',
    });
    // position/rotation only -> scaletransform with the default (1,1,1) scale.
    expect(byTag['posonly']!.transform).toMatchObject({ kind: 'scaletransform', scale: { x: 1, y: 1, z: 1 } });
    // no transform attrs at all -> absent.
    expect(byTag['bare']!.transform).toBeUndefined();
  });

  it('applies XSD defaults for absent per-subtype attributes (deliberate default case)', () => {
    const d = parse(`<veml-world><veml-audio tag="a" src="blip.wav"></veml-audio></veml-world>`);
    const audio = d.environment.entities[0]!;
    // src -> audio-file; the audio XSD element defaults apply unchanged.
    expect(audio).toMatchObject({
      type: 'audio',
      autoPlay: true,
      loop: true,
      priority: 0,
      volume: 1,
      pitch: 0,
      stereoPan: 0,
    });
    expect((audio as { audioFile?: { raw: string } }).audioFile?.raw).toBe('blip.wav');
    // A primitive with no color -> color absent (not defaulted).
    const c = parse(`<veml-world><veml-cubemesh tag="c"></veml-cubemesh></veml-world>`).environment.entities[0]!;
    expect((c as { color?: string }).color).toBeUndefined();
  });

  it('reads the VEML 3.1 link (link/href + link-label), resolved at parse time', () => {
    const d = parse(`
      <veml-world>
        <veml-cubemesh tag="p1" link="../b/world.veml" link-label="Go"></veml-cubemesh>
        <veml-cubemesh tag="p2" href="sibling.veml"></veml-cubemesh>
      </veml-world>`);
    const [p1, p2] = d.environment.entities;
    expect(p1!.link).toEqual({
      href: '../b/world.veml',
      resolvedHref: resolveWorldUri('../b/world.veml', BASE),
      label: 'Go',
    });
    // href alias works; missing label defaults to ''.
    expect(p2!.link).toEqual({
      href: 'sibling.veml',
      resolvedHref: resolveWorldUri('sibling.veml', BASE),
      label: '',
    });
  });
});

describe('the hard constraint — inert one-way parse (G.4, FR17)', () => {
  it('registers NO custom elements and never attaches to the live document', () => {
    parse(`<veml-world><veml-mesh tag="m" src="x.glb"></veml-mesh></veml-world>`);
    // No customElements.define was called for any veml-* name.
    expect(customElements.get('veml-world')).toBeUndefined();
    expect(customElements.get('veml-mesh')).toBeUndefined();
    expect(customElements.get('veml-cubemesh')).toBeUndefined();
    // Nothing was attached to the live page document.
    expect(document.querySelector('veml-mesh')).toBeNull();
    expect(document.querySelector('veml-world')).toBeNull();
  });

  it('is a pure function: parsing the same input twice yields deep-equal documents', () => {
    const html = `<veml-world title="Pure"><veml-spheremesh tag="s" color="red" position="1 1 1"></veml-spheremesh></veml-world>`;
    expect(parse(html)).toEqual(parse(html));
  });
});

describe('detection failure + guard', () => {
  it('an HTML page with no veml-* element is "not a world document" (not-veml)', () => {
    const result = parseVemlHtml('<html><body><h1>Hi</h1><p>no world here</p></body></html>', BASE);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('not-veml');
    expect(result.report.errors[0]?.message).toContain('not a world document');
  });

  it('own-property guard: a veml-constructor / veml-__proto__ element is an unknown entity, never a throw', () => {
    const result = parseVemlHtml(
      `<veml-world><veml-constructor tag="x"></veml-constructor><veml-__proto__ tag="y"></veml-__proto__></veml-world>`,
      BASE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b] = result.document.environment.entities;
    expect(a).toMatchObject({ type: 'constructor', tag: 'x', known: false });
    expect(b).toMatchObject({ type: '__proto__', tag: 'y', known: false });
    expect(result.report.warnings.map((w) => w.kind)).toContain('unknown-entity-type');
  });

  it('a veml-* document without a <veml-world> root falls back to body-level entities', () => {
    const d = parse(`<body><veml-cubemesh tag="loose" color="blue"></veml-cubemesh></body>`);
    expect(d.metadata.title).toBeUndefined();
    expect(d.environment.entities).toHaveLength(1);
    expect(d.environment.entities[0]).toMatchObject({ type: 'cubemesh', tag: 'loose' });
  });
});

describe('friendly element aliases (G.10, Story 7.3 fold #1)', () => {
  it('each friendly alias resolves to its canonical xsi:type', () => {
    const d = parse(`
      <veml-world>
        <veml-cube tag="a"></veml-cube>
        <veml-sphere tag="b"></veml-sphere>
        <veml-cylinder tag="c"></veml-cylinder>
        <veml-capsule tag="d"></veml-capsule>
        <veml-plane tag="e"></veml-plane>
        <veml-cone tag="f"></veml-cone>
        <veml-torus tag="g"></veml-torus>
        <veml-pyramid tag="h"></veml-pyramid>
        <veml-prism tag="i"></veml-prism>
        <veml-tetrahedron tag="j"></veml-tetrahedron>
        <veml-arch tag="k"></veml-arch>
        <veml-model tag="l" src="m.glb"></veml-model>
      </veml-world>`);
    expect(d.environment.entities.map((e) => e.type)).toEqual([
      'cubemesh', 'spheremesh', 'cylindermesh', 'capsulemesh', 'planemesh',
      'conemesh', 'torusmesh', 'rectangularpyramidmesh', 'prismmesh',
      'tetrahedronmesh', 'archmesh', 'mesh',
    ]);
  });

  it('an aliased element deep-equals its canonical veml-*mesh twin (same attrs)', () => {
    const alias = parse(`<veml-world><veml-cube tag="x" position="1 2 3" color="red"></veml-cube></veml-world>`);
    const canonical = parse(`<veml-world><veml-cubemesh tag="x" position="1 2 3" color="red"></veml-cubemesh></veml-world>`);
    expect(alias).toEqual(canonical);
  });

  it('veml-model deep-equals veml-mesh (src -> mesh-resource)', () => {
    const alias = parse(`<veml-world><veml-model tag="m" src="a.glb"></veml-model></veml-world>`);
    const canonical = parse(`<veml-world><veml-mesh tag="m" src="a.glb"></veml-mesh></veml-world>`);
    expect(alias).toEqual(canonical);
  });

  it('own-property guard: veml-constructor is NOT resolved through the alias map', () => {
    // 'constructor' is not an own key of ELEMENT_ALIASES → stays 'constructor'
    // → unknown entity (known:false), never a prototype member / a throw.
    const result = parseVemlHtml(`<veml-world><veml-constructor tag="x"></veml-constructor></veml-world>`, BASE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.environment.entities[0]).toMatchObject({ type: 'constructor', known: false });
  });
});

describe('veml-sky lite-procedural-sky background (G.11, Story 7.3 fold #2)', () => {
  it('a bare <veml-sky> yields the all-defaults lite-procedural-sky background', () => {
    const d = parse(`<veml-world><veml-sky></veml-sky></veml-world>`);
    const bg = d.environment.background;
    expect(bg?.kind).toBe('lite-procedural-sky');
    if (bg?.kind !== 'lite-procedural-sky') return;
    // A defaulted attribute is present with its XSD default (not omitted).
    expect(bg.sky.sunDiameter).toBe(2);
    expect(bg.sky.cloudsEnabled).toBe(true);
    expect(bg.sky.daySkyColor).toBe('#08124100');
    // An optional no-default string stays absent.
    expect(bg.sky.sunEntityTag).toBeUndefined();
  });

  it('set attributes override the defaults (kebab -> camel, default-typed)', () => {
    const d = parse(`<veml-world><veml-sky day-sky-color="#112233ff" sun-diameter="3" clouds-enabled="false"></veml-sky></veml-world>`);
    const bg = d.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('expected sky');
    expect(bg.sky.daySkyColor).toBe('#112233ff');
    expect(bg.sky.sunDiameter).toBe(3);
    expect(bg.sky.cloudsEnabled).toBe(false);
  });

  it('background precedence: an explicit veml-background color wins over veml-sky', () => {
    const d = parse(`<veml-world><veml-background color="green"></veml-background><veml-sky></veml-sky></veml-world>`);
    expect(d.environment.background).toEqual({ kind: 'color', color: 'green' });
  });
});
