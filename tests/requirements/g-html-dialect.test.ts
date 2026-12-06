// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — keyed to conformance clauses G.1-G.6, the veml-* HTML
// authoring dialect. v4-NATIVE: a SECOND input syntax over the SAME document
// model whose XML/model conformance (A.*, C.*, E.*) already exists. There is
// no earlier HTML dialect to compare against.
//
// FR1 (document detection — the .html/text-html gap this closes), FR17 (HTML
// authoring dialect + no DOM-coupled scene graph).
//
// (Header uses // comments: Vite 8/rolldown terminates block comments on
// clause-id patterns. The environment pragma above contains no clause pattern.)
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import { containsVemlElement, isHtmlWorldUrl, mimeIsHtml, parseVemlHtml } from '../../src/veml/htmlDialect';
import { loadWorld, parseInlineWorldDocument } from '../../src/veml/loadWorld';
import { resolveWorldSource, serializeDocument } from '../../src/boot/selfBootCore';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

const BASE = 'https://worlds.example.com/demo/index.html';

function fetchHtml(body: string, url: string, contentType = 'text/html; charset=utf-8'): typeof fetch {
  return () =>
    Promise.resolve(
      Object.defineProperty(new Response(body, { status: 200, headers: { 'content-type': contentType } }), 'url', {
        value: url,
      }),
    );
}

// G.1 — detection: .html/.htm/text-html + >=1 veml-* element is a world; none is
// a clear "not a world document" error (the FR1 detection gap).
describe('G.1 document detection for the HTML dialect', () => {
  it('routes .html and text/html to the dialect and requires a veml-* element', async () => {
    expect(isHtmlWorldUrl('https://x/world.html')).toBe(true);
    expect(mimeIsHtml('text/html; charset=utf-8')).toBe(true);
    const world = '<veml-world><veml-cubemesh tag="c"></veml-cubemesh></veml-world>';
    const okDoc = new DOMParser().parseFromString(world, 'text/html');
    expect(containsVemlElement(okDoc)).toBe(true);

    const url = 'https://worlds.example.com/demo/world.html';
    const ok = await loadWorld(url, fetchHtml(world, url));
    expect(ok.ok).toBe(true);
  });

  it('an HTML page with no veml-* element is not a world document', async () => {
    const url = 'https://worlds.example.com/demo/page.html';
    const res = await loadWorld(url, fetchHtml('<html><body><p>no</p></body></html>', url));
    expect(res.ok).toBe(false);
    expect(res.report.errors[0]?.kind).toBe('not-veml');
    expect(res.report.errors[0]?.message).toContain('not a world document');
  });
});

