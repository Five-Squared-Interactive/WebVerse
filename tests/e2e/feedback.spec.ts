// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — the runtime feedback surface + runtime logger, live
// against the BUILT dist/ on the plain static server. Loads are driven via
// window.__webverse.loadWorld (the seam, independent of navigation); the surface
// only REACTS to session events, so these tests also prove it never
// intercepts the load flow. No pixel assertions (headless WebGL flakes) — the
// data-webverse-feedback-* attributes are the deterministic DOM surface.
import { expect, test, type Page } from '@playwright/test';
import { listWorldOrigins } from './support/worldOrigins';

const CONTAINER = '#webverse-feedback';
const STATE_ATTR = 'data-webverse-feedback-state';

/** A minimal valid primitive world used as the "fixed server" recovery body. */
const RECOVERED_WORLD = `<?xml version="1.0" encoding="utf-8"?>
<veml>
  <metadata><title>Recovered World</title></metadata>
  <environment>
    <background><color>#20242eff</color></background>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform">
        <position x="0" y="0" z="0"></position>
        <rotation x="0" y="0" z="0" w="1"></rotation>
        <scale x="20" y="1" z="20"></scale>
      </transform>
      <color>#3a5f3aff</color>
    </entity>
  </environment>
</veml>`;

async function bootReady(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

/** Fire loadWorld WITHOUT awaiting its promise (the overlay is mid-flight UI). */
async function startLoad(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => {
    void window.__webverse!.loadWorld(u);
  }, url);
}

// ---------------------------------------------------------------------------
// (a) Instant inline splash, then runtime takeover of the SAME container.
// ---------------------------------------------------------------------------

test('AC1: the splash is present in the raw served HTML, before any JS', async ({ page }) => {
  const res = await page.request.get('/');
  const html = await res.text();
  // The container + its splash state are server-delivered markup...
  expect(html).toContain(`id="webverse-feedback"`);
  expect(html).toContain(`${STATE_ATTR}="splash"`);
  // ...and its critical CSS is inline in the same document (paints with zero
  // JS — no blank-white gap on the self-boot path).
  expect(html).toContain('#webverse-feedback {');
  expect(html).toContain('webverse-feedback-spin');
  // Nothing can block the splash paint: the built entry is a `type="module"`
  // script (deferred — it executes only after the document parses, wherever
  // Vite hoists the tag), and no classic BLOCKING script may exist in the
  // served bytes. The JS-disabled test below proves the paint behaviorally.
  expect(html).toContain('<script');
  expect(html).not.toMatch(/<script(?![^>]*type="module")/);
});

test.describe('AC1: splash without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the splash renders with JS disabled (nothing to boot, still no blank page)', async ({
    page,
  }) => {
    await page.goto('/');
    const splash = page.locator(CONTAINER);
    await expect(splash).toBeVisible();
    await expect(splash).toHaveAttribute(STATE_ATTR, 'splash');
    await expect(splash).toContainText('Loading');
  });
});

test('AC1: the runtime takes over the same container and dismisses the splash on boot', async ({
  page,
}) => {
  await bootReady(page);
  // Same single node — adopted, not duplicated.
  await expect(page.locator(CONTAINER)).toHaveCount(1);
  // Boot complete, no world requested → splash dismissed.
  await expect(page.locator(CONTAINER)).toHaveAttribute(STATE_ATTR, 'hidden');
});

// ---------------------------------------------------------------------------
// (b) Loading overlay: title + per-asset progress, auto-dismiss on enter.
// ---------------------------------------------------------------------------

