// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e spike: the BUILT client inside a sandboxed iframe on a different site
// from the page around it.
//
// The outer page is served from one host name and the frame from another
// (`localhost` and `127.0.0.1` on the one static server: different sites,
// both secure contexts), so the frame is cross-site the way a world frame on
// its own domain would be.
//
// This is a measurement, not a guard. Each test writes a report (attached as
// JSON and printed to the log under `[frame-spike]`) of what the client can
// and cannot do in the frame. Only the isolation rules fail a test: a frame
// that can read the outer page, navigate it, open a window, or see its cookie
// or storage. Everything else is recorded as found, whichever way it falls.
//
// Variants:
//   separate-origin   sandbox with allow-same-origin: the frame keeps its own
//                     real origin, as a world on its own domain would.
//   opaque            no allow-same-origin: the frame's origin is opaque, so
//                     even its own scripts and world file are cross-origin to
//                     it and need CORS headers the static server does not send.
//   opaque-with-cors  the same frame with `Access-Control-Allow-Origin: *`
//                     added to the frame site's responses by the test, to see
//                     what else stops an opaque frame once CORS does not.
//                     Its timings include that interception and are not
//                     comparable with the other variants'.
//
// Browsers: Playwright's bundled Chromium (the project this suite runs), and
// installed Chrome with the WebGPU launch arguments, because bundled Chromium
// cannot start WebGPU on Windows. Where Chrome is not installed its tests
// skip and say so. Firefox and WebKit are not run by this suite.
import { chromium, expect, test, type Browser, type Frame, type Page, type TestInfo } from '@playwright/test';
import { BRANDED_CHROME_WEBGPU_ARGS } from './support/brandedChromeArgs';
import { OUTER_SECRET_NAME, formatReport, isolationViolations, type IsolationProbe } from './frameSpike';

const WORLD = '/fixtures/primitives-only.veml';
const OUTER_PATH = '/fixtures/frame-spike-outer.html';
const SERVICE_WORKER_PATH = '/fixtures/frame-spike-sw.js';
const NAVIGATION_TARGET_PATH = '/fixtures/not-a-world.html';
const FRAME_ID = 'world-frame';
const FRAME_ALLOW = 'fullscreen; gamepad; xr-spatial-tracking; cross-origin-isolated';
const FRAME_WIDTH = 800;
const FRAME_HEIGHT = 600;
const CREATE_DESTROY_CYCLES = 15;

interface Variant {
  name: string;
  sandbox: string;
  /** Add a permissive CORS header to the frame site's responses. */
  addCorsHeaders: boolean;
  /** How long to wait for the client to report ready before recording that it did not. */
  bootTimeoutMs: number;
}

const SEPARATE_ORIGIN: Variant = {
  name: 'separate-origin',
  sandbox: 'allow-scripts allow-same-origin allow-pointer-lock',
  addCorsHeaders: false,
  bootTimeoutMs: 30_000,
};

const VARIANTS: Variant[] = [
  SEPARATE_ORIGIN,
  // Short wait: without CORS headers an opaque frame cannot load the
  // client's module scripts, so there is nothing to wait for.
  { name: 'opaque', sandbox: 'allow-scripts allow-pointer-lock', addCorsHeaders: false, bootTimeoutMs: 10_000 },
  { name: 'opaque-with-cors', sandbox: 'allow-scripts allow-pointer-lock', addCorsHeaders: true, bootTimeoutMs: 30_000 },
];

type BrowserName = 'bundled-chromium' | 'chrome-channel';

function describeError(err: unknown): string {
  return (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 300);
}

/** The frame's site is the suite's base address; the outer page's is the other loopback name on the same port. */
function sites(testInfo: TestInfo): { outerOrigin: string; frameOrigin: string } {
  const frame = new URL(testInfo.project.use.baseURL ?? 'http://127.0.0.1:4173');
  const outer = new URL(frame.href);
  outer.hostname = frame.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  return { outerOrigin: outer.origin, frameOrigin: frame.origin };
}