// G.2 — element vocabulary: veml-<xsi-type-local-name> maps to the entity
// subtypes; veml-world root; veml-background/veml-spawn structure; own-property
// guarded dispatch (the prototype-pollution guard, shared table).
describe('G.2 element vocabulary', () => {
  it('maps veml-<type> to the model type and guards unknown/pollution names', () => {
    const res = parseVemlHtml(
      `<veml-world title="V">
         <veml-mesh tag="m" src="a.glb"></veml-mesh>
         <veml-spheremesh tag="s"></veml-spheremesh>
         <veml-constructor tag="bad"></veml-constructor>
       </veml-world>`,
      BASE,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const types = res.document.environment.entities.map((e) => e.type);
    expect(types).toEqual(['mesh', 'spheremesh', 'constructor']);
    expect(res.document.metadata.title).toBe('V');
    // The pollution name is an unknown entity, not a resolved prototype member.
    expect(res.report.warnings.map((w) => w.kind)).toContain('unknown-entity-type');
  });
});

// G.3 — shorthand attributes populate the SAME model fields with the SAME XSD
// defaults as the XML parser (proven at the field level by the equivalence
// deep-equal; here a spot check of a defaulted field + a resolved ref).
describe('G.3 shorthand attributes -> identical model fields + XSD defaults', () => {
  it('applies XSD defaults and parse-time resolution', () => {
    const res = parseVemlHtml(
      `<veml-world><veml-audio tag="a" src="x.wav"></veml-audio></veml-world>`,
      BASE,
    );
    if (!res.ok) throw new Error('parse failed');
    const audio = res.document.environment.entities[0]!;
    // auto-play/loop default true, volume 1 (XSD) — identical to the XML parser.
    expect(audio).toMatchObject({ type: 'audio', autoPlay: true, loop: true, volume: 1 });
    expect((audio as { audioFile?: { resolved: string } }).audioFile?.resolved).toBe(
      new URL('x.wav', BASE).href,
    );
  });
});

// G.4 — the hard constraint (FR17): inert one-way parse; no custom elements, no
// DOM-coupled scene graph; the parsed DOM is read once and discarded.
describe('G.4 inert one-way parse', () => {
  it('registers no custom elements and never attaches to the live document', () => {
    parseVemlHtml(`<veml-world><veml-cubemesh tag="c"></veml-cubemesh></veml-world>`, BASE);
    expect(customElements.get('veml-world')).toBeUndefined();
    expect(customElements.get('veml-cubemesh')).toBeUndefined();
    expect(document.querySelector('veml-world')).toBeNull();
  });
});

// G.5 — equivalence: the same world in XML and in the dialect parses to
// deep-equal VemlDocuments (the shared fixture pair).
describe('G.5 XML/HTML equivalence', () => {
  it('the equivalence fixtures parse to deep-equal documents', () => {
    const xml = parseVeml(readFixture('equivalence.veml'), FIXTURE_BASE_URL);
    const html = parseVemlHtml(readFixture('equivalence.html'), FIXTURE_BASE_URL);
    if (!xml.ok || !html.ok) throw new Error('both must parse');
    expect(html.document).toEqual(xml.document);
  });
});

// G.6 — portal-to-HTML-world reconciliation: a veml-* HTML world is a loadable
// world document (loads in-place like a .veml through the existing pipeline);
// only NON-world HTML pages remain unsupported as portal targets, and they
// surface as the not-a-world error.
describe('G.6 portal-to-HTML-world reconciliation', () => {
  it('a veml-* HTML world loads as a world; a non-world HTML page does not', async () => {
    const worldUrl = 'https://worlds.example.com/b/world.html';
    const worldRes = await loadWorld(
      worldUrl,
      fetchHtml('<veml-world><veml-cubemesh tag="c"></veml-cubemesh></veml-world>', worldUrl),
    );
    expect(worldRes.ok).toBe(true);

    const pageUrl = 'https://worlds.example.com/b/page.html';
    const pageRes = await loadWorld(pageUrl, fetchHtml('<html><body><h1>page</h1></body></html>', pageUrl));
    expect(pageRes.ok).toBe(false);
    expect(pageRes.report.errors[0]?.kind).toBe('not-veml');
  });
});

// ---------------------------------------------------------------------------
// The self-booting HTML bootstrap (G.7-G.9). v4-NATIVE: the self-boot HTML
// entry is the PRIMARY web path, with no earlier reference behavior. The
// runtime wiring
// (createEngine/session/render loop) is exercised by the e2e against dist; here
// we assert the FORMAT-level guarantees on the pure helpers.
// ---------------------------------------------------------------------------

function htmlDoc(body: string): Document {
  return new DOMParser().parseFromString(body, 'text/html');
}

// G.7 — self-boot inline self-parse honors the hard constraint (FR17): the
// running document is serialized to a STRING and inert-parsed (G.1-G.6) into
// the SAME VemlDocument as parsing the original source; no custom elements are
// registered; the parse is pure/inert; the page's own scripts are not executed
// a second time by the serialize+reparse.
describe('G.7 self-boot inline self-parse honors the hard constraint', () => {
  const INLINE = `<!doctype html><html><head><title>Inline</title></head><body>
    <veml-world title="Inline">
      <veml-background color="#20242eff"></veml-background>
      <veml-spawn position="0 0 0" rotation="0 0 0 1"></veml-spawn>
      <veml-cubemesh tag="floor" position="0 -0.5 0" size="40 1 40" color="#333a44ff"></veml-cubemesh>
    </veml-world></body></html>`;

  it('serialize -> inert parse yields the same VemlDocument as parsing the source', () => {
    const doc = htmlDoc(INLINE);
    const fromSerialized = parseVemlHtml(serializeDocument(doc), BASE);
    const fromSource = parseVemlHtml(INLINE, BASE);
    if (!fromSerialized.ok || !fromSource.ok) throw new Error('both must parse');
    expect(fromSerialized.document).toEqual(fromSource.document);
  });

  it('registers no custom elements and is a pure/inert one-way parse', () => {
    const html = serializeDocument(htmlDoc(INLINE));
    parseVemlHtml(html, BASE);
    expect(customElements.get('veml-world')).toBeUndefined();
    expect(customElements.get('veml-mesh')).toBeUndefined();
    expect(customElements.get('veml-cubemesh')).toBeUndefined();
    expect(parseVemlHtml(html, BASE)).toEqual(parseVemlHtml(html, BASE));
  });

  it('the inline load path records the parse result (observability parity)', async () => {
    const result = await parseInlineWorldDocument(serializeDocument(htmlDoc(INLINE)), BASE);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.document.metadata.title).toBe('Inline');
  });
});

