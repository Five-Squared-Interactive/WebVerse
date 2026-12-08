// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The version-less HTML dialect carries its metadata into the document, as
 * the XML dialects do.
 *
 *  1  A `veml-synchronizationservice` reaches `metadata.synchronizationServices`
 *     and the §7 selection sees exactly what it sees from the XML forms.
 *  2  A `veml-capability` reaches `metadata.capabilities`.
 *  3  A `veml-script` carries `src` (resolved) and `integrity`.
 *  4  A metadata surface this path does not carry is named in a diagnostic,
 *     never dropped in silence.
 *  5  Parity: the children this dialect handles are the children the 3.x
 *     XML parser handles, by one shared list, and the same metadata authored
 *     both ways parses deep-equal.
 *  6  The sugar expander carries the metadata it can express onto the
 *     primary form, and declines (returns the text unchanged) what it cannot.
 */
import { describe, expect, it } from 'vitest';
import { parseVeml, LEGACY_METADATA_CHILDREN } from '../../src/veml/parser';
import { parseVemlHtml, expandSugarToPrimary, HTML_METADATA_CHILDREN } from '../../src/veml/htmlDialect';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { IMPLEMENTED_SYNC_TYPES, selectSynchronization } from '../../src/veml/syncSelection';
import { resolveWorldUri } from '../../src/veml/uriResolve';

const BASE = 'https://worlds.example/hall/index.html';
const NS40 = 'http://www.fivesqd.com/schemas/veml/4.0';

const SYNC_HTML = `
    <veml-synchronizationservice type="unknown-proto" address="wss://a.example/" id="main" session="lobby"></veml-synchronizationservice>
    <veml-synchronizationservice type="worldsync" address="wss://b.example/" id="main" session="lobby"></veml-synchronizationservice>`;
const SYNC_XML3 = `
    <synchronizationservice type="unknown-proto" address="wss://a.example/" id="main" session="lobby"/>
    <synchronizationservice type="worldsync" address="wss://b.example/" id="main" session="lobby"/>`;
const SYNC_XML40 = `
    <synchronization-service type="unknown-proto" address="wss://a.example/" id="main" session="lobby"/>
    <synchronization-service type="worldsync" address="wss://b.example/" id="main" session="lobby"/>`;

const html = (metadata: string, body = '<veml-cubemesh tag="floor"></veml-cubemesh>'): string => `<!doctype html><html><body>
<veml-world title="Metadata World">
  <veml-metadata>${metadata}</veml-metadata>
  ${body}
</veml-world></body></html>`;

const xml3 = (metadata: string): string => `<?xml version="1.0"?><veml>
  <metadata><title>Metadata World</title>${metadata}</metadata>
  <environment>
    <entity xsi:type="cubemesh" tag="floor">
      <transform xsi:type="scaletransform"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
    </entity>
  </environment>
</veml>`;

const xml40 = (metadata: string): string => `<veml xmlns="${NS40}" version="4.0">
  <metadata><title>Metadata World</title>${metadata}</metadata>
  <environment><entry-point id="default"><position x="0" y="0" z="0"/></entry-point></environment>
</veml>`;

function parsedHtml(text: string) {
  const r = parseVemlHtml(text, BASE);
  if (!r.ok) throw new Error(`html parse failed: ${JSON.stringify(r.report.errors)}`);
  return r;
}
function parsedXml3(text: string) {
  const r = parseVeml(text, BASE);
  if (!r.ok) throw new Error('xml parse failed');
  return r;
}

describe('synchronization declarations (test 1)', () => {
  it('reach the document and the §7 selection sees what it sees from the XML forms', () => {
    const fromHtml = parsedHtml(html(SYNC_HTML));
    const fromXml3 = parsedXml3(xml3(SYNC_XML3));
    const fromXml40 = parseWorld40Xml(xml40(SYNC_XML40), 'https://worlds.example/hall/index.veml');
    if (!fromXml40.ok) throw new Error('4.0 parse failed');

    expect(fromHtml.document.metadata.synchronizationServices).toEqual(fromXml3.document.metadata.synchronizationServices);
    const select = (services: typeof fromHtml.document.metadata.synchronizationServices) =>
      selectSynchronization(services, IMPLEMENTED_SYNC_TYPES);
    // As plain data: the same groups, the same choice, the same warnings.
    const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
    expect(plain(select(fromHtml.document.metadata.synchronizationServices))).toEqual(
      plain(select(fromXml40.document.metadata.synchronizationServices)),
    );
    // The chosen declaration is the implemented one, through the HTML path as through the others.
    expect(select(fromHtml.document.metadata.synchronizationServices).groups[0]?.chosen?.address).toBe('wss://b.example/');
  });
});

describe('capabilities and scripts (tests 2 and 3)', () => {
  it('a veml-capability reaches metadata.capabilities', () => {
    const doc = parsedHtml(html('<veml-capability>microphone</veml-capability><veml-capability>persistent-storage</veml-capability>')).document;
    expect(doc.metadata.capabilities).toEqual(['microphone', 'persistent-storage']);
  });

  it('a veml-script carries src, resolved against the page, and integrity', () => {
    const doc = parsedHtml(
      html('<veml-script src="scripts/game.js" integrity="sha256-abc"></veml-script><veml-script src="https://cdn.example/lib.js"></veml-script>'),
    ).document;
    expect(doc.metadata.scripts).toEqual([
      { raw: 'scripts/game.js', resolved: resolveWorldUri('scripts/game.js', BASE), integrity: 'sha256-abc' },
      { raw: 'https://cdn.example/lib.js', resolved: 'https://cdn.example/lib.js' },
    ]);
  });
});