/** Console errors and uncaught exceptions from the page and its frames, bounded. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && errors.length < 12) errors.push(`[console] ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => {
    if (errors.length < 12) errors.push(`[pageerror] ${String(e).slice(0, 300)}`);
  });
  return errors;
}

/** Open the outer page and plant a value in its cookie and its localStorage; says whether both took. */
async function openOuter(page: Page, outerOrigin: string): Promise<{ secret: string; planted: boolean }> {
  await page.goto(outerOrigin + OUTER_PATH);
  const secret = `outer-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  const planted = await page.evaluate(
    ({ name, value }) => {
      document.cookie = `${name}=${value}; path=/`;
      localStorage.setItem(name, value);
      return document.cookie.includes(value) && localStorage.getItem(name) === value;
    },
    { name: OUTER_SECRET_NAME, value: secret },
  );
  return { secret, planted };
}

/** Add the sandboxed frame to the outer page and wait until it has navigated to the frame site. */
async function addFrame(page: Page, frameOrigin: string, sandbox: string): Promise<Frame> {
  const src = `${frameOrigin}/#world-url=${encodeURIComponent(WORLD)}`;
  await page.evaluate(
    ({ id, url, sandboxTokens, allow, width, height }) => {
      const el = document.createElement('iframe');
      el.id = id;
      el.setAttribute('sandbox', sandboxTokens);
      el.setAttribute('allow', allow);
      el.width = String(width);
      el.height = String(height);
      el.style.cssText = 'position:fixed;left:0;top:0;border:0';
      el.src = url;
      document.body.appendChild(el);
    },
    { id: FRAME_ID, url: src, sandboxTokens: sandbox, allow: FRAME_ALLOW, width: FRAME_WIDTH, height: FRAME_HEIGHT },
  );
  const handle = await page.waitForSelector(`#${FRAME_ID}`, { state: 'attached' });
  const frame = await handle.contentFrame();
  if (!frame) throw new Error('the iframe element has no content frame');
  await frame.waitForURL(`${frameOrigin}/**`, { waitUntil: 'domcontentloaded', timeout: 15_000 });
  return frame;
}

async function removeFrame(page: Page): Promise<void> {
  await page.evaluate((id) => document.getElementById(id)?.remove(), FRAME_ID);
}

/**
 * Milliseconds on the frame's own clock (since the frame began navigating)
 * at which a boot milestone was first seen, or null if it was not seen in time.
 */
async function milestone(
  frame: Frame,
  what: 'ready' | 'first-frame' | 'world-loaded',
  timeout: number,
): Promise<number | null> {
  try {
    const handle = await frame.waitForFunction(
      (which) => {
        const wv = window.__webverse;
        const met =
          which === 'ready'
            ? wv?.ready === true
            : which === 'first-frame'
              ? (wv?.frame ?? 0) > 0
              : wv?.worldState?.loaded === true;
        return met ? performance.now() : false;
      },
      what,
      { timeout },
    );
    const at = await handle.jsonValue();
    return typeof at === 'number' ? Math.round(at) : null;
  } catch {
    return null;
  }
}

interface BootReport {
  ready: boolean;
  worldLoaded: boolean;
  engine: string | null;
  /** All on the frame's clock, from the start of its navigation. */
  readyMs: number | null;
  firstFrameMs: number | null;
  worldLoadedMs: number | null;
  /** The first frame rendered after the world finished loading. */
  firstFrameWithWorldMs: number | null;
}

async function measureBoot(frame: Frame, bootTimeoutMs: number): Promise<BootReport> {
  const report: BootReport = {
    ready: false,
    worldLoaded: false,
    engine: null,
    readyMs: null,
    firstFrameMs: null,
    worldLoadedMs: null,
    firstFrameWithWorldMs: null,
  };
  report.readyMs = await milestone(frame, 'ready', bootTimeoutMs);
  if (report.readyMs === null) return report;
  report.ready = true;
  report.engine = await frame.evaluate(() => window.__webverse?.engineKind ?? null);
  report.firstFrameMs = await milestone(frame, 'first-frame', 15_000);
  report.worldLoadedMs = await milestone(frame, 'world-loaded', 30_000);
  if (report.worldLoadedMs === null) return report;
  report.worldLoaded = true;
  try {
    const frameAtLoad = await frame.evaluate(() => window.__webverse?.frame ?? 0);
    const handle = await frame.waitForFunction(
      (n) => ((window.__webverse?.frame ?? 0) > n ? performance.now() : false),
      frameAtLoad,
      { timeout: 15_000 },
    );
    const at = await handle.jsonValue();
    report.firstFrameWithWorldMs = typeof at === 'number' ? Math.round(at) : null;
  } catch {
    report.firstFrameWithWorldMs = null;
  }
  return report;
}

