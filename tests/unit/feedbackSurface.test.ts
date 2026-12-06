// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the default feedback surface (splash adoption,
// loading overlay, error card, degradation toast). Driven with SYNTHETIC
// lifecycle/progress events (the same shapes the session emits) — the
// session-side emission is covered by worldSessionLifecycle.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFeedbackSurface,
  failureCopy,
  formatByteProgress,
  capabilityToastText,
  FEEDBACK_CONTAINER_ID,
  MAX_ASSET_ROWS,
  type FeedbackSurface,
} from '../../src/feedback/feedbackSurface';
import type { CapabilityReport } from '../../src/capabilities/capabilityRegistry';

/** The capability toast is drawn by code fetched the first time it is needed: it is up once that has arrived. */
const toastUp = (): Promise<void> => vi.waitFor(() => expect(document.querySelector('[data-webverse-feedback-toast]')).not.toBeNull());
/** Long enough for that code to have arrived, had it been going to draw anything. */
const afterFetch = (): Promise<void> => new Promise((r) => setTimeout(r, 50));

describe('the capability toast is not in first paint', () => {
  it('the page that boots a world fetches it only when a world has gaps to tell', () => {
    const source = readFileSync(join(__dirname, '../../src/feedback/feedbackSurface.ts'), 'utf8');
    expect(source).not.toMatch(/data-webverse-feedback-toast/);
    expect(source).toMatch(/import\('\.\/feedbackToast'\)/);
    expect(source).not.toMatch(/from '\.\/feedbackToast'/);
  });
});

const SPLASH_HTML =
  `<div id="${FEEDBACK_CONTAINER_ID}" data-webverse-feedback-state="splash" ` +
  `role="status" aria-live="polite"><div class="webverse-feedback-spinner"></div>` +
  `<p>Loading…</p></div>`;

function container(): HTMLElement {
  const node = document.getElementById(FEEDBACK_CONTAINER_ID);
  if (!node) throw new Error('container missing');
  return node;
}

function state(): string | null {
  return container().getAttribute('data-webverse-feedback-state');
}

function gapsReport(): CapabilityReport {
  return {
    gaps: [
      { feature: 'terrain', kind: 'degraded', count: 2, tags: ['t1', 't2'], reason: 'web profile' },
      { feature: 'water', kind: 'degraded', count: 1, tags: ['w'], reason: 'web profile' },
    ],
    degradedCount: 3,
    unknownCount: 0,
  };
}

