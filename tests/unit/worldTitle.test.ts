// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The name a visitor gives their world becomes the world's own title, in
 * its document, before the world is handed anywhere.
 */
import { describe, expect, it } from 'vitest';
import { named } from '../../src/outer/worldTitle';
import { parseVeml } from '../../src/veml/parser';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const xml = { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer };
const WORLD = {
  title: 'rock_large',
  files: [
    { path: 'index.veml', bytes: bytes('<?xml version="1.0" encoding="UTF-8"?>\n<veml><metadata><title>rock_large</title></metadata><environment><entity tag="a"/></environment></veml>') },
    { path: 'assets/model.glb', bytes: bytes('glTF') },
  ],
};
const titleOf = (b: Uint8Array): string | undefined => {
  const parsed = parseVeml(text(b), 'https://x.example/index.veml');
  if (!parsed.ok) throw new Error('does not parse');
  return parsed.document.metadata.title;
};

describe('a world named by its visitor', () => {
  it('carries that name as its own title, in its document and beside it', () => {
    const out = named(WORLD, 'Grey rock', xml);
    expect(out.title).toBe('Grey rock');
    expect(titleOf(out.files[0]!.bytes)).toBe('Grey rock');
    // The rest of the document, and every other file, is as it was.
    expect(text(out.files[0]!.bytes)).toContain('<entity tag="a"/>');
    expect(text(out.files[0]!.bytes).startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(out.files[1]).toBe(WORLD.files[1]);
    expect(out.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    // What it was given is not changed under whoever still holds it.
    expect(titleOf(WORLD.files[0]!.bytes)).toBe('rock_large');
  });

  it('a name with characters a document has to escape is written so it reads back as typed', () => {
    for (const name of ['Tom & Jerry <3 "the" loft', "l'atelier > 2", 'Zoë 北京 🙂', ']]> </title><script>x</script>']) {
      const out = named(WORLD, name, xml);
      expect(titleOf(out.files[0]!.bytes), name).toBe(name);
      expect(text(out.files[0]!.bytes), name).not.toContain('<script>');
    }
  });

  it('a document with no title, or no metadata at all, is given one', () => {
    for (const doc of ['<veml><metadata/><environment/></veml>', '<veml><environment/></veml>', '<veml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><environment/></veml>']) {
      const out = named({ title: '', files: [{ path: 'index.veml', bytes: bytes(doc) }] }, 'Loft', xml);
      expect(titleOf(out.files[0]!.bytes), doc).toBe('Loft');
      expect(text(out.files[0]!.bytes), doc).toContain('<environment');
    }
  });

  it('a document that cannot be read is handed on unchanged, bytes and all', () => {
    for (const broken of ['<veml><metadata>', 'not xml at all', '']) {
      const world = { title: 'was', files: [{ path: 'index.veml', bytes: bytes(broken) }] };
      const out = named(world, 'Loft', xml);
      expect(out.files[0]!.bytes, broken).toBe(world.files[0]!.bytes);
      expect(out.title).toBe('was');
    }
    const none = { title: 'was', files: [{ path: 'other.veml', bytes: bytes('<veml/>') }] };
    expect(named(none, 'Loft', xml)).toBe(none);
  });

  it('an empty name changes nothing', () => {
    expect(named(WORLD, '   ', xml)).toBe(WORLD);
  });
});