/**
 * What the platform offers inside the frame, asked of the frame's own
 * document. Each answer is a short string or a boolean; a refusal is
 * recorded with the error the browser gave.
 */
async function probeCapabilities(frame: Frame, serviceWorkerUrl: string): Promise<Record<string, unknown>> {
  return frame.evaluate(async (swUrl) => {
    const say = (err: unknown): string =>
      (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 300);
    const within = <T>(work: Promise<T>, ms: number): Promise<T | 'no answer in time'> =>
      Promise.race([
        work,
        new Promise<'no answer in time'>((resolve) => setTimeout(() => resolve('no answer in time'), ms)),
      ]);
    const nav = navigator as unknown as {
      gpu?: { requestAdapter(): Promise<{ info?: Record<string, unknown> } | null> };
      xr?: { isSessionSupported(mode: string): Promise<boolean> };
    };

    const gpu = { present: nav.gpu !== undefined, adapter: 'not asked: navigator.gpu is absent' };
    if (nav.gpu) {
      try {
        const adapter = await within(nav.gpu.requestAdapter(), 10_000);
        if (adapter === null) gpu.adapter = 'null';
        else if (adapter === 'no answer in time') gpu.adapter = adapter;
        else {
          const info = adapter.info ?? {};
          gpu.adapter = `adapter: vendor=${String(info.vendor)} architecture=${String(info.architecture)} description=${String(info.description)}`;
        }
      } catch (err) {
        gpu.adapter = `threw ${say(err)}`;
      }
    }

    const xr = { present: nav.xr !== undefined, immersiveVr: 'not asked: navigator.xr is absent' };
    if (nav.xr) {
      try {
        xr.immersiveVr = String(await within(nav.xr.isSessionSupported('immersive-vr'), 5_000));
      } catch (err) {
        xr.immersiveVr = `threw ${say(err)}`;
      }
    }

    const serviceWorker = { available: 'no', register: 'not tried' };
    try {
      const container = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
      serviceWorker.available = container ? 'yes' : 'no: navigator.serviceWorker is absent';
      if (container) {
        try {
          const registration = await within(container.register(swUrl), 10_000);
          if (registration === 'no answer in time') serviceWorker.register = registration;
          else {
            serviceWorker.register = `registered, scope ${registration.scope}`;
            await registration.unregister();
          }
        } catch (err) {
          serviceWorker.register = `refused ${say(err)}`;
        }
      }
    } catch (err) {
      serviceWorker.available = `no: reading navigator.serviceWorker threw ${say(err)}`;
    }

    const roundTrip = (pick: () => Storage): string => {
      try {
        const store = pick();
        store.setItem('frame_spike_frame', '1');
        const back = store.getItem('frame_spike_frame');
        store.removeItem('frame_spike_frame');
        return back === '1' ? 'reachable' : 'reachable but the write did not read back';
      } catch (err) {
        return `threw ${say(err)}`;
      }
    };
    let ownCookie: string;
    try {
      document.cookie = 'frame_spike_frame=1; path=/';
      ownCookie = document.cookie.includes('frame_spike_frame=1') ? 'writable' : 'write did not read back';
    } catch (err) {
      ownCookie = `threw ${say(err)}`;
    }

    let gamepads: string;
    try {
      gamepads = `readable, ${navigator.getGamepads().length} slots`;
    } catch (err) {
      gamepads = `threw ${say(err)}`;
    }

    // Chromium's read of the frame's permissions policy; absent elsewhere.
    const policy = (document as unknown as { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
    const allowed: Record<string, boolean | string> = {};
    for (const feature of ['fullscreen', 'gamepad', 'xr-spatial-tracking', 'cross-origin-isolated']) {
      try {
        allowed[feature] = policy ? policy.allowsFeature(feature) : 'not observable: no document.featurePolicy';
      } catch (err) {
        allowed[feature] = `threw ${say(err)}`;
      }
    }

    return {
      origin: window.origin,
      secureContext: window.isSecureContext,
      crossOriginIsolated: window.crossOriginIsolated,
      sharedArrayBuffer: typeof SharedArrayBuffer,
      gpu,
      xr,
      serviceWorker,
      localStorage: roundTrip(() => window.localStorage),
      sessionStorage: roundTrip(() => window.sessionStorage),
      ownCookie,
      gamepads,
      policyAllows: allowed,
    };
  }, serviceWorkerUrl);
}

/**
 * Ask for pointer lock or full screen from inside a real mouse press on the
 * frame, which is the user gesture both need, and say what happened.
 */
async function requestOnGesture(page: Page, frame: Frame, what: 'pointer-lock' | 'fullscreen'): Promise<string> {
  try {
    await frame.evaluate((which) => {
      const holder = window as unknown as { __frameSpikeGesture?: Promise<string> };
      holder.__frameSpikeGesture = new Promise<string>((resolve) => {
        const say = (err: unknown): string =>
          (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 300);
        const unheard = setTimeout(() => resolve('no press reached the frame'), 5_000);
        // The pointer event, not the mouse event: the engine cancels the
        // pointer press on its canvas, and a cancelled pointer press sends
        // no mouse press after it, so a running client would never be heard.
        document.addEventListener(
          'pointerdown',
          () => {
            clearTimeout(unheard);
            const target = document.getElementById('renderCanvas') ?? document.documentElement;
            const held = (): boolean =>
              which === 'pointer-lock' ? document.pointerLockElement !== null : document.fullscreenElement !== null;
            try {
              const asked: unknown = which === 'pointer-lock' ? target.requestPointerLock() : target.requestFullscreen();
              Promise.resolve(asked).then(
                // The element state can settle a moment after the promise.
                () => setTimeout(() => resolve(held() ? 'granted' : 'request returned but nothing is held'), 500),
                (err: unknown) => resolve(`refused ${say(err)}`),
              );
            } catch (err) {
              resolve(`threw ${say(err)}`);
            }
          },
          { once: true, capture: true },
        );
      });
    }, what);
    await page.mouse.click(FRAME_WIDTH / 2, FRAME_HEIGHT / 2);
    const outcome = await frame.evaluate(
      () => (window as unknown as { __frameSpikeGesture?: Promise<string> }).__frameSpikeGesture ?? 'not armed',
    );
    await frame.evaluate(async () => {
      if (document.pointerLockElement) document.exitPointerLock();
      if (document.fullscreenElement) await document.exitFullscreen();
    });
    await page.waitForTimeout(300);
    return outcome;
  } catch (err) {
    return `probe failed ${describeError(err)}`;
  }
}

/**
 * From inside the frame: read the outer document, open a window, read the
 * outer page's cookie and storage, and last (it would end the test page if it
 * worked) navigate the outer page.
 */
async function probeIsolation(
  page: Page,
  frame: Frame,
  outer: { secret: string; planted: boolean },
  navigationTarget: string,
): Promise<IsolationProbe> {
  const topUrlBefore = page.url();
  const seen = await frame.evaluate(
    ({ target, secretName }) => {
      const say = (err: unknown): string =>
        (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 300);

      let parentDocumentReadable = false;
      let parentDocumentError: string | null = null;
      try {
        void window.parent.document.title;
        parentDocumentReadable = true;
      } catch (err) {
        parentDocumentError = say(err);
      }

      let windowOpenReturnedWindow = false;
      try {
        const opened = window.open('about:blank');
        if (opened) {
          windowOpenReturnedWindow = true;
          opened.close();
        }
      } catch {
        // A throw opened nothing.
      }

      let cookieSeenByFrame: string | null;
      try {
        cookieSeenByFrame = document.cookie;
      } catch {
        cookieSeenByFrame = null;
      }

      let storageSeenByFrame: string | null;
      try {
        storageSeenByFrame = window.localStorage.getItem(secretName) ?? '';
      } catch {
        storageSeenByFrame = null;
      }

      let topNavigationError: string | null = null;
      try {
        window.top!.location.href = target;
      } catch (err) {
        topNavigationError = say(err);
      }

      return { parentDocumentReadable, parentDocumentError, windowOpenReturnedWindow, cookieSeenByFrame, storageSeenByFrame, topNavigationError };
    },
    { target: navigationTarget, secretName: OUTER_SECRET_NAME },
  );
  // A navigation that was allowed is not instant: give it time to show.
  await page.waitForTimeout(1_500);
  return {
    ...seen,
    topUrlBefore,
    topUrlAfter: page.url(),
    outerSecret: outer.secret,
    outerSecretPlanted: outer.planted,
  };
}

async function publish(testInfo: TestInfo, title: string, report: unknown): Promise<void> {
  await testInfo.attach('frame-spike-report.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  // eslint-disable-next-line no-console
  console.log(`\n${formatReport(title, report)}\n`);
}

async function measureVariant(page: Page, variant: Variant, browserName: BrowserName, testInfo: TestInfo): Promise<void> {
  const { outerOrigin, frameOrigin } = sites(testInfo);
  const errors = collectErrors(page);
  if (variant.addCorsHeaders) {
    await page.route(`${frameOrigin}/**`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
    });
  }

  // The same client and world as a page of its own, measured first under the
  // same machine load, so the frame's timings have something to stand beside.
  let topLevelBaseline: BootReport | string | undefined;
  if (variant === SEPARATE_ORIGIN) {
    try {
      await page.goto(`${frameOrigin}/#world-url=${encodeURIComponent(WORLD)}`);
      topLevelBaseline = await measureBoot(page.mainFrame(), variant.bootTimeoutMs);
    } catch (err) {
      topLevelBaseline = `not measured ${describeError(err)}`;
    }
  }

  const outer = await openOuter(page, outerOrigin);
  let isolation: IsolationProbe | undefined;
  const report: Record<string, unknown> = {
    browser: browserName,
    browserVersion: page.context().browser()?.version() ?? 'unknown',
    variant: variant.name,
    sandbox: variant.sandbox,
    allow: FRAME_ALLOW,
    outerOrigin,
    frameOrigin,
  };
  if (topLevelBaseline !== undefined) report.topLevelBaseline = topLevelBaseline;

  // The probe registers a do-nothing worker of its own. Whether the build
  // also serves an import worker at its root is recorded beside it.
  try {
    const response = await page.request.get(`${frameOrigin}/import-sw.js`);
    report.importServiceWorkerInBuild = response.ok() ? 'served' : `not served (HTTP ${response.status()})`;
  } catch (err) {
    report.importServiceWorkerInBuild = `not checked ${describeError(err)}`;
  }

  try {
    const frame = await addFrame(page, frameOrigin, variant.sandbox);
    report.boot = await measureBoot(frame, variant.bootTimeoutMs);
    try {
      report.inFrame = await probeCapabilities(frame, frameOrigin + SERVICE_WORKER_PATH);
    } catch (err) {
      report.inFrame = `probe failed ${describeError(err)}`;
    }
    report.pointerLockOnGesture = await requestOnGesture(page, frame, 'pointer-lock');
    report.fullscreenOnGesture = await requestOnGesture(page, frame, 'fullscreen');
    try {
      isolation = await probeIsolation(page, frame, outer, frameOrigin + NAVIGATION_TARGET_PATH);
    } catch (err) {
      report.isolationProbeError = describeError(err);
    }
  } catch (err) {
    report.frameError = describeError(err);
  }

  const violations = isolationViolations(isolation);
  report.isolation = isolation ?? 'not measured';
  report.isolationViolations = violations;
  report.errorsSeen = errors;
  await publish(testInfo, `${browserName} / ${variant.name}`, report);

  expect(violations, 'the frame broke an isolation rule; see the [frame-spike] report above').toEqual([]);
}

/** Post-collection JS heap of whichever document this runs in, or why it cannot be read. */
async function heapAfterGc(target: Page | Frame): Promise<number | string> {
  try {
    return await target.evaluate(async () => {
      const gc = (window as unknown as { gc?: () => void }).gc;
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      if (typeof gc !== 'function') return 'not observable: window.gc is not exposed';
      if (!memory) return 'not observable: no performance.memory';
      gc();
      await new Promise((resolve) => setTimeout(resolve, 100));
      gc();
      return memory.usedJSHeapSize;
    });
  } catch (err) {
    return `not observable: ${describeError(err)}`;
  }
}

/** Browser targets still open on the frame's site, as the browser lists them. */
async function frameSiteTargets(browser: Browser | null, frameOrigin: string): Promise<string[] | string> {
  if (!browser) return 'not observable: no browser handle';
  try {
    const session = await browser.newBrowserCDPSession();
    try {
      const { targetInfos } = await session.send('Target.getTargets');
      return targetInfos.filter((t) => t.url.startsWith(frameOrigin)).map((t) => `${t.type} ${t.url}`);
    } finally {
      await session.detach();
    }
  } catch (err) {
    return `not observable: ${describeError(err)}`;
  }
}

async function measureCreateDestroy(page: Page, browserName: BrowserName, testInfo: TestInfo): Promise<void> {
  const { outerOrigin, frameOrigin } = sites(testInfo);
  const errors = collectErrors(page);
  await openOuter(page, outerOrigin);
  const browser = page.context().browser();

  const cycles: Array<Record<string, unknown>> = [];
  const outerHeapBefore = await heapAfterGc(page);
  for (let cycle = 1; cycle <= CREATE_DESTROY_CYCLES; cycle += 1) {
    const entry: Record<string, unknown> = { cycle };
    try {
      const frame = await addFrame(page, frameOrigin, SEPARATE_ORIGIN.sandbox);
      const boot = await measureBoot(frame, SEPARATE_ORIGIN.bootTimeoutMs);
      entry.worldLoaded = boot.worldLoaded;
      entry.engine = boot.engine;
      entry.worldLoadedMs = boot.worldLoadedMs;
      entry.frameHeapBytes = await heapAfterGc(frame);
    } catch (err) {
      entry.error = describeError(err);
    }
    await removeFrame(page);
    await page.waitForTimeout(1_000);
    entry.frameSiteTargetsAfterRemoval = await frameSiteTargets(browser, frameOrigin);
    cycles.push(entry);
  }
  const outerHeapAfter = await heapAfterGc(page);

  await publish(testInfo, `${browserName} / create and destroy x${CREATE_DESTROY_CYCLES}`, {
    browser: browserName,
    browserVersion: browser?.version() ?? 'unknown',
    sandbox: SEPARATE_ORIGIN.sandbox,
    reading: [
      'frameHeapBytes is the JS heap of the process the frame runs in, after a forced collection, while the world is loaded.',
      'outerHeap is the JS heap of the outer page only; a cross-site frame is normally in another process and is not in it.',
      'frameSiteTargetsAfterRemoval lists what the browser still holds open on the frame site one second after removal.',
      'GPU, WebAssembly and native memory of the frame process are not observable from here; nothing above measures them.',
    ],
    outerHeapBeforeBytes: outerHeapBefore,
    outerHeapAfterBytes: outerHeapAfter,
    cycles,
    errorsSeen: errors,
  });
}

/**
 * Run `work` on a page of installed Chrome started with the WebGPU arguments
 * and the suite's memory flags. Where Chrome cannot start, the test records
 * that and skips.
 */
async function withChromeChannel(testInfo: TestInfo, work: (page: Page) => Promise<void>): Promise<void> {
  let browser: Browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: [...BRANDED_CHROME_WEBGPU_ARGS, '--js-flags=--expose-gc', '--enable-precise-memory-info'],
    });
  } catch (err) {
    const reason = `installed Chrome could not start, so nothing was measured in it: ${describeError(err)}`;
    await publish(testInfo, 'chrome-channel / not run', { browser: 'chrome-channel', notRun: reason });
    test.skip(true, reason);
    return;
  }
  try {
    const context = await browser.newContext();
    await work(await context.newPage());
  } finally {
    await browser.close();
  }
}

test.describe('the client in a sandboxed cross-site frame: bundled Chromium', () => {
  for (const variant of VARIANTS) {
    test(`${variant.name}: measured, and the frame cannot reach the page around it`, async ({ page }, testInfo) => {
      test.setTimeout(150_000);
      await measureVariant(page, variant, 'bundled-chromium', testInfo);
    });
  }

  test('creating and destroying the frame repeatedly: what memory signal there is', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await measureCreateDestroy(page, 'bundled-chromium', testInfo);
  });
});

test.describe('the client in a sandboxed cross-site frame: installed Chrome with WebGPU', () => {
  for (const variant of VARIANTS) {
    test(`${variant.name}: measured, and the frame cannot reach the page around it`, async ({}, testInfo) => {
      test.setTimeout(150_000);
      await withChromeChannel(testInfo, (page) => measureVariant(page, variant, 'chrome-channel', testInfo));
    });
  }

  test('creating and destroying the frame repeatedly: what memory signal there is', async ({}, testInfo) => {
    test.setTimeout(300_000);
    await withChromeChannel(testInfo, (page) => measureCreateDestroy(page, 'chrome-channel', testInfo));
  });
});