describe('a surface this path does not carry (test 4)', () => {
  it('is named in a diagnostic, not dropped in silence', () => {
    const r = parsedHtml(html('<veml-profile>lighting</veml-profile><veml-manifest href="manifest.json"></veml-manifest>'));
    expect(r.report.warnings).toContainEqual({
      kind: 'diagnostic',
      name: 'veml:3.3:metadata-unsupported',
      path: 'veml-metadata > veml-profile',
    });
    expect(r.report.warnings).toContainEqual({
      kind: 'diagnostic',
      name: 'veml:3.3:metadata-unsupported',
      path: 'veml-metadata > veml-manifest',
    });
    expect(r.document.metadata.profiles).toBeUndefined();
  });
});

describe('parity with the 3.x XML parser (test 5)', () => {
  it('the dialect handles exactly the children the XML parser handles, from one list', () => {
    expect([...HTML_METADATA_CHILDREN].sort()).toEqual([...LEGACY_METADATA_CHILDREN].sort());
    expect(LEGACY_METADATA_CHILDREN).toEqual(
      expect.arrayContaining(['title', 'capability', 'script', 'inputevent', 'controlflags', 'synchronizationservice']),
    );
  });

  it('the same metadata authored both ways parses deep-equal, controlflags and input events included', () => {
    const fromHtml = parsedHtml(
      html(
        `<veml-capability>microphone</veml-capability>
         <veml-script src="scripts/game.js"></veml-script>
         <veml-inputevent input="Interact" event="OnInteract"></veml-inputevent>
         <veml-controlflags turn-locomotion="snap" joystick-motion="true"></veml-controlflags>${SYNC_HTML}`,
      ),
    );
    const fromXml3 = parsedXml3(
      xml3(
        `<capability>microphone</capability>
         <script>scripts/game.js</script>
         <inputevent input="Interact" event="OnInteract"/>
         <controlflags><turn-locomotion>snap</turn-locomotion><joystick-motion>true</joystick-motion></controlflags>${SYNC_XML3}`,
      ),
    );
    expect(fromHtml.document.metadata).toEqual(fromXml3.document.metadata);
    // What the document leaves unsaid is 3.0's default, written in by both readers: no ray on the left hand.
    expect(fromHtml.document.metadata.controlFlags).toEqual({ turnLocomotion: 'snap', joystickMotion: true, leftVrPointer: 'none' });
  });

  it('the world title may come from the veml-title child when the root has no title attribute', () => {
    const doc = parsedHtml(
      `<!doctype html><html><body><veml-world><veml-metadata><veml-title>From Child</veml-title></veml-metadata><veml-cubemesh tag="a"></veml-cubemesh></veml-world></body></html>`,
    ).document;
    expect(doc.metadata.title).toBe('From Child');
  });
});

describe('the sugar expander and metadata (test 6)', () => {
  it('carries capability, script, synchronization and profile onto the primary form, under the 4.0 names', () => {
    const sugar = `<!doctype html><html><body>
<veml-world title="Sugar">
  <veml-metadata>
    <veml-capability>microphone</veml-capability>
    <veml-script src="scripts/game.js" integrity="sha256-abc"></veml-script>
    <veml-synchronizationservice type="worldsync" address="wss://b.example/" id="main" session="lobby"></veml-synchronizationservice>
    <veml-profile>lighting</veml-profile>
  </veml-metadata>
  <veml-cube tag="box" position="1 2 3"></veml-cube>
</veml-world></body></html>`;
    const expanded = expandSugarToPrimary(sugar);
    expect(expanded).toContain('<veml-world version="4.0"');
    expect(expanded).toContain('<veml-capability>microphone</veml-capability>');
    expect(expanded).toContain('<veml-script src="scripts/game.js" integrity="sha256-abc"');
    expect(expanded).toContain('<veml-synchronization-service type="worldsync" address="wss://b.example/" id="main" session="lobby"');
    expect(expanded).toContain('<veml-profile>lighting</veml-profile>');
    expect(expanded).not.toContain('veml-synchronizationservice');

    const viaPrimary = parseVemlHtml(expanded, BASE);
    if (!viaPrimary.ok) throw new Error('primary parse failed');
    expect(viaPrimary.document.metadata.capabilities).toEqual(['microphone']);
    expect(viaPrimary.document.metadata.synchronizationServices[0]?.address).toBe('wss://b.example/');
    expect(viaPrimary.document.metadata.profiles).toEqual(['lighting']);
  });

  it('declines a surface the primary form cannot express losslessly, leaving the text to the legacy parser', () => {
    const withFlags = `<!doctype html><html><body><veml-world><veml-metadata><veml-controlflags turn-locomotion="snap"></veml-controlflags></veml-metadata><veml-cube tag="a"></veml-cube></veml-world></body></html>`;
    expect(expandSugarToPrimary(withFlags)).toBe(withFlags);
    const withInput = `<!doctype html><html><body><veml-world><veml-metadata><veml-inputevent input="Interact" event="OnInteract"></veml-inputevent></veml-metadata><veml-cube tag="a"></veml-cube></veml-world></body></html>`;
    expect(expandSugarToPrimary(withInput)).toBe(withInput);
  });
});