describe('feedbackSurface (Story 4.1 AC1–AC4)', () => {
  let surface: FeedbackSurface | undefined;

  beforeEach(() => {
    document.body.innerHTML = SPLASH_HTML;
  });

  afterEach(() => {
    surface?.dispose();
    surface = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('adopts the existing splash container — same node, no duplicate (AC1)', () => {
    const before = container();
    surface = createFeedbackSurface(document);
    expect(document.querySelectorAll(`#${FEEDBACK_CONTAINER_ID}`)).toHaveLength(1);
    expect(container()).toBe(before);
    expect(state()).toBe('splash');
  });

  it('creates a hidden container when the page has no splash markup (embedder path)', () => {
    document.body.innerHTML = '';
    surface = createFeedbackSurface(document);
    expect(state()).toBe('hidden');
    // The created path has no index.html stylesheet — the hidden state must
    // be REAL (inline display), not just an attribute, or the container is a
    // permanent opaque full-screen div.
    expect(container().style.display).toBe('none');
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    expect(container().style.display).toBe('flex');
    surface.onLifecycle({ kind: 'world-entered', url: '/w.veml', title: null });
    expect(container().style.display).toBe('none');
  });

  it('an unload that cancels an in-flight load clears the overlay (no eternal spinner)', () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    expect(state()).toBe('loading');
    surface.onLifecycle({ kind: 'unloaded' });
    expect(state()).toBe('hidden');
    // Stale progress from the abandoned load is ignored once hidden.
    surface.onProgress({ kind: 'asset-started', url: '/assets/late.glb' });
    expect(container().querySelectorAll('[data-webverse-feedback-asset]')).toHaveLength(0);
  });

  it('bootCompleted dismisses the splash (splash → hidden) but never an in-flight load', () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w/world.veml' });
    surface.bootCompleted();
    expect(state()).toBe('loading'); // not clobbered
    surface.onLifecycle({ kind: 'world-entered', url: '/w/world.veml', title: 'W' });
    expect(state()).toBe('hidden');
  });

  it('load-started → loading with URL-basename placeholder; document-parsed sets the title (AC2)', () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: 'http://h/worlds/big-world.veml?x=1' });
    expect(state()).toBe('loading');
    const title = container().querySelector('[data-webverse-feedback-title]');
    expect(title?.textContent).toBe('Loading big-world.veml…');
    surface.onLifecycle({ kind: 'document-parsed', url: 'http://h/worlds/big-world.veml?x=1', title: 'Big World' });
    expect(title?.textContent).toBe('Loading Big World…');
    // Loading overlay is a polite status region (screen-reader-friendly).
    expect(container().getAttribute('role')).toBe('status');
    expect(container().getAttribute('aria-live')).toBe('polite');
  });

  it('asset rows update IN PLACE (bytes where available) and auto-dismiss on world-enter (AC2)', () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    surface.onProgress({ kind: 'asset-started', url: '/assets/box.glb' });
    let row = container().querySelector('[data-webverse-feedback-asset="/assets/box.glb"]');
    expect(row?.textContent).toBe('box.glb…');
    surface.onProgress({ kind: 'asset-progress', url: '/assets/box.glb', loadedBytes: 412_000, totalBytes: 1_200_000 });
    expect(row?.textContent).toBe('box.glb — 412 KB / 1.2 MB');
    surface.onProgress({ kind: 'asset-progress', url: '/assets/box.glb', loadedBytes: 900_000, totalBytes: 1_200_000 });
    // Same node updated — no per-event row accumulation (churn-safe).
    expect(container().querySelectorAll('[data-webverse-feedback-asset]')).toHaveLength(1);
    surface.onProgress({ kind: 'asset-completed', url: '/assets/box.glb' });
    expect(row?.textContent).toBe('box.glb — done');
    // totalBytes null → loaded only (bytes where available).
    surface.onProgress({ kind: 'asset-started', url: '/assets/tex.png' });
    surface.onProgress({ kind: 'asset-progress', url: '/assets/tex.png', loadedBytes: 50_000, totalBytes: null });
    row = container().querySelector('[data-webverse-feedback-asset="/assets/tex.png"]');
    expect(row?.textContent).toBe('tex.png — 50 KB');
    // Failed asset marks its row but never blocks; enter still dismisses.
    surface.onProgress({ kind: 'asset-failed', url: '/assets/tex.png', message: 'HTTP 404' });
    expect(row?.hasAttribute('data-webverse-feedback-asset-failed')).toBe(true);
    surface.onLifecycle({ kind: 'world-entered', url: '/w.veml', title: null });
    expect(state()).toBe('hidden');
    expect(container().querySelectorAll('[data-webverse-feedback-asset]')).toHaveLength(0);
  });

  it(`caps visible rows at ${MAX_ASSET_ROWS} with a "+N more" overflow line`, () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    for (let i = 0; i < MAX_ASSET_ROWS + 3; i++) {
      surface.onProgress({ kind: 'asset-started', url: `/assets/a${i}.glb` });
    }
    expect(container().querySelectorAll('[data-webverse-feedback-asset]')).toHaveLength(MAX_ASSET_ROWS);
    const overflow = container().querySelector('[data-webverse-feedback-asset-overflow]');
    expect(overflow?.textContent).toBe('+3 more…');
  });

  it('load-failed → error card with reason, hint, and a reload button; retry callback gets the URL (AC3)', () => {
    const onReload = vi.fn();
    surface = createFeedbackSurface(document, { onReload });
    surface.onLifecycle({ kind: 'load-started', url: '/bad.veml' });
    surface.onLifecycle({
      kind: 'load-failed',
      url: '/bad.veml',
      errors: [{ kind: 'malformed-xml', message: 'XML parse error at 3:7' }],
    });
    expect(state()).toBe('error');
    expect(container().getAttribute('role')).toBe('alert');
    // The explicit aria-live must swap with the role — a stale `polite`
    // would override role=alert's implicit assertiveness.
    expect(container().getAttribute('aria-live')).toBe('assertive');
    expect(
      container().querySelector('[data-webverse-feedback-error-reason]')?.textContent,
    ).toBe("This world's file is damaged.");
    const button = container().querySelector<HTMLButtonElement>('[data-webverse-feedback-reload]');
    expect(button).not.toBeNull();
    button!.click();
    expect(onReload).toHaveBeenCalledWith('/bad.veml');
    // Reload retry re-enters the loading state (error → loading path).
    surface.onLifecycle({ kind: 'load-started', url: '/bad.veml' });
    expect(state()).toBe('loading');
  });

  it('CORS hint appears ONLY for network-phase fetch failures (AC3, anti-tautology)', () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({
      kind: 'load-failed',
      url: '/x.veml',
      errors: [{ kind: 'fetch', phase: 'network', message: 'Failed to fetch (…CORS…)' }],
    });
    const hint = (): string =>
      container().querySelector('[data-webverse-feedback-error-hint]')?.textContent ?? '';
    expect(hint()).toContain('cross-origin access');
    surface.onLifecycle({
      kind: 'load-failed',
      url: '/x.veml',
      errors: [{ kind: 'fetch', phase: 'http', message: 'HTTP 404 Not Found' }],
    });
    expect(hint()).not.toContain('cross-origin');
    expect(hint()).toContain('HTTP');
  });

  it("a world that answers 401 or 403 is one its owner restricted: the card says to sign in or ask the owner, not that the link is broken", () => {
    surface = createFeedbackSurface(document);
    const reason = (): string =>
      container().querySelector('[data-webverse-feedback-error-reason]')?.textContent ?? '';
    const hint = (): string =>
      container().querySelector('[data-webverse-feedback-error-hint]')?.textContent ?? '';
    surface.onLifecycle({
      kind: 'load-failed',
      url: 'https://worlds.example/w/w_1/index.veml',
      errors: [{ kind: 'fetch', phase: 'http', message: 'Failed to fetch world document: HTTP 401 Unauthorized for https://worlds.example/w/w_1/index.veml', url: 'https://worlds.example/w/w_1/index.veml' }],
    });
    expect(reason()).toMatch(/sign in/i);
    expect(hint()).not.toContain('link may be broken');
    surface.onLifecycle({
      kind: 'load-failed',
      url: 'https://worlds.example/w/w_1/index.veml',
      errors: [{ kind: 'fetch', phase: 'http', message: 'Failed to fetch world document: HTTP 403 Forbidden for https://worlds.example/w/w_1/index.veml', url: 'https://worlds.example/w/w_1/index.veml' }],
    });
    expect(reason()).toMatch(/owner/i);
    expect(hint()).toMatch(/ask/i);
  });

  it('network-phase hint is origin-honest: a SAME-ORIGIN target never gets CORS wording (review 2026-07-12)', () => {
    surface = createFeedbackSurface(document);
    const hint = (): string =>
      container().querySelector('[data-webverse-feedback-error-hint]')?.textContent ?? '';
    // Same-origin target (resolved against jsdom's page origin): CORS is
    // definitively impossible — plain unreachable copy.
    const sameOrigin = new URL('/down.veml', window.location.href).href;
    surface.onLifecycle({
      kind: 'load-failed',
      url: '/down.veml',
      errors: [{ kind: 'fetch', phase: 'network', message: 'Failed to fetch', url: sameOrigin }],
    });
    expect(hint()).not.toContain('cross-origin');
    expect(hint()).toContain("didn't respond");
    // Cross-origin target: the CORS hint names the requirement (still hedged
    // with offline — the failure itself is opaque).
    surface.onLifecycle({
      kind: 'load-failed',
      url: 'http://elsewhere.example/w.veml',
      errors: [
        {
          kind: 'fetch',
          phase: 'network',
          message: 'Failed to fetch',
          url: 'http://elsewhere.example/w.veml',
        },
      ],
    });
    expect(hint()).toContain('cross-origin access (CORS)');
  });

  it('keyboard flows never strand focus on <body>: clearing a focused surface refocuses the canvas', async () => {
    const canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    canvas.tabIndex = 0;
    document.body.appendChild(canvas);
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-failed', url: '/w.veml', errors: [] });
    const reload = container().querySelector<HTMLButtonElement>(
      '[data-webverse-feedback-reload]',
    )!;
    reload.focus();
    expect(document.activeElement).toBe(reload);
    // The retry's load-started clears the card — focus must land back on the
    // canvas (WASD listens there), not <body>.
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    expect(document.activeElement).toBe(canvas);
    // Same for the toast dismiss button.
    surface.notifyCapabilities(gapsReport());
    await toastUp();
    const dismiss = document.querySelector<HTMLButtonElement>(
      '[data-webverse-feedback-toast-dismiss]',
    )!;
    dismiss.focus();
    dismiss.click();
    expect(document.activeElement).toBe(canvas);
  });

  it('showFatal → generic error card; reload callback gets null (page reload form)', async () => {
    const onReload = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    surface = createFeedbackSurface(document, { onReload });
    // A lingering capability toast must not float over the fatal card.
    surface.notifyCapabilities(gapsReport());
    await toastUp();
    surface.showFatal(new Error('boot exploded'));
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
    expect(state()).toBe('error');
    expect(
      container().querySelector('[data-webverse-feedback-error-reason]')?.textContent,
    ).toBe('Something went wrong loading this world.');
    container().querySelector<HTMLButtonElement>('[data-webverse-feedback-reload]')!.click();
    expect(onReload).toHaveBeenCalledWith(null);
  });

  it('capability gaps → dismissible toast; world NOT blocked (AC4)', async () => {
    surface = createFeedbackSurface(document);
    surface.onLifecycle({ kind: 'load-started', url: '/w.veml' });
    surface.onLifecycle({ kind: 'world-entered', url: '/w.veml', title: null });
    surface.notifyCapabilities(gapsReport());
    await toastUp();
    expect(state()).toBe('hidden'); // NON-blocking: no overlay, no error
    const toast = document.querySelector('[data-webverse-feedback-toast]');
    expect(toast?.textContent).toContain("3 features this browser doesn't support yet");
    expect(toast?.textContent).toContain('terrain×2, water×1');
    const dismiss = toast?.querySelector<HTMLButtonElement>('[data-webverse-feedback-toast-dismiss]');
    dismiss!.click();
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
  });

  it('no toast when the report has no gaps; toast cleared by the next load', async () => {
    surface = createFeedbackSurface(document);
    surface.notifyCapabilities({ gaps: [], degradedCount: 0, unknownCount: 0 });
    await afterFetch();
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
    surface.notifyCapabilities(gapsReport());
    await toastUp();
    surface.onLifecycle({ kind: 'load-started', url: '/next.veml' });
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
  });

  it('a toast asked for and then cleared before its code arrived is never drawn', async () => {
    surface = createFeedbackSurface(document);
    surface.notifyCapabilities(gapsReport());
    surface.onLifecycle({ kind: 'load-started', url: '/next.veml' });
    await afterFetch();
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
    surface.notifyCapabilities(gapsReport());
    surface.dispose();
    surface = undefined;
    await afterFetch();
    expect(document.querySelector('[data-webverse-feedback-toast]')).toBeNull();
  });

  it('containers never eat input: pointer-events none on container, auto only on buttons', async () => {
    surface = createFeedbackSurface(document);
    // The adopted container's pointer-events rule lives in index.html CSS —
    // assert the CREATED (inline-styled) path where the surface owns it.
    surface.dispose();
    document.body.innerHTML = '';
    surface = createFeedbackSurface(document);
    expect(container().style.pointerEvents).toBe('none');
    surface.onLifecycle({ kind: 'load-failed', url: '/x.veml', errors: [] });
    surface.notifyCapabilities(gapsReport());
    await toastUp();
    const dismiss = document.querySelector<HTMLElement>('[data-webverse-feedback-toast-dismiss]');
    expect(dismiss?.style.pointerEvents).toBe('auto');
  });

  it('dispose is idempotent; adopted container is parked hidden, created one removed', () => {
    surface = createFeedbackSurface(document);
    surface.dispose();
    surface.dispose();
    expect(state()).toBe('hidden'); // adopted node stays in the page
    document.body.innerHTML = '';
    const created = createFeedbackSurface(document);
    created.dispose();
    expect(document.getElementById(FEEDBACK_CONTAINER_ID)).toBeNull();
  });

  it('a throwing DOM operation never propagates (observability, not control flow)', () => {
    surface = createFeedbackSurface(document);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Force a DOM failure: replace appendChild on the container.
    const node = container();
    vi.spyOn(node, 'appendChild').mockImplementation(() => {
      throw new Error('DOM boom');
    });
    expect(() => surface!.onLifecycle({ kind: 'load-started', url: '/w.veml' })).not.toThrow();
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('feedback surface error'))).toBe(
      true,
    );
  });
});