test('AC2: loading a multi-asset world shows the overlay with per-asset rows, then auto-dismisses on enter', async ({
  page,
}) => {
  await bootReady(page);
  // Hold the glb responses open so the loading state is observable
  // deterministically (no sleep-racing the overlay).
  await page.route('**/assets/*.glb', async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    await route.continue();
  });

  await startLoad(page, '/fixtures/feedback-multi-asset.veml');

  const container = page.locator(CONTAINER);
  await expect(container).toHaveAttribute(STATE_ATTR, 'loading');
  // The world TITLE (from document-parsed) — not just the URL basename.
  await expect(container.locator('[data-webverse-feedback-title]')).toContainText(
    'Feedback Multi Asset',
  );
  // Per-asset rows: both glbs ride the asset progress events.
  await expect(container.locator('[data-webverse-feedback-asset]')).toHaveCount(2);
  await expect(
    container.locator('[data-webverse-feedback-asset*="box.glb"]'),
  ).toContainText('box.glb');
  await expect(
    container.locator('[data-webverse-feedback-asset*="golden-materials.glb"]'),
  ).toContainText('golden-materials.glb');

  // Auto-dismiss on world-enter — the load itself was never intercepted.
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
  await expect(container).toHaveAttribute(STATE_ATTR, 'hidden');
  const registryCount = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(registryCount).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------
// (c) Hard failures: error card + hint + reload; CORS hint text.
// ---------------------------------------------------------------------------

test('AC3: a parse-failure world converts the overlay to an error card, and Reload recovers', async ({
  page,
}) => {
  await bootReady(page);
  await startLoad(page, '/fixtures/malformed.veml');

  const container = page.locator(CONTAINER);
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');
  // Non-technical reason + the accessibility contract.
  await expect(container.locator('[data-webverse-feedback-error-reason]')).toContainText(
    "This world's file is damaged.",
  );
  await expect(container).toHaveAttribute('role', 'alert');
  const reload = container.locator('[data-webverse-feedback-reload]');
  await expect(reload).toBeVisible();

  // "The server got fixed": the same URL now returns a valid world; the
  // keyboard-reachable Reload button retries it and the world enters.
  await page.route('**/fixtures/malformed.veml', (route) =>
    route.fulfill({ status: 200, contentType: 'application/xml', body: RECOVERED_WORLD }),
  );
  await reload.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
  await expect(container).toHaveAttribute(STATE_ATTR, 'hidden');
});

test('a world on an origin the page does not list is refused: the card names the address, and nothing is asked of it', async ({
  page,
}) => {
  await bootReady(page);
  const asked: string[] = [];
  await page.route('http://unlisted.example/**', (route) => {
    asked.push(route.request().url());
    return route.abort('failed');
  });
  await startLoad(page, 'http://unlisted.example/world.veml');

  const container = page.locator(CONTAINER);
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');
  await expect(container.locator('[data-webverse-feedback-error-reason]')).toContainText(
    "doesn't open worlds",
  );
  await expect(container.locator('[data-webverse-feedback-error-hint]')).toContainText(
    'http://unlisted.example/world.veml',
  );
  expect(asked).toEqual([]);
});

test('AC3: a CROSS-ORIGIN network failure shows the CORS hint; same-origin and HTTP failures do not', async ({
  page,
  baseURL,
}) => {
  // A page opens worlds only from the origins it lists, so the other origin
  // is listed here: this test is about a listed world that cannot be reached.
  const client = new URL('/', baseURL);
  await listWorldOrigins(page, client.href, [client.origin, 'http://cross-origin.example']);
  await bootReady(page);
  // Abort = the fetch rejects before a response exists — exactly the code
  // path a missing-CORS-headers cross-origin load takes (phase: network).
  // The target is on ANOTHER ORIGIN, so the CORS hint is warranted.
  await page.route('http://cross-origin.example/**', (route) => route.abort('failed'));
  await startLoad(page, 'http://cross-origin.example/cors-world.veml');

  const container = page.locator(CONTAINER);
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');
  await expect(container.locator('[data-webverse-feedback-error-hint]')).toContainText(
    'cross-origin access',
  );

  // Origin-honesty: the SAME network-phase failure
  // against a SAME-ORIGIN target can never be CORS — generic unreachable
  // copy, zero CORS wording (a server-down/offline user must not be sent
  // chasing CORS configuration).
  await page.route('**/offline-world.veml', (route) => route.abort('failed'));
  await startLoad(page, '/offline-world.veml');
  await expect(container.locator('[data-webverse-feedback-error-hint]')).toContainText(
    "didn't respond",
  );
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');
  await expect(container.locator('[data-webverse-feedback-error-hint]')).not.toContainText(
    'cross-origin',
  );

  // Anti-tautology: an HTTP 404 (phase: http) must NOT show the CORS hint.
  await startLoad(page, '/fixtures/does-not-exist.veml');
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');
  await expect(container.locator('[data-webverse-feedback-error-reason]')).toContainText(
    "couldn't be found",
  );
  await expect(container.locator('[data-webverse-feedback-error-hint]')).not.toContainText(
    'cross-origin',
  );
});

// ---------------------------------------------------------------------------
// (d) Soft degradation: non-blocking dismissible toast, world renders.
// ---------------------------------------------------------------------------

test('AC4: capability gaps surface as a dismissible toast while the world renders', async ({
  page,
}) => {
  await bootReady(page);
  await startLoad(page, '/fixtures/capability-degradation.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  // NON-BLOCKING: the world entered; the overlay is gone, NOT an error card.
  await expect(page.locator(CONTAINER)).toHaveAttribute(STATE_ATTR, 'hidden');
  const state = await page.evaluate(() => ({
    loaded: window.__webverse!.worldState.loaded,
    degraded: window.__webverse!.worldState.capabilities.degradedCount,
    meshCount: window.__webverse!.meshCount,
  }));
  expect(state.loaded).toBe(true);
  expect(state.degraded).toBeGreaterThan(0);
  expect(state.meshCount).toBeGreaterThan(0); // the floor + cube built

  const toast = page.locator('[data-webverse-feedback-toast]');
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("this browser doesn't support yet");
  await expect(toast).toContainText('terrain×2');
  await expect(toast).toHaveAttribute('role', 'status');

  // Keyboard-dismissible (accessibility): focus the button, press Enter.
  const dismiss = toast.locator('[data-webverse-feedback-toast-dismiss]');
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-webverse-feedback-toast]')).toHaveCount(0);

  // Still rendering after dismissal.
  const ready = await page.evaluate(() => window.__webverse?.ready);
  expect(ready).toBe(true);
});

// ---------------------------------------------------------------------------
// (e) The runtime logger: log=debug full trace; quiet by default.
// ---------------------------------------------------------------------------

test('AC5: log=debug prints the full load trace (fetch → parse → assets → enter)', async ({
  page,
}) => {
  const consoleLines: string[] = [];
  page.on('console', (msg) => consoleLines.push(msg.text()));

  await page.goto('/?log=debug');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/feedback-multi-asset.veml'));
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  const trace = consoleLines.filter((l) => l.startsWith('[webverse] load:'));
  expect(trace.some((l) => l.includes('fetching /fixtures/feedback-multi-asset.veml'))).toBe(true);
  expect(trace.some((l) => l.includes("parsed 'Feedback Multi Asset'"))).toBe(true);
  expect(trace.some((l) => l.includes('asset started') && l.includes('box.glb'))).toBe(true);
  expect(trace.some((l) => l.includes('asset completed'))).toBe(true);
  expect(trace.some((l) => l.includes('entered /fixtures/feedback-multi-asset.veml'))).toBe(true);
  // The engine-boot CONTRACT line still prints with the logger active.
  expect(consoleLines.some((l) => /^\[webverse\] engine: (webgpu|webgl2)$/.test(l))).toBe(true);
});

test('AC5: the logger is quiet by default — no load-trace lines, boot line intact', async ({
  page,
}) => {
  const consoleLines: string[] = [];
  page.on('console', (msg) => consoleLines.push(msg.text()));

  await bootReady(page);
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/feedback-multi-asset.veml'));
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  // The quiet direction is the real guard (anti-tautology).
  expect(consoleLines.filter((l) => l.startsWith('[webverse] load:'))).toEqual([]);
  // The engine-boot contract line is deliberately OUTSIDE the level gate.
  expect(consoleLines.some((l) => /^\[webverse\] engine: (webgpu|webgl2)$/.test(l))).toBe(true);
});
