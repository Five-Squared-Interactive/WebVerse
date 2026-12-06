// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The verdict the frame spike's browser spec fails on. The spec measures a
// real frame; this holds the rule it applies to the measurement, including
// that each breach is caught and that an unmeasured frame is never a pass.
import { describe, expect, it } from 'vitest';
import { formatReport, isolationViolations, type IsolationProbe } from '../e2e/frameSpike';

const SECRET = 'outer-secret-1234';

/** A frame that kept every rule. */
function isolated(): IsolationProbe {
  return {
    parentDocumentReadable: false,
    parentDocumentError: 'SecurityError: Blocked a frame from accessing a cross-origin frame.',
    topUrlBefore: 'http://localhost:4173/fixtures/frame-spike-outer.html',
    topUrlAfter: 'http://localhost:4173/fixtures/frame-spike-outer.html',
    topNavigationError: 'SecurityError: The frame attempting navigation is sandboxed.',
    windowOpenReturnedWindow: false,
    outerSecret: SECRET,
    outerSecretPlanted: true,
    cookieSeenByFrame: '',
    storageSeenByFrame: '',
  };
}

describe('isolationViolations', () => {
  it('finds nothing in a frame that kept every rule', () => {
    expect(isolationViolations(isolated())).toEqual([]);
  });

  it('accepts a frame whose cookie and storage reads throw (an opaque origin)', () => {
    expect(isolationViolations({ ...isolated(), cookieSeenByFrame: null, storageSeenByFrame: null })).toEqual([]);
  });

  it('ignores cookies of the frame’s own that do not carry the outer secret', () => {
    expect(isolationViolations({ ...isolated(), cookieSeenByFrame: 'frame_own=1; other=2' })).toEqual([]);
  });

  it('reports a probe that did not run: unmeasured is not isolated', () => {
    const found = isolationViolations(undefined);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/did not run/);
  });

  it('reports a readable parent document', () => {
    const found = isolationViolations({ ...isolated(), parentDocumentReadable: true, parentDocumentError: null });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/parent/);
  });

  it('reports an outer page that was navigated by the frame', () => {
    const found = isolationViolations({
      ...isolated(),
      topNavigationError: null,
      topUrlAfter: 'http://127.0.0.1:4173/fixtures/not-a-world.html',
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/navigat/);
  });

  it('does not treat a silent, ineffective top navigation as a breach', () => {
    expect(isolationViolations({ ...isolated(), topNavigationError: null })).toEqual([]);
  });

  it('reports a window.open that returned a window', () => {
    const found = isolationViolations({ ...isolated(), windowOpenReturnedWindow: true });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/window\.open/);
  });

  it('reports the outer cookie being visible in the frame', () => {
    const found = isolationViolations({ ...isolated(), cookieSeenByFrame: `a=1; frame_spike_outer=${SECRET}` });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/cookie/);
  });

  it('reports the outer localStorage value being visible in the frame', () => {
    const found = isolationViolations({ ...isolated(), storageSeenByFrame: SECRET });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/localStorage/);
  });

  it('reports a secret that was never planted: the cookie and storage checks would be vacuous', () => {
    const found = isolationViolations({ ...isolated(), outerSecretPlanted: false });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/planted/);
  });

  it('reports every broken rule, not only the first', () => {
    const found = isolationViolations({
      ...isolated(),
      parentDocumentReadable: true,
      windowOpenReturnedWindow: true,
      storageSeenByFrame: SECRET,
    });
    expect(found).toHaveLength(3);
  });
});

describe('formatReport', () => {
  it('prints one fact per line under the title, with nested keys as dotted paths', () => {
    const text = formatReport('bundled-chromium / opaque', {
      boot: { ready: true, engine: 'webgl2', firstFrameMs: 412 },
      errors: ['one', 'two'],
      cycles: [{ cycle: 1, heap: 10 }],
      adapter: null,
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('[frame-spike] bundled-chromium / opaque');
    expect(lines).toContain('  boot.ready: true');
    expect(lines).toContain('  boot.engine: webgl2');
    expect(lines).toContain('  boot.firstFrameMs: 412');
    expect(lines).toContain('  errors.0: one');
    expect(lines).toContain('  errors.1: two');
    expect(lines).toContain('  cycles.0.cycle: 1');
    expect(lines).toContain('  adapter: null');
  });

  it('prints an empty list as a fact rather than dropping it', () => {
    expect(formatReport('t', { violations: [] }).split('\n')).toContain('  violations: (none)');
  });
});
