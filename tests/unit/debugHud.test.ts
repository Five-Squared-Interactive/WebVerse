// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit: debug HUD overlay (plain-object DOM doubles, node env —
// the touchInput.test.ts harness pattern; no jsdom). Behavior-asserting:
// samples are fed through getSample and the RENDERED text/attributes are
// asserted; the fake timer seam proves live updating and full disposal.
import { describe, expect, it } from 'vitest';
import {
  createDebugHud,
  formatBytes,
  formatHeapMB,
  formatLimitLine,
  HUD_CLAMP_BANNER,
  HUD_CLAMP_BANNER_DEVICE,
  HUD_CLAMP_MARKER,
  HUD_CLAMP_MARKER_DEVICE,
  HUD_UPDATE_INTERVAL_MS,
  RESIDENT_MEMORY_BUDGET_MB,
  type HudElement,
  type HudSample,
} from '../../src/debug/debugHud';
import { resolveDeviceCaps } from '../../src/engine/deviceCaps';

interface FakeElement extends HudElement {
  attrs: Record<string, string>;
  children: FakeElement[];
  removed: boolean;
}

function makeElement(): FakeElement {
  const el: FakeElement = {
    attrs: {},
    children: [],
    removed: false,
    style: { cssText: '' },
    textContent: null,
    setAttribute(name: string, value: string) {
      el.attrs[name] = value;
    },
    appendChild(child) {
      el.children.push(child as FakeElement);
      return child;
    },
    remove() {
      el.removed = true;
    },
  };
  return el;
}

function makeHarness(sampleRef: { current: HudSample }): {
  host: {
    createElement: () => FakeElement;
    body: { appendChild(child: FakeElement): unknown };
  };
  bodyChildren: FakeElement[];
  timers: { active: number; fire(): void };
  getSampleCalls: () => number;
  create: () => ReturnType<typeof createDebugHud>;
} {
  const bodyChildren: FakeElement[] = [];
  const host = {
    createElement: () => makeElement(),
    body: {
      appendChild(child: FakeElement) {
        bodyChildren.push(child);
        return child;
      },
    },
  };
  let tick: (() => void) | undefined;
  const timers = {
    active: 0,
    fire() {
      tick?.();
    },
  };
  let calls = 0;
  const getSample = (): HudSample => {
    calls += 1;
    return sampleRef.current;
  };
  return {
    host,
    bodyChildren,
    timers,
    getSampleCalls: () => calls,
    create: () =>
      createDebugHud(host, getSample, {
        setIntervalFn: (handler) => {
          timers.active += 1;
          tick = handler;
          return 'handle';
        },
        clearIntervalFn: () => {
          timers.active -= 1;
          tick = undefined;
        },
      }),
  };
}

function container(bodyChildren: FakeElement[]): FakeElement {
  expect(bodyChildren).toHaveLength(1);
  return bodyChildren[0]!;
}

function lineText(root: FakeElement, attr: string, value: string): string | null {
  const el = root.children.find((c) => c.attrs[attr] === value);
  expect(el).toBeDefined();
  return el!.textContent;
}

const ROOMY: HudSample = {
  fps: 60,
  heapUsedBytes: 123_400_000,
  engineKind: 'webgl2',
  caps: resolveDeviceCaps({
    maxTextureDimension2D: 16_384,
    maxBufferSize: 4_294_967_296,
    maxUniformBufferBindingSize: 1_048_576,
    maxStorageBufferBindingSize: 4_294_967_296,
  }),
  extraDisplayLimits: { maxRenderTextureSize: 16_384 },
};

const CLAMPED: HudSample = {
  fps: 30.25,
  heapUsedBytes: null,
  engineKind: 'webgpu',
  caps: resolveDeviceCaps({ maxTextureDimension2D: 2_048 }),
};