describe('feedbackSurface helpers', () => {
  it('formatByteProgress renders KB/MB with and without totals', () => {
    expect(formatByteProgress(412_000, 1_200_000)).toBe('412 KB / 1.2 MB');
    expect(formatByteProgress(50_000, null)).toBe('50 KB');
    expect(formatByteProgress(2_500_000, null)).toBe('2.5 MB');
    // Coordinated units: the KB→MB promotion happens at
    // the rounding boundary (never "1000 KB"), sub-kilobyte values are real
    // bytes (never "0 KB"), and totalBytes 0 renders honestly.
    expect(formatByteProgress(999_950, null)).toBe('1.0 MB');
    expect(formatByteProgress(499, null)).toBe('499 B');
    expect(formatByteProgress(0, 0)).toBe('0 B / 0 B');
  });

  it('failureCopy maps every report kind; unknown/fatal falls back to the generic card', () => {
    // No target/page URL → undeterminable origin → the hedged CORS copy.
    expect(failureCopy({ kind: 'fetch', phase: 'network', message: '' }).hint).toContain('CORS');
    // Origin-gated: same-origin never CORS; cross-origin names it.
    expect(
      failureCopy(
        { kind: 'fetch', phase: 'network', message: '', url: 'http://a.example/w.veml' },
        'http://a.example/page',
      ).hint,
    ).not.toContain('CORS');
    expect(
      failureCopy(
        { kind: 'fetch', phase: 'network', message: '', url: 'http://b.example/w.veml' },
        'http://a.example/page',
      ).hint,
    ).toContain('CORS');
    expect(failureCopy({ kind: 'fetch', phase: 'http', message: '' }).reason).toContain(
      "couldn't be found",
    );
    expect(failureCopy({ kind: 'not-veml', message: '' }).reason).toContain(
      "isn't a world document",
    );
    // A world the page does not open: the card says so and repeats which address and why.
    const refused = failureCopy({
      kind: 'refused',
      message: 'This page opens worlds only from https://a.example. https://b.example/w.veml is on https://b.example, so it was not opened.',
      url: 'https://b.example/w.veml',
    });
    expect(refused.reason).toContain("doesn't open");
    expect(refused.hint).toContain('https://b.example/w.veml');
    expect(refused.hint).toContain('https://a.example');
    expect(failureCopy({ kind: 'unsupported-namespace', message: '' }).reason).toContain(
      'newer browser',
    );
    expect(failureCopy({ kind: 'fatal', message: 'x' }).reason).toContain('Something went wrong');
    expect(failureCopy(undefined).reason).toContain('Something went wrong');
  });

  it('capabilityToastText joins feature×count and pluralizes', () => {
    expect(
      capabilityToastText({
        gaps: [{ feature: 'voxel', kind: 'degraded', count: 1, tags: ['v'], reason: 'r' }],
        degradedCount: 1,
        unknownCount: 0,
      }),
    ).toBe("This world uses 1 feature this browser doesn't support yet: voxel×1");
  });
});

