// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Bare glTF model URLs load as implicit worlds (the Model
 * Explorer direct path): loadWorld given a `.glb`/`.gltf` URL (extension, or
 * `model/gltf-binary`/`model/gltf+json` content-type for extensionless URLs)
 * synthesizes a 4.0 world — one tagged asset at origin, no spawn (the
 * existing auto-frame chain frames it), neutral environment — and the report
 * carries a `veml:implicit-world:model-url` diagnostic so observability never
 * pretends a document existed. Extension wins over content-type, exactly like
 * the HTML-dialect rule; `.veml`/HTML routing is byte-unchanged.
 */
import { describe, expect, it, vi } from 'vitest';
import { loadWorld, lastParseResult } from '../../src/veml/loadWorld';
import type { VemlMeshEntity } from '../../src/veml/documentModel';
import { readFixture } from '../helpers/fixtures';

const GLB_URL = 'https://models.example.com/props/chair.glb';

function fetchWithType(contentType: string, url: string, body = ''): typeof fetch {
  return () =>
    Promise.resolve(
      Object.defineProperty(
        new Response(body, { status: 200, headers: { 'content-type': contentType } }),
        'url',
        { value: url },
      ),
    );
}

describe('implicit model worlds (issue #67)', () => {
  it('a .glb URL synthesizes a 4.0 world with one tagged asset — WITHOUT fetching the model', async () => {
    const fetchSpy = vi.fn();
    const result = await loadWorld(GLB_URL, fetchSpy as unknown as typeof fetch);
    // The model streams later through buildWorld's own byte pipeline — the
    // routing layer must not download it (78 MB scenes exist).
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.declaredVersion).toBe('4.0');
    expect(result.report.errors).toEqual([]);
    expect(result.report.warnings.map((w) => w.name)).toContain('veml:implicit-world:model-url');

    const entities = result.document.environment.entities;
    expect(entities.length).toBe(1);
    const mesh = entities[0] as VemlMeshEntity;
    expect(mesh.type).toBe('mesh');
    expect(mesh.tag).toBe('chair');
    expect(mesh.meshResources[0]?.resolved).toBe(GLB_URL);
    // No authored spawn: the auto-frame chain frames the model.
    expect(result.document.environment.spawn).toBeUndefined();
    expect(result.document.metadata.title).toBe('chair');
    expect(lastParseResult()).toBe(result);
  });

  it('a .gltf URL routes the same way', async () => {
    const result = await loadWorld('https://x.example/scene.gltf?v=2', vi.fn() as unknown as typeof fetch);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.document.environment.entities[0] as VemlMeshEntity).meshResources[0]?.resolved).toBe(
      'https://x.example/scene.gltf?v=2',
    );
  });

  it('an extensionless URL with a model content-type synthesizes; the body is never read as text', async () => {
    const url = 'https://cdn.example.com/asset/12345';
    const result = await loadWorld(url, fetchWithType('model/gltf-binary', url, 'BINARYJUNK'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.warnings.map((w) => w.name)).toContain('veml:implicit-world:model-url');
    expect((result.document.environment.entities[0] as VemlMeshEntity).meshResources[0]?.resolved).toBe(url);
  });

  it('extension wins over content-type: a .veml served as model/gltf-binary still parses as XML', async () => {
    const url = 'https://x.example/world.veml';
    const result = await loadWorld(url, fetchWithType('model/gltf-binary', url, readFixture('gullfoss.veml')));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Parsed as a real document — NOT synthesized.
    expect(result.report.warnings.map((w) => w.name)).not.toContain('veml:implicit-world:model-url');
  });

  it('extensionless text/html still routes to the HTML dialect (routing pinned)', async () => {
    const url = 'https://x.example/world';
    const html = `<!doctype html><html><body><veml-world title="Pinned"><veml-cubemesh tag="floor" position="0 0 0" size="1 1 1" color="#333"></veml-cubemesh></veml-world></body></html>`;
    const result = await loadWorld(url, fetchWithType('text/html; charset=utf-8', url, html));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.title).toBe('Pinned');
  });

  it('a non-model, non-world URL still produces the clear not-a-world error (pinned)', async () => {
    const url = 'https://x.example/readme.txt';
    const result = await loadWorld(url, fetchWithType('text/plain', url, 'just some text'));
    expect(result.ok).toBe(false);
  });
});