describe('createDebugHud', () => {
  it('appends an aria-hidden pointer-inert container with the hud data attribute', () => {
    const h = makeHarness({ current: ROOMY });
    h.create();
    const root = container(h.bodyChildren);
    expect(root.attrs['data-webverse-hud']).toBe('1');
    expect(root.attrs['aria-hidden']).toBe('true');
    expect(root.style.cssText).toContain('pointer-events:none');
    expect(root.style.cssText).toContain('position:fixed');
  });

  it('renders engine, fps, heap-vs-budget, limit and extra lines from the sample', () => {
    const h = makeHarness({ current: ROOMY });
    h.create();
    const root = container(h.bodyChildren);
    expect(lineText(root, 'data-webverse-hud-line', 'engine')).toBe('engine webgl2');
    expect(lineText(root, 'data-webverse-hud-line', 'fps')).toBe('fps 60.0');
    expect(lineText(root, 'data-webverse-hud-line', 'heap')).toBe(
      `heap 123.4 / ${RESIDENT_MEMORY_BUDGET_MB} MB`,
    );
    // Roomy device: configured ceilings honored, no clamp marker anywhere.
    expect(lineText(root, 'data-webverse-hud-limit', 'maxTextureDimension2D')).toBe(
      'maxTextureDimension2D actual 16384 eff 16384',
    );
    expect(lineText(root, 'data-webverse-hud-limit', 'maxBufferSize')).toBe(
      'maxBufferSize actual 4096 MiB eff 512 MiB',
    );
    expect(lineText(root, 'data-webverse-hud-extra', 'maxRenderTextureSize')).toBe(
      'maxRenderTextureSize 16384',
    );
    expect(root.attrs['data-webverse-hud-clamped']).toBe('false');
    expect(lineText(root, 'data-webverse-hud-line', 'banner')).toBe('');
  });

  it('unknown heap renders n/a and never throws (non-Chromium path)', () => {
    const h = makeHarness({ current: CLAMPED });
    h.create();
    const root = container(h.bodyChildren);
    expect(lineText(root, 'data-webverse-hud-line', 'heap')).toBe(
      `heap n/a / ${RESIDENT_MEMORY_BUDGET_MB} MB`,
    );
  });

  it('clamped caps raise the banner, the flag attribute, and per-line markers; absent actuals render n/a', () => {
    const h = makeHarness({ current: CLAMPED });
    h.create();
    const root = container(h.bodyChildren);
    expect(root.attrs['data-webverse-hud-clamped']).toBe('true');
    expect(lineText(root, 'data-webverse-hud-line', 'banner')).toBe(HUD_CLAMP_BANNER);
    // Sub-floor actual clamps to the floor, marked.
    expect(lineText(root, 'data-webverse-hud-limit', 'maxTextureDimension2D')).toBe(
      `maxTextureDimension2D actual 2048 eff 8192 ${HUD_CLAMP_MARKER}`,
    );
    // Absent key (WebGL2 buffer caps): n/a actual, floor effective, no marker.
    expect(lineText(root, 'data-webverse-hud-limit', 'maxBufferSize')).toBe(
      'maxBufferSize actual n/a eff 256 MiB',
    );
  });

  it('a device between floor and configured gets the DEVICE banner/marker, never the floor ones (review finding)', () => {
    // 12000 sits between the 8192 floor and the 16384 ceiling: effective =
    // actual, so claiming "CLAMPED TO PORTABLE FLOOR" would be false — the
    // SwiftShader/headless shape that motivated the two-state wording.
    const mid: HudSample = {
      fps: 60,
      heapUsedBytes: null,
      engineKind: 'webgl2',
      caps: resolveDeviceCaps({ maxTextureDimension2D: 12_000 }),
    };
    const h = makeHarness({ current: mid });
    h.create();
    const root = container(h.bodyChildren);
    expect(root.attrs['data-webverse-hud-clamped']).toBe('true');
    expect(lineText(root, 'data-webverse-hud-line', 'banner')).toBe(
      HUD_CLAMP_BANNER_DEVICE,
    );
    expect(lineText(root, 'data-webverse-hud-limit', 'maxTextureDimension2D')).toBe(
      `maxTextureDimension2D actual 12000 eff 12000 ${HUD_CLAMP_MARKER_DEVICE}`,
    );
  });

  it('updates live: each interval tick re-reads getSample, rewrites text, increments the updates attribute', () => {
    const sampleRef = { current: ROOMY };
    const h = makeHarness(sampleRef);
    h.create();
    const root = container(h.bodyChildren);
    const callsAfterCreate = h.getSampleCalls();
    expect(root.attrs['data-webverse-hud-updates']).toBe('1'); // first paint

    sampleRef.current = { ...ROOMY, fps: 42.06, heapUsedBytes: 200_000_000 };
    h.timers.fire();
    expect(h.getSampleCalls()).toBe(callsAfterCreate + 1);
    expect(root.attrs['data-webverse-hud-updates']).toBe('2');
    expect(lineText(root, 'data-webverse-hud-line', 'fps')).toBe('fps 42.1');
    expect(lineText(root, 'data-webverse-hud-line', 'heap')).toBe(
      `heap 200.0 / ${RESIDENT_MEMORY_BUDGET_MB} MB`,
    );

    h.timers.fire();
    expect(root.attrs['data-webverse-hud-updates']).toBe('3');
  });

  it('a clamp state change mid-session is reflected on the next tick (flag both ways)', () => {
    const sampleRef = { current: ROOMY };
    const h = makeHarness(sampleRef);
    h.create();
    const root = container(h.bodyChildren);
    expect(root.attrs['data-webverse-hud-clamped']).toBe('false');
    sampleRef.current = { ...ROOMY, caps: CLAMPED.caps };
    h.timers.fire();
    expect(root.attrs['data-webverse-hud-clamped']).toBe('true');
    expect(lineText(root, 'data-webverse-hud-line', 'banner')).toBe(HUD_CLAMP_BANNER);
  });

  it('Story 2.5: no capability report renders "capabilities OK" and zero degraded/unknown', () => {
    const h = makeHarness({ current: ROOMY }); // ROOMY has no capabilities field
    h.create();
    const root = container(h.bodyChildren);
    expect(lineText(root, 'data-webverse-hud-line', 'capabilities')).toBe('capabilities OK');
    expect(root.attrs['data-webverse-hud-degraded']).toBe('0');
    expect(root.attrs['data-webverse-hud-unknown']).toBe('0');
  });

  it('Story 2.5: a capability report lists every degraded feature and sets the count attributes', () => {
    const sampleRef = {
      current: {
        ...ROOMY,
        capabilities: {
          gaps: [
            { feature: 'terrain', kind: 'degraded' as const, count: 2, tags: ['a', 'b'], reason: 'r' },
            { feature: 'water', kind: 'degraded' as const, count: 1, tags: ['w'], reason: 'r' },
            { feature: 'hologram', kind: 'unknown' as const, count: 1, tags: ['h'], reason: 'r' },
          ],
          degradedCount: 3,
          unknownCount: 1,
        },
      },
    };
    const h = makeHarness(sampleRef);
    h.create();
    const root = container(h.bodyChildren);
    const text = lineText(root, 'data-webverse-hud-line', 'capabilities')!;
    expect(text).toContain('terrain×2');
    expect(text).toContain('water×1');
    expect(text).toContain('hologram×1');
    expect(root.attrs['data-webverse-hud-degraded']).toBe('3');
    expect(root.attrs['data-webverse-hud-unknown']).toBe('1');
  });

  it('dispose clears the interval, removes the container, and is idempotent', () => {
    const h = makeHarness({ current: ROOMY });
    const hud = h.create();
    const root = container(h.bodyChildren);
    expect(h.timers.active).toBe(1);
    hud.dispose();
    expect(h.timers.active).toBe(0);
    expect(root.removed).toBe(true);
    hud.dispose(); // double-dispose safe
    expect(h.timers.active).toBe(0);
  });

  it('formatting helpers: MiB/KiB trims whole values, keeps one decimal otherwise; heap MB one decimal', () => {
    expect(formatBytes(268_435_456)).toBe('256 MiB');
    expect(formatBytes(33_554_432)).toBe('32 MiB');
    expect(formatBytes(300_000_000)).toBe('286.1 MiB');
    expect(formatBytes(65_536)).toBe('64 KiB');
    expect(formatBytes(16_384)).toBe('16 KiB');
    expect(formatHeapMB(null)).toBe('n/a');
    expect(formatHeapMB(123_456_789)).toBe('123.5');
    expect(HUD_UPDATE_INTERVAL_MS).toBe(250);
    // Line formatter is what every limit line above went through; pin the
    // clamp-marker contract directly too.
    expect(
      formatLimitLine('maxUniformBufferBindingSize', {
        actual: 16_384,
        actualKnown: true,
        configured: 262_144,
        floor: 65_536,
        effective: 65_536,
        clamped: true,
        belowFloor: true,
      }),
    ).toBe(`maxUniformBufferBindingSize actual 16 KiB eff 64 KiB ${HUD_CLAMP_MARKER}`);
    // The benign state renders the DEVICE marker, not the floor one (review
    // finding: "CLAMPED→floor" was rendered when effective was NOT the floor).
    expect(
      formatLimitLine('maxUniformBufferBindingSize', {
        actual: 131_072,
        actualKnown: true,
        configured: 262_144,
        floor: 65_536,
        effective: 131_072,
        clamped: true,
        belowFloor: false,
      }),
    ).toBe(
      `maxUniformBufferBindingSize actual 128 KiB eff 128 KiB ${HUD_CLAMP_MARKER_DEVICE}`,
    );
  });
});