// G.8 — the referenced form: a <veml-world src="…"> or [data-world] on the page
// routes to the existing fetch pipeline (a thin HTML page points at a heavier
// world); src/data-world wins over inline markup.
describe('G.8 the referenced form', () => {
  it('a veml-world src / data-world resolves to a referenced URL', () => {
    expect(resolveWorldSource(htmlDoc('<body><veml-world src="/w/index.veml"></veml-world></body>'))).toEqual({
      kind: 'referenced',
      url: '/w/index.veml',
    });
    expect(resolveWorldSource(htmlDoc('<body><div data-world="b.veml"></div></body>'))).toEqual({
      kind: 'referenced',
      url: 'b.veml',
    });
  });

  it('an explicit src pointer wins over inline veml-* markup', () => {
    const src = resolveWorldSource(
      htmlDoc('<body><veml-world src="heavy.veml"><veml-cubemesh tag="c"></veml-cubemesh></veml-world></body>'),
    );
    expect(src).toEqual({ kind: 'referenced', url: 'heavy.veml' });
  });
});

// G.9 — the bootstrap contract (format level): a self-boot page = a veml-* body
// (inline) OR a src/data-world pointer (referenced), plus one boot <script src>.
// A world-less page (boot script but no world) is neither an inline nor a
// referenced world.
describe('G.9 the bootstrap contract', () => {
  it('an inline veml-* body is a self-boot inline world', () => {
    const src = resolveWorldSource(htmlDoc('<body><veml-world><veml-cubemesh tag="c"></veml-cubemesh></veml-world></body>'));
    expect(src.kind).toBe('inline');
  });

  it('a page with the boot script but no world is neither inline nor referenced', () => {
    const src = resolveWorldSource(htmlDoc('<body><h1>hi</h1><script type="module" src="/webverse-boot.js"></script></body>'));
    expect(src).toEqual({ kind: 'none' });
  });
});

// G.10 — friendly element aliases: a friendly
// localName resolves to its canonical xsi:type BEFORE dispatch, so an aliased
// element deep-equals its canonical veml-*mesh twin AND the XML twin. The alias
// map is own-property-guarded (a veml-constructor is NOT resolved).
describe('G.10 friendly element aliases', () => {
  it('veml-cube deep-equals veml-cubemesh and the XML xsi:type twin', () => {
    const xml = parseVeml(readFixture('alias-equivalence.veml'), FIXTURE_BASE_URL);
    const html = parseVemlHtml(readFixture('alias-equivalence.html'), FIXTURE_BASE_URL);
    expect(xml.ok && html.ok).toBe(true);
    if (!xml.ok || !html.ok) return;
    expect(html.document).toEqual(xml.document);
  });

  it('the alias map is own-property-guarded: veml-constructor is an unknown entity', () => {
    const r = parseVemlHtml('<veml-world><veml-constructor tag="x"></veml-constructor></veml-world>', BASE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.document.environment.entities[0]).toMatchObject({ type: 'constructor', known: false });
  });
});