// --- a local file path pasted into a web app gets a specific answer ---------
describe('failureCopy for a file:// URL (#165)', () => {
  it('names the mistake and the two ways out, instead of the generic "could not be reached"', () => {
    const copy = failureCopy({
      kind: 'fetch',
      phase: 'network',
      url: 'file:///C:/Users/me/model.glb',
      message: 'Fetch API cannot load file:///C:/Users/me/model.glb. URL scheme "file" is not supported.',
    });
    expect(copy.reason).toContain('on your computer');
    expect(copy.hint).toMatch(/http/i);
    expect(copy.hint).toMatch(/desktop/i);
    // The generic network wording would send the user hunting for CORS.
    expect(copy.hint).not.toContain('CORS');
  });

  it('says the same when the page declined the address before asking for it: a file is no site', () => {
    const copy = failureCopy({
      kind: 'refused',
      url: 'file:///C:/Users/me/model.glb',
      message: 'file:///C:/Users/me/model.glb was not opened: this page opens worlds only from http://localhost:4173.',
    });
    expect(copy.reason).toContain('on your computer');
    expect(copy.hint).toMatch(/desktop/i);
  });

  it('a world file that opened and is damaged is not called a pasted path', () => {
    const copy = failureCopy({ kind: 'malformed-xml', url: 'file:///C:/Users/me/world.veml', message: 'bad' });
    expect(copy.reason).not.toContain('on your computer');
  });

  it('an HTTP failure on a model URL names the URL in the hint', () => {
    const copy = failureCopy({
      kind: 'fetch',
      phase: 'http',
      url: 'https://example.com/models/chair.glb',
      message: 'HTTP 404 Not Found',
    });
    expect(copy.reason).toContain("couldn't be found");
    expect(copy.hint).toContain('chair.glb');
  });
});

