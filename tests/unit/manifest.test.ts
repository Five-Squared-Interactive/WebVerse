// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `manifest` (VEML 4.0 §6.3), as pure logic: a JSON object from logical
 * names to absolute http(s) URLs; `manifest:` names in `src`/`href`
 * resolve through it, single-step; an invalid entry or an absent name
 * leaves each use unresolved, with a warning per use.
 */
import { describe, expect, it } from 'vitest';
import {
  documentUsesManifest,
  manifestNameOf,
  parseManifest,
  rewriteManifestReferences,
} from '../../src/veml/manifest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world = (metadata: string, body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="${NS}" version="4.0"><metadata><title>t</title>${metadata}</metadata><environment>${body}</environment></veml>`;

function doc(metadata: string, body: string) {
  const r = parseWorld40Xml(world(metadata, body), URL40);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r.document;
}

describe('the name grammar', () => {
  it('a manifest: URI names a logical entry when the name is [a-z][a-z0-9-]*', () => {
    expect(manifestNameOf('manifest:hero-model')).toBe('hero-model');
    expect(manifestNameOf('manifest:a1')).toBe('a1');
    expect(manifestNameOf('manifest:Hero')).toBeUndefined();
    expect(manifestNameOf('manifest:')).toBeUndefined();
    expect(manifestNameOf('manifest:a/b')).toBeUndefined();
    expect(manifestNameOf('https://x.example/hero.glb')).toBeUndefined();
  });
});

describe('parsing the manifest', () => {
  it('keeps string values that are absolute http(s) URLs under valid names, and warns about the rest', () => {
    const warned: string[] = [];
    const map = parseManifest(
      {
        hero: 'https://cdn.example/hero-abc.glb',
        annex: 'http://cdn.example/annex.veml',
        chained: 'manifest:hero',
        number: 7,
        'Bad Name': 'https://cdn.example/x.glb',
        relative: 'parts/x.glb',
        js: 'javascript:alert(1)',
      },
      (m) => warned.push(m),
    );
    expect(map).toBeDefined();
    expect([...map!.entries()]).toEqual([
      ['hero', 'https://cdn.example/hero-abc.glb'],
      ['annex', 'http://cdn.example/annex.veml'],
    ]);
    expect(warned.filter((w) => /chained/.test(w) && /single-step/.test(w))).toHaveLength(1);
    expect(warned.filter((w) => /number/.test(w))).toHaveLength(1);
    expect(warned.filter((w) => /Bad Name/.test(w))).toHaveLength(1);
    expect(warned.filter((w) => /relative/.test(w))).toHaveLength(1);
    expect(warned.filter((w) => /js\b/.test(w))).toHaveLength(1);
  });

  it('a root that is not an object is no manifest at all', () => {
    const warned: string[] = [];
    expect(parseManifest(['a'], (m) => warned.push(m))).toBeUndefined();
    expect(parseManifest('x', (m) => warned.push(m))).toBeUndefined();
    expect(parseManifest(null, (m) => warned.push(m))).toBeUndefined();
    expect(warned).toHaveLength(3);
  });
});

describe('what a document uses', () => {
  it('sees manifest: names in asset src, include href, prototype href and script src', () => {
    expect(documentUsesManifest(doc('', `<asset tag="h" src="manifest:hero"/>`))).toBe(true);
    expect(documentUsesManifest(doc('', `<container tag="a"><include href="manifest:annex"/></container>`))).toBe(true);
    expect(documentUsesManifest(doc(`<prototype name="chair" href="manifest:chair"/>`, ''))).toBe(true);
    expect(documentUsesManifest(doc(`<script src="manifest:game"/>`, ''))).toBe(true);
    expect(documentUsesManifest(doc(`<script src="game.js"/>`, `<asset tag="h" src="hero.glb"/>`))).toBe(false);
  });
});

describe('rewriting the references', () => {
  const MAP = new Map([
    ['hero', 'https://cdn.example/hero-abc.glb'],
    ['annex', 'https://cdn.example/annex.veml'],
    ['chair', 'https://cdn.example/chair.vemlp'],
    ['game', 'https://cdn.example/game.js'],
  ]);

  it('replaces every resolvable use in place and reports the ones it could not', () => {
    const warned: string[] = [];
    const d = doc(
      `<script src="manifest:game"/><script src="manifest:missing"/><prototype name="chair" href="manifest:chair"/>`,
      `<asset tag="h" src="manifest:hero"/><asset tag="m" src="manifest:nope"/><container tag="a"><include href="manifest:annex"/></container><asset tag="plain" src="plain.glb"/>`,
    );
    const unresolved = rewriteManifestReferences(d, MAP, (m) => warned.push(m));
    expect(d.metadata.scripts.map((s) => s.resolved)).toEqual(['https://cdn.example/game.js', 'manifest:missing']);
    expect(d.metadata.prototypes?.[0]?.url).toBe('https://cdn.example/chair.vemlp');
    expect(d.metadata.subsidiaryRefs).toEqual(['https://cdn.example/chair.vemlp', 'https://cdn.example/annex.veml']);
    const [h, m, a, plain] = d.environment.entities;
    expect(h && 'meshResources' in h ? h.meshResources[0]?.resolved : undefined).toBe('https://cdn.example/hero-abc.glb');
    expect(m && 'meshResources' in m ? m.meshResources[0]?.resolved : undefined).toBe('manifest:nope');
    expect(a?.include?.resolved).toBe('https://cdn.example/annex.veml');
    expect(plain && 'meshResources' in plain ? plain.meshResources[0]?.resolved : undefined).toBe('https://worlds.example/site/hall/plain.glb');
    expect(unresolved).toEqual(['manifest:missing', 'manifest:nope']);
    expect(warned.filter((w) => /missing/.test(w))).toHaveLength(1);
    expect(warned.filter((w) => /nope/.test(w))).toHaveLength(1);
  });

  it('with no manifest at all, every use is unresolved and warned once', () => {
    const warned: string[] = [];
    const d = doc('', `<asset tag="h" src="manifest:hero"/>`);
    expect(rewriteManifestReferences(d, undefined, (m) => warned.push(m))).toEqual(['manifest:hero']);
    expect(warned).toHaveLength(1);
  });
});
