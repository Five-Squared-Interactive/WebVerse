// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Bundle guard: `@fivesqd/veml-parse` imports
 * `@xmldom/xmldom` — correct in Node (conformance), but in the BROWSER
 * build it would ship a whole XML parser the platform already provides,
 * blowing the 350 KB main-bundle budget. The shell
 * aliases the package to a native-DOMParser shim in both Vite builds, and
 * the bundle budget gate runs INSIDE the build so this class of regression
 * cannot land silently.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOMImplementation, DOMParser, onErrorStopParsing } from '../../src/veml/xmldomShim';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('xmldom shim (NFR2 bundle fix)', () => {
  it('parses well-formed XML via the platform DOMParser', () => {
    const doc = new DOMParser({ onError: onErrorStopParsing }).parseFromString(
      '<veml version="4.0"><metadata><title>t</title></metadata><environment/></veml>',
      'text/xml',
    );
    expect(doc.documentElement?.localName).toBe('veml');
    expect(doc.documentElement?.getAttribute('version')).toBe('4.0');
  });

  it('THROWS on malformed XML — xmldom onErrorStopParsing semantics, which veml-parse catches', () => {
    const parse = () =>
      new DOMParser({ onError: onErrorStopParsing }).parseFromString('<veml><unclosed', 'text/xml');
    expect(parse).toThrow();
  });

  it('builds an element tree through the platform implementation — what prototype expansion needs (§6.4)', () => {
    const ns = 'http://www.fivesqd.com/schemas/veml/4.0';
    const doc = new DOMImplementation().createDocument(ns, 'template', null);
    const entity = doc.createElementNS(ns, 'entity');
    const bulb = doc.createElementNS(ns, 'primitive');
    bulb.setAttribute('color', '"/><primitive tag="injected"/><x a="');
    entity.appendChild(bulb);
    // The same reads veml-parse's entity parser makes: localName, namespace,
    // the attribute map, and element children — one child, one attribute, the
    // hostile value intact as a value.
    expect(entity.localName).toBe('entity');
    expect(bulb.namespaceURI).toBe(ns);
    expect(Array.from(entity.childNodes).filter((n) => n.nodeType === 1)).toHaveLength(1);
    expect(Array.from(bulb.attributes).map((a) => [a.name, a.value])).toEqual([
      ['color', '"/><primitive tag="injected"/><x a="'],
    ]);
  });

  it('both Vite builds alias @xmldom/xmldom to the shim', () => {
    for (const config of ['vite.config.ts', 'vite.boot.config.ts']) {
      const source = readFileSync(join(appRoot, config), 'utf8');
      expect(source, config).toMatch(/@xmldom\/xmldom/);
      expect(source, config).toMatch(/xmldomShim/);
    }
  });

  it('the bundle budget gate runs inside the build script (never silently skippable)', () => {
    const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['build']).toMatch(/check-bundle-budget/);
  });
});
