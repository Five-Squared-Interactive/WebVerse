// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * KTX2 textures are decoded from WebVerse's own files.
 *
 *  1  A glb that lists KHR_texture_basisu is known before it loads; one that
 *     does not, or is not a glb, is not.
 *  2  Once set up, the decoder and every transcoder are addresses on the
 *     page's own origin, absolute (the decoder's workers load them), and none
 *     is a third party's.
 */
import { describe, expect, it } from 'vitest';

function glbWith(json: unknown): ArrayBuffer {
  let text = new TextEncoder().encode(JSON.stringify(json));
  text = new Uint8Array([...text, ...new Array((4 - (text.length % 4)) % 4).fill(0x20)]);
  const out = new Uint8Array(20 + text.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  return out.buffer;
}

describe('knowing a KTX2 model (test 1)', () => {
  it('by the extensions it lists', async () => {
    // The glTF chunk is only ever loaded on demand, here as in the client.
    const { usesBasisu } = await import('../../src/engine/gltfChunk');
    expect(usesBasisu(glbWith({ asset: { version: '2.0' }, extensionsUsed: ['KHR_texture_basisu'] }))).toBe(true);
    expect(usesBasisu(glbWith({ asset: { version: '2.0' }, extensionsUsed: ['KHR_materials_unlit'] }))).toBe(false);
    expect(usesBasisu(new TextEncoder().encode('not a glb at all').buffer)).toBe(false);
  });
});

describe('the decoder’s files (test 2)', () => {
  it('are all the page’s own, absolute, and none a third party’s', async () => {
    const { ktx2Urls } = await import('../../src/engine/ktx2Local');
    const urls = Object.entries(ktx2Urls());
    expect(urls.length).toBeGreaterThanOrEqual(10);
    for (const [name, url] of urls) {
      expect(url, name).not.toBeNull();
      const u = new URL(url!);
      expect(u.origin, name).toBe(new URL(document.baseURI).origin);
      expect(url, name).not.toMatch(/babylonjs\.com|cdn|unpkg|jsdelivr/i);
    }
  });
});
