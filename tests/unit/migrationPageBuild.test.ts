// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * migrate.html as the build writes it: one inline script, the migration
 * page's own, with WebVerse's origin compiled in, under a policy that allows
 * nothing but that script by its hash. Nothing of StraightFour's is in it,
 * and no host is read from anything at run time.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { migrationPageHtml } from '../../tooling/write-migration-page.mjs';

const scriptOf = (html: string): string => /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
const policyOf = (html: string): string => /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? '';

describe('migrate.html as built', () => {
  it('is one inline script under a policy that allows nothing else, by the script’s own hash', () => {
    const html = migrationPageHtml('https://webverse.example');
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
    const script = scriptOf(html);
    const hash = createHash('sha256').update(script, 'utf8').digest('base64');
    expect(policyOf(html)).toBe(`default-src 'none'; script-src 'sha256-${hash}'`);
  });

  it('carries WebVerse’s origin as built, and nothing that fetches or imports', () => {
    const script = scriptOf(migrationPageHtml('https://webverse.example'));
    expect(script).toContain('"https://webverse.example"');
    expect(script).not.toMatch(/\bimport\b|\bfetch\(|XMLHttpRequest|webverse\.config/);
    expect(script).toContain('migrationPageModule');
  });

  it('with no origin given, builds a page that refuses; given one that is not an origin, the build fails', () => {
    expect(scriptOf(migrationPageHtml(null))).toContain('host: null');
    for (const bad of ['webverse.example', 'https://webverse.example/', 'https://webverse.example/app', 'http://webverse.example', 'javascript:alert(1)']) {
      expect(() => migrationPageHtml(bad), bad).toThrow(/WEBVERSE_HOST_ORIGIN/);
    }
    // In the clear only on this machine.
    expect(() => migrationPageHtml('http://localhost:4173')).not.toThrow();
  });
});
