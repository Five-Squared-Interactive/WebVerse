// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A viewer's own files are not where the page is: on a publish host the
 * page is /w/<id> while the viewer lives under /webverse/, so resolving the
 * default avatar against the PAGE asks for /w/avatars/default.glb (404) and
 * nobody is drawn. A viewer's own asset resolves against where the VIEWER
 * was loaded from; the page's base is only the fallback, for the app served
 * from its own folder.
 */
import { describe, expect, it } from 'vitest';
import { viewerAssetUrl } from '../../src/net/viewerAssets';

describe('viewer-owned assets resolve against the viewer (#404)', () => {
  it('on a published world page, the avatar comes from the viewer folder, not the page', () => {
    expect(
      viewerAssetUrl('avatars/default.glb', 'https://worlds.example/webverse/', 'https://worlds.example/w/w_4FXRovINDMOC'),
    ).toBe('https://worlds.example/webverse/avatars/default.glb');
  });

  it('without a viewer base (the app served from its own folder), the page base is used, as before', () => {
    expect(viewerAssetUrl('avatars/default.glb', undefined, 'http://127.0.0.1:4173/index.html')).toBe(
      'http://127.0.0.1:4173/avatars/default.glb',
    );
  });

  it('with neither, there is no URL (no page at all: presence only)', () => {
    expect(viewerAssetUrl('avatars/default.glb', undefined, undefined)).toBeUndefined();
  });
});
