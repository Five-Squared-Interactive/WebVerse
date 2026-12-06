// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — browser-shell feedback surface + runtime logger, keyed
// to conformance clauses F.1-F.5 (§F). Every F clause is v4-NATIVE (as with
// C.19/C.20), so the whole section is v4 spec with no earlier reference
// behaviour to compare against. Covers the splash, the overlay + its opt-out
// seam, the error card (CORS hint + reload), the non-blocking toast, and the
// leveled logger (quiet default, boot-line outside the gate).
//
// (// comments only — Vite 8/rolldown terminates block comments on clause-id
// patterns; the environment pragma above contains no clause pattern.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createFeedbackSurface,
  failureCopy,
  FEEDBACK_CONTAINER_ID,
} from '../../src/feedback/feedbackSurface';
import {
  log,
  setLogLevel,
  initLogLevelFromSearch,
  DEFAULT_LOG_LEVEL,
} from '../../src/logging/runtimeLog';
import { engineBootLogLine } from '../../src/engine/engineChoice';

const SPLASH_HTML =
  `<div id="${FEEDBACK_CONTAINER_ID}" data-webverse-feedback-state="splash" ` +
  `role="status" aria-live="polite"><p>Loading…</p></div>`;

beforeEach(() => {
  document.body.innerHTML = SPLASH_HTML;
  setLogLevel(DEFAULT_LOG_LEVEL);
});

afterEach(() => {
  document.body.innerHTML = '';
  setLogLevel(DEFAULT_LOG_LEVEL);
  vi.restoreAllMocks();
});

function state(): string | null {
  return document
    .getElementById(FEEDBACK_CONTAINER_ID)!
    .getAttribute('data-webverse-feedback-state');
}

describe('F.1 inline splash in the bootstrap HTML (AC1)', () => {
  it('F.1 index.html carries the splash container + critical CSS BEFORE the module script', () => {
    // Static check against the real bootstrap document (source of truth for
    // the built dist/index.html; the e2e asserts the served copy).
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    const container = html.indexOf('id="webverse-feedback"');
    const script = html.indexOf('<script type="module"');
    expect(container).toBeGreaterThan(-1);
    expect(script).toBeGreaterThan(-1);
    expect(container).toBeLessThan(script); // markup paints before any JS
    expect(html).toContain('data-webverse-feedback-state="splash"');
    expect(html).toContain('#webverse-feedback {'); // inline critical CSS
  });

  it('F.1 the runtime ADOPTS the same container (no duplicate) and dismisses it on boot-complete', () => {
    const surface = createFeedbackSurface(document);
    expect(document.querySelectorAll(`#${FEEDBACK_CONTAINER_ID}`)).toHaveLength(1);
    surface.bootCompleted();
    expect(state()).toBe('hidden');
    surface.dispose();
  });
});

describe('F.2 loading overlay from the 2.3 progress events (AC2)', () => {
  it('F.2 title + per-asset rows with bytes-where-available; auto-dismiss on world-entered', () => {
    const surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w/demo.veml' });
    surface.onLifecycle({ kind: 'document-parsed', url: '/w/demo.veml', title: 'Demo' });
    surface.onProgress({ kind: 'asset-started', url: '/w/a.glb' });
    surface.onProgress({ kind: 'asset-progress', url: '/w/a.glb', loadedBytes: 100_000, totalBytes: 400_000 });
    surface.onProgress({ kind: 'asset-progress', url: '/w/b.png', loadedBytes: 5_000, totalBytes: null });
    expect(state()).toBe('loading');
    const el = document.getElementById(FEEDBACK_CONTAINER_ID)!;
    expect(el.querySelector('[data-webverse-feedback-title]')?.textContent).toBe('Loading Demo…');
    expect(el.querySelector('[data-webverse-feedback-asset="/w/a.glb"]')?.textContent).toBe(
      'a.glb — 100 KB / 400 KB',
    );
    expect(el.querySelector('[data-webverse-feedback-asset="/w/b.png"]')?.textContent).toBe(
      'b.png — 5 KB', // totalBytes unknown: loaded only
    );
    surface.onLifecycle({ kind: 'world-entered', url: '/w/demo.veml', title: 'Demo' });
    expect(state()).toBe('hidden');
    surface.dispose();
  });

  it('F.2 opt-out seam: the session never hard-depends on the default surface (structural)', () => {
    // The opt-out API is structural: createWorldSession exposes OPTIONAL
    // onProgress + onLifecycle listeners and never imports the surface — an
    // embedder that does not wire the default surface gets no DOM at all.
    // Assert the dependency arrows at source level (the F.5 boot-line
    // precedent): worldSession must not know feedback/ exists, and main.ts
    // (the default page) is the wirer. A DOM assertion here would pass
    // vacuously, so the check is on the source.
    const sessionSrc = readFileSync(
      join(process.cwd(), 'src', 'scene', 'worldSession.ts'),
      'utf8',
    );
    expect(sessionSrc).not.toContain('feedback/');
    expect(sessionSrc).not.toContain('createFeedbackSurface');
    expect(sessionSrc).toContain('onLifecycle?:'); // the seam is optional
    const mainSrc = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    expect(mainSrc).toContain('createFeedbackSurface(');
  });
});