// G.11 — the veml-sky lite-procedural-sky
// background: reads the SAME exported SKY_ATTRS catalog as attributes, so a
// veml-sky deep-equals the XML background/lite-procedural-sky. This clause
// covers the parse only; the sky's visual render is asserted under E.4/E.5.
describe('G.11 veml-sky lite-procedural-sky background', () => {
  it('veml-sky deep-equals the XML lite-procedural-sky twin', () => {
    const xml = parseVeml(readFixture('sky-equivalence.veml'), FIXTURE_BASE_URL);
    const html = parseVemlHtml(readFixture('sky-equivalence.html'), FIXTURE_BASE_URL);
    expect(xml.ok && html.ok).toBe(true);
    if (!xml.ok || !html.ok) return;
    expect(html.document).toEqual(xml.document);
    const bg = html.ok && html.document.environment.background;
    expect(bg && bg.kind).toBe('lite-procedural-sky');
  });

  it('a bare veml-sky yields the all-defaults sky (an absent attr takes its default)', () => {
    const r = parseVemlHtml('<veml-world><veml-sky></veml-sky></veml-world>', BASE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const bg = r.document.environment.background;
    expect(bg?.kind).toBe('lite-procedural-sky');
    if (bg?.kind !== 'lite-procedural-sky') return;
    expect(bg.sky.sunDiameter).toBe(2);
  });
});

// G.12 — the FREEZE + ergonomics validation. The vocabulary is
// declared STABLE (the reference doc is the frozen spec surface). The frozen
// set is proven complete enough to author three real self-boot worlds (the
// render/walk proof is the e2e); what is frozen vs experimental/deferred is
// recorded. Here: the frozen surface parses (aliases + canonical + veml-sky +
// structure + base slots), and the deferred nested-collection stays [].
describe('G.12 the frozen vocabulary + ergonomics', () => {
  it('the frozen surface parses to a single world model (aliases + canonical + sky)', () => {
    const r = parseVemlHtml(
      `<veml-world title="Frozen">
         <veml-sky></veml-sky>
         <veml-spawn position="0 0 0" rotation="0 0 0 1"></veml-spawn>
         <veml-cube tag="floor" position="0 -0.5 0" size="40 1 40" color="#333a44ff"></veml-cube>
         <veml-cubemesh tag="canon" color="red"></veml-cubemesh>
         <veml-text tag="sign" text="hi"></veml-text>
         <veml-cube tag="door" link="b.html" link-label="B"></veml-cube>
       </veml-world>`,
      BASE,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byTag = Object.fromEntries(r.document.environment.entities.map((e) => [e.tag, e.type]));
    expect(byTag['floor']).toBe('cubemesh'); // alias resolved to canonical
    expect(byTag['canon']).toBe('cubemesh'); // canonical still valid
    expect(byTag['sign']).toBe('text');
    expect(r.document.environment.background?.kind).toBe('lite-procedural-sky');
    const door = r.document.environment.entities.find((e) => e.tag === 'door');
    expect(door?.link?.href).toBe('b.html');
  });

  it('a deferred nested-collection type still parses (base + tag; layers stay [])', () => {
    // terrain is degrade-tier; the L-kind nested collection remains [] (frozen
    // decision — deep-equal to an XML twin with no layers).
    const r = parseVemlHtml('<veml-world><veml-terrain tag="t"></veml-terrain></veml-world>', BASE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const terrain = r.document.environment.entities[0] as { type: string; layers?: unknown };
    expect(terrain.type).toBe('terrain');
    expect(terrain.layers).toEqual([]);
  });
});
