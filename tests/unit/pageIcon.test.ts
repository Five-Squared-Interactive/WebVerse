// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The client's pages carry the client's own icon: a file beside the page,
 * named relatively, so it follows the page to whatever address it is served
 * at and names no host.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');
const ICON = 'webverse-icon.png';

describe.each(['app.html', 'index.html'])('%s', (page) => {
  const html = readFileSync(join(root, page), 'utf8');
  const links = [...html.matchAll(/<link\s[^>]*rel="icon"[^>]*>/g)].map((m) => m[0]);

  it('names one icon, the file beside it, by a relative address', () => {
    expect(links).toHaveLength(1);
    expect(links[0]).toContain(`href="./${ICON}"`);
    expect(links[0]).toContain('type="image/png"');
  });

  it('names no host for it, and no blank stand-in', () => {
    expect(links[0]).not.toMatch(/https?:|\/\/|data:/);
  });
});

describe('the icon', () => {
  const file = join(root, 'public', ICON);

  it('is a file the build copies beside the pages, and a PNG', () => {
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // An icon, not a picture: small enough to cost a visitor nothing they would notice.
    expect(bytes.byteLength).toBeLessThan(64 * 1024);
  });

  it("is one the outer page's own policy lets it show", () => {
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(readFileSync(join(root, 'app.html'), 'utf8'))?.[1] ?? '';
    expect(policy).toMatch(/img-src [^;]*'self'/);
  });
});
