// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier: relative mesh-resource/image-file/audio-file/
// panorama/script paths resolve against the WORLD DOCUMENT's URL.
// resolveWorldUri is the single resolution mechanism (WHATWG new URL, not
// base + "/" + raw string concatenation).
import { describe, expect, it } from 'vitest';
import { resolveWorldUri } from '../../src/veml/uriResolve';

const BASE = 'https://worlds.example.com/city/index.veml';

describe('resolveWorldUri (AC3)', () => {
  it('passes absolute http(s) URLs through unchanged', () => {
    expect(resolveWorldUri('https://cdn.example.org/m.glb', BASE)).toBe(
      'https://cdn.example.org/m.glb',
    );
    expect(resolveWorldUri('http://other.example.com/a.png?v=1', BASE)).toBe(
      'http://other.example.com/a.png?v=1',
    );
  });

  it('resolves sibling-relative paths against the document URL', () => {
    expect(resolveWorldUri('model.glb', BASE)).toBe(
      'https://worlds.example.com/city/model.glb',
    );
  });

  it('resolves subdirectory-relative paths', () => {
    expect(resolveWorldUri('assets/tex.png', BASE)).toBe(
      'https://worlds.example.com/city/assets/tex.png',
    );
  });

  it('resolves parent-relative paths (the VEML31-Example link shape)', () => {
    expect(resolveWorldUri('../Gullfoss/index.veml', BASE)).toBe(
      'https://worlds.example.com/Gullfoss/index.veml',
    );
  });

  it('resolves root-relative paths against the origin (v4 WHATWG semantics; Unity deviation registered)', () => {
    expect(resolveWorldUri('/shared/a.glb', BASE)).toBe(
      'https://worlds.example.com/shared/a.glb',
    );
  });

  it('preserves a query string carried by the RESOURCE path', () => {
    expect(resolveWorldUri('audio/wind.ogg?v=2', BASE)).toBe(
      'https://worlds.example.com/city/audio/wind.ogg?v=2',
    );
  });

  it('drops the DOCUMENT URL query when resolving relative paths (URL semantics)', () => {
    expect(resolveWorldUri('model.glb', `${BASE}?level=3`)).toBe(
      'https://worlds.example.com/city/model.glb',
    );
  });

  it('returns the authored string unchanged when resolution is impossible (never throws)', () => {
    expect(resolveWorldUri('model.glb', 'not a url')).toBe('model.glb');
  });
});