describe('F.3 hard-failure error card (AC3)', () => {
  it('F.3 structural kind mapping: CORS hint ONLY on network-phase fetch; all kinds covered', () => {
    expect(failureCopy({ kind: 'fetch', phase: 'network', message: '' }).hint).toContain(
      'cross-origin access',
    );
    expect(failureCopy({ kind: 'fetch', phase: 'http', message: '' }).hint).not.toContain(
      'cross-origin',
    );
    // Origin-honest: a SAME-ORIGIN target failing at the
    // network phase can never be CORS — no CORS wording; a known cross-origin
    // target names the requirement.
    expect(
      failureCopy(
        { kind: 'fetch', phase: 'network', message: '', url: 'http://a.example/w.veml' },
        'http://a.example/',
      ).hint,
    ).not.toContain('cross-origin');
    expect(
      failureCopy(
        { kind: 'fetch', phase: 'network', message: '', url: 'http://b.example/w.veml' },
        'http://a.example/',
      ).hint,
    ).toContain('cross-origin access');
    expect(failureCopy({ kind: 'malformed-xml', message: '' }).reason).toContain('damaged');
    expect(failureCopy({ kind: 'not-veml', message: '' }).reason).toContain('world document');
    expect(failureCopy({ kind: 'unsupported-namespace', message: '' }).reason).toContain(
      'newer browser',
    );
    expect(failureCopy({ kind: 'fatal', message: 'x' }).reason).toContain('Something went wrong');
  });

  it('F.3 the card is role=alert with a keyboard-reachable reload that retries the failed URL', () => {
    const onReload = vi.fn();
    const surface = createFeedbackSurface(document, { onReload });
    surface.onLifecycle({
      kind: 'load-failed',
      url: '/w/bad.veml',
      errors: [{ kind: 'malformed-xml', message: 'detail' }],
    });
    const el = document.getElementById(FEEDBACK_CONTAINER_ID)!;
    expect(state()).toBe('error');
    expect(el.getAttribute('role')).toBe('alert');
    const button = el.querySelector<HTMLButtonElement>('[data-webverse-feedback-reload]')!;
    expect(button.tagName).toBe('BUTTON'); // native keyboard activation
    button.click();
    expect(onReload).toHaveBeenCalledWith('/w/bad.veml');
    surface.dispose();
  });
});

describe('F.4 non-blocking degradation toast (AC4)', () => {
  it('F.4 gaps produce a dismissible role=status toast; the overlay stays hidden (never blocking)', async () => {
    const surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    surface.onLifecycle({ kind: 'world-entered', url: '/w.veml', title: null });
    surface.notifyCapabilities({
      gaps: [{ feature: 'terrain', kind: 'degraded', count: 2, tags: ['a', 'b'], reason: 'web' }],
      degradedCount: 2,
      unknownCount: 0,
    });
    // Drawn by code fetched the first time a world has gaps to tell: up once that has arrived.
    await vi.waitFor(() => expect(document.querySelector('[data-webverse-feedback-toast]')).not.toBeNull());
    expect(state()).toBe('hidden'); // the world entered — no blocking surface
    const toast = document.querySelector('[data-webverse-feedback-toast]')!;
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.textContent).toContain('terrain×2');
    const dismiss = toast.querySelector<HTMLButtonElement>(
      '[data-webverse-feedback-toast-dismiss]',
    )!;
    expect(dismiss.tagName).toBe('BUTTON');
    dismiss.click();
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
    surface.dispose();
  });
});

describe('F.5 leveled runtime logger (AC5)', () => {
  it('F.5 default level is warn (quiet): debug/info gated, warn/error forwarded verbatim', () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    log.debug('[webverse] load: fetching /x.veml');
    log.warn('[webverse] something odd');
    expect(debugSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('[webverse] something odd');
  });

  it('F.5 the log reserved param flips verbosity; invalid values fall back to warn', () => {
    expect(initLogLevelFromSearch('?log=debug')).toBe('debug');
    expect(initLogLevelFromSearch('?log=bogus')).toBe('warn');
    expect(initLogLevelFromSearch('')).toBe('warn');
  });

  it('F.5 the engine-boot contract line format is unchanged and OUTSIDE the level gate', () => {
    // The contract string the e2e asserts (boot.spec.ts) — format frozen.
    expect(engineBootLogLine('webgpu')).toBe('[webverse] engine: webgpu');
    expect(engineBootLogLine('webgl2')).toBe('[webverse] engine: webgl2');
    // Outside the gate: bootstrap.ts emits it via a DIRECT console.info call
    // (not log.info), so the default warn level cannot suppress it. Assert
    // the source encodes that decision.
    const bootstrap = readFileSync(join(process.cwd(), 'src', 'engine', 'bootstrap.ts'), 'utf8');
    const directCalls = bootstrap.match(/console\.info\(engineBootLogLine\('/g) ?? [];
    expect(directCalls.length).toBe(2); // webgpu + webgl2 paths
    expect(bootstrap).not.toContain("log.info(engineBootLogLine('");
  });
});