describe('#289 — a missing world is not a damaged world', () => {
  it('gives served-html its own reason and hint, not the generic fallback', () => {
    // It must not fall through to `default`. The two ways to reach this are a
    // typo and a deploy that did not land, and "reloading may fix it" is
    // wrong advice for both.
    const surfaced = failureCopy({
      kind: 'served-html',
      message: 'x',
      url: 'http://localhost:5173/worlds/mine/index.veml',
    });
    expect(surfaced.reason).not.toMatch(/something went wrong/i);
    expect(surfaced.reason).not.toMatch(/damaged/i);
    expect(surfaced.hint).toMatch(/address|path|nothing/i);
  });

  it('still calls a damaged world damaged', () => {
    // The neighbouring case must keep its own words.
    const surfaced = failureCopy({ kind: 'malformed-xml', message: 'x' });
    expect(surfaced.reason).toMatch(/damaged/i);
  });
});

describe('the consent card (VEML 4.0 §9)', () => {
  let surface: FeedbackSurface | undefined;
  const request = {
    origin: 'https://worlds.example',
    worldUrl: 'https://worlds.example/hall/index.veml',
    title: 'The Hall',
    capabilities: ['persistent-storage', 'position-reporting'],
  };
  const card = () => document.querySelector('[data-webverse-consent]') as HTMLElement | null;
  const row = (cap: string) => document.querySelector(`[data-webverse-consent-row="${cap}"]`) as HTMLElement | null;
  /** The card is drawn by code fetched when a world first asks: it is up once that has arrived. */
  const cardUp = (): Promise<void> => vi.waitFor(() => expect(card()).not.toBeNull());
  /** Long enough for that code to have arrived, had it been going to draw anything. */
  const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 50));

  it('is not in first paint: the page that boots a world fetches the card only when a world asks', () => {
    const source = readFileSync(join(__dirname, '../../src/feedback/feedbackSurface.ts'), 'utf8');
    expect(source).not.toMatch(/data-webverse-consent/);
    expect(source).toMatch(/import\('\.\/consentCard'\)/);
    expect(source).not.toMatch(/from '\.\/consentCard'/);
  });

  beforeEach(() => {
    document.body.innerHTML = SPLASH_HTML;
  });
  afterEach(() => {
    surface?.dispose();
    surface = undefined;
    document.body.innerHTML = '';
  });

  it('names the origin, offers a row per capability with Allow and Block, and resolves with every answer', async () => {
    surface = createFeedbackSurface(document);
    surface.bootCompleted();
    const answers = surface.requestConsent(request);
    await cardUp();
    expect(card()!.getAttribute('role')).toBe('dialog');
    expect(card()!.querySelector('[data-webverse-consent-origin]')!.textContent).toContain('https://worlds.example');
    expect(card()!.textContent).toContain('The Hall');
    expect(document.querySelectorAll('[data-webverse-consent-row]')).toHaveLength(2);
    // A visitor can click it: the card takes pointer events even though the surface does not.
    expect(getComputedStyle(card()!).pointerEvents).toBe('auto');

    (row('persistent-storage')!.querySelector('[data-webverse-consent-allow]') as HTMLButtonElement).click();
    expect(row('persistent-storage')).toBeNull();
    expect(row('position-reporting')).not.toBeNull();
    (row('position-reporting')!.querySelector('[data-webverse-consent-block]') as HTMLButtonElement).click();
    expect(card()).toBeNull();
    await expect(answers).resolves.toEqual({ 'persistent-storage': 'granted', 'position-reporting': 'denied' });
  });

  it('a second request while one is open replaces it, answering the first as denied', async () => {
    surface = createFeedbackSurface(document);
    const first = surface.requestConsent(request);
    const second = surface.requestConsent({ ...request, capabilities: ['position-reporting'] });
    await cardUp();
    await settled();
    expect(document.querySelectorAll('[data-webverse-consent]')).toHaveLength(1);
    expect(row('persistent-storage')).toBeNull();
    await expect(first).resolves.toEqual({ 'persistent-storage': 'denied', 'position-reporting': 'denied' });
    (row('position-reporting')!.querySelector('[data-webverse-consent-allow]') as HTMLButtonElement).click();
    await expect(second).resolves.toEqual({ 'position-reporting': 'granted' });
  });

  it('disposing answers what is still open as denied and removes the card', async () => {
    surface = createFeedbackSurface(document);
    const answers = surface.requestConsent(request);
    await cardUp();
    surface.dispose();
    surface = undefined;
    expect(card()).toBeNull();
    await expect(answers).resolves.toEqual({ 'persistent-storage': 'denied', 'position-reporting': 'denied' });
  });

  it('a new world load clears a card left open, as denied', async () => {
    surface = createFeedbackSurface(document);
    const answers = surface.requestConsent(request);
    surface.onLifecycle({ kind: 'load-started', url: 'https://elsewhere.example/w.veml' });
    expect(card()).toBeNull();
    await expect(answers).resolves.toEqual({ 'persistent-storage': 'denied', 'position-reporting': 'denied' });
    // The card's code, arriving after the question was settled, puts nothing up.
    await settled();
    expect(card()).toBeNull();
  });

  it('a question settled before its card could be drawn is never drawn: disposed at once', async () => {
    surface = createFeedbackSurface(document);
    const answers = surface.requestConsent(request);
    surface.dispose();
    surface = undefined;
    await expect(answers).resolves.toEqual({ 'persistent-storage': 'denied', 'position-reporting': 'denied' });
    await settled();
    expect(card()).toBeNull();
  });
});
