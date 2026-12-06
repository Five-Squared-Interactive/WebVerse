// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

// A world link that does not resolve to http(s) is not a portal. The shell
// follows portals through more than one path (desktop activation and the VR
// pointer), so the rule is applied once, where links are read, and every path
// inherits it. Each of the three link readers is checked: VEML 4.0, VEML 3.1
// and the HTML dialect.
import { describe, expect, it } from 'vitest';
import { parseWorldText } from '../../src/veml/parse40';
import { parseVemlHtml } from '../../src/veml/htmlDialect';
import { resolveWorldUri } from '../../src/veml/uriResolve';
import type { VemlDocument } from '../../src/veml/documentModel';

const URL_BASE = 'https://example.test/worlds/here/world.veml';
// A tab inside a URL is removed by the browser's URL parser, so
// java&#9;script: becomes javascript: once resolved. It is written as a
// character reference because a raw tab in an attribute is normalised to a
// space by the XML parser.
const UNSAFE = ['javascript:alert(1)', 'java&#9;script:alert(1)', 'data:text/html,x', 'file:///C:/secret'];
const SAFE = '../other/index.veml';

function doc40(href: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Links</title></metadata>
  <environment>
    <primitive tag="portal" shape="cube" color="#8a2be2ff">
      <transform><position x="0" y="1" z="4"/></transform>
      <link href="${href}" label="Go"/>
    </primitive>
  </environment>
</veml>`;
}

function doc31(href: string): string {
  return `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Links</title></metadata>
  <environment>
    <entity xsi:type="cubemesh" tag="portal">
      <transform xsi:type="scaletransform">
        <position x="0" y="1" z="4"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/>
      </transform>
      <link href="${href}">Go</link>
      <color>#8a2be2ff</color>
    </entity>
  </environment>
</veml>`;
}

function docHtml(href: string): string {
  return `<veml-world><veml-cubemesh tag="portal" link="${href}" link-label="Go"></veml-cubemesh></veml-world>`;
}

function portalOf(parsed: { ok: boolean; document?: VemlDocument }): VemlDocument['environment']['entities'][number] {
  if (!parsed.ok || !parsed.document) throw new Error('expected an ok parse');
  const entity = parsed.document.environment.entities.find((e) => e.tag === 'portal');
  if (!entity) throw new Error('portal entity missing');
  return entity;
}

type Parsed = { ok: boolean; document?: VemlDocument };
const READERS: Array<[string, (href: string) => Parsed | Promise<Parsed>]> = [
  ['VEML 4.0', (href) => parseWorldText(doc40(href), URL_BASE)],
  ['VEML 3.1', (href) => parseWorldText(doc31(href), URL_BASE)],
  ['the HTML dialect', (href) => parseVemlHtml(docHtml(href), URL_BASE)],
];

describe.each(READERS)('portal links read from %s', (_name, read) => {
  it.each(UNSAFE)('%s is not a portal', async (href) => {
    expect(portalOf(await read(href)).link).toBeUndefined();
  });

  it('a relative link still resolves against the world document, as before', async () => {
    expect(portalOf(await read(SAFE)).link?.resolvedHref).toBe(resolveWorldUri(SAFE, URL_BASE));
  });
});
