// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — NFR3: adapter.limits queried at boot,
// buffers sized to the portable floor, mobile/Quest resident-memory budget
// surfaced in a debug HUD; the `?limits=low` override simulates a
// constrained device and the HUD flags the clamp.
//
// Clause-id note (NFR7): no conformance clauses are cited in THIS file. A
// browser debug HUD and WebGPU limit floors have no earlier reference
// behavior — the portable-floor values (WebGPU spec guaranteed minimums), the
// configured ceilings, the LOW_LIMITS_OVERRIDE constants, the 512 MB
// resident-memory budget, and the key-limit set are v4 BROWSER POLICY ("Query
// adapter.limits at boot; size buffers to the portable floor; keep a
// resident-memory budget surfaced in the debug HUD"), keyed to NFR3 and
// deliberately not dressed up as conformance clauses (as with the FR7
// locomotion policy values).
//
// (Header uses // comments: Vite 8/rolldown terminates /** */ blocks on
// clause-id patterns like A.*/B.*.)
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONFIGURED_BUFFER_CEILINGS,
  DEVICE_LIMIT_KEYS,
  LOW_LIMITS_OVERRIDE,
  PORTABLE_FLOOR,
  resolveDeviceCaps,
} from '../../src/engine/deviceCaps';
import {
  createDebugHud,
  HUD_CLAMP_BANNER,
  RESIDENT_MEMORY_BUDGET_MB,
  type HudElement,
  type HudSample,
} from '../../src/debug/debugHud';

// Resolved from THIS file, not process.cwd() (1.2 review finding).
const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Recursively list .ts files under a directory (production src/ scan). */
function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(p));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('NFR3 — device limits, portable floor, and the debug HUD (Story 1.5)', () => {
  it('NFR3: the portable floor IS the WebGPU spec guaranteed minimums — a sub-floor device lands exactly on them', () => {
    // Pin the four floor values through resolver BEHAVIOR (not by reading the
    // constant back — a below-floor actual must resolve to these literals).
    const caps = resolveDeviceCaps({
      maxTextureDimension2D: 1,
      maxBufferSize: 1,
      maxUniformBufferBindingSize: 1,
      maxStorageBufferBindingSize: 1,
    });
    expect(caps.limits.maxTextureDimension2D.effective).toBe(8_192);
    expect(caps.limits.maxBufferSize.effective).toBe(268_435_456);
    expect(caps.limits.maxUniformBufferBindingSize.effective).toBe(65_536);
    expect(caps.limits.maxStorageBufferBindingSize.effective).toBe(134_217_728);
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].clamped).toBe(true);
    }
    expect(caps.anyClamped).toBe(true);
  });

  it('NFR3: buffers never exceed the device — an actual between floor and ceiling is honored and flagged', () => {
    const caps = resolveDeviceCaps({
      maxTextureDimension2D: 10_000,
      maxBufferSize: 400_000_000,
    });
    expect(caps.limits.maxTextureDimension2D.effective).toBe(10_000);
    expect(caps.limits.maxTextureDimension2D.clamped).toBe(true);
    expect(caps.limits.maxBufferSize.effective).toBe(400_000_000);
    expect(caps.limits.maxBufferSize.clamped).toBe(true);
    // Between floor and configured is the clamped-to-DEVICE state — NOT the
    // raised-to-floor state (review finding: the two must not be conflated).
    expect(caps.limits.maxTextureDimension2D.belowFloor).toBe(false);
    expect(caps.limits.maxBufferSize.belowFloor).toBe(false);
    expect(caps.anyBelowFloor).toBe(false);
  });

  it('NFR3: a roomy device runs at the configured ceilings unclamped; unknown limits fall back to the floor with n/a semantics', () => {
    const roomy = resolveDeviceCaps({
      maxTextureDimension2D: 32_768,
      maxBufferSize: 4_294_967_296,
      maxUniformBufferBindingSize: 2_097_152,
      maxStorageBufferBindingSize: 4_294_967_296,
    });
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(roomy.limits[key].effective).toBe(CONFIGURED_BUFFER_CEILINGS[key]);
      expect(roomy.limits[key].clamped).toBe(false);
    }
    expect(roomy.anyClamped).toBe(false);

    // The WebGL2 shape: buffer-size keys unknowable → floor + actualKnown
    // false (HUD renders "n/a", never a fake number).
    const gl = resolveDeviceCaps({ maxTextureDimension2D: 16_384 });
    expect(gl.limits.maxBufferSize.actualKnown).toBe(false);
    expect(gl.limits.maxBufferSize.effective).toBe(PORTABLE_FLOOR.maxBufferSize);
    expect(gl.anyClamped).toBe(false);
  });

  it('NFR3/AC2: the PRODUCTION limits=low override object forces every key clamped to the floor and the HUD raises the flag', () => {
    // Drives the SAME constant bootstrap substitutes (shared export — no
    // copy-paste of the numbers, the 1.4 review tautology ban), then feeds
    // the result through a real createDebugHud and asserts the flag surface.
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(LOW_LIMITS_OVERRIDE[key]).toBeLessThan(PORTABLE_FLOOR[key]);
      expect(CONFIGURED_BUFFER_CEILINGS[key]).toBeGreaterThan(PORTABLE_FLOOR[key]);
    }
    const caps = resolveDeviceCaps({ ...LOW_LIMITS_OVERRIDE });
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].effective).toBe(PORTABLE_FLOOR[key]);
      expect(caps.limits[key].clamped).toBe(true);
      // Review finding: sub-floor is the RAISED-above-device state, and it
      // must be distinguishable from the benign clamped-to-device state.
      expect(caps.limits[key].belowFloor).toBe(true);
    }
    expect(caps.anyClamped).toBe(true);
    expect(caps.anyBelowFloor).toBe(true);

    // Minimal fake-DOM harness (node env, no jsdom) — the HUD must FLAG it.
    interface El extends HudElement {
      attrs: Record<string, string>;
      children: El[];
    }
    const makeEl = (): El => {
      const el: El = {
        attrs: {},
        children: [],
        style: { cssText: '' },
        textContent: null,
        setAttribute(name, value) {
          el.attrs[name] = value;
        },
        appendChild(child) {
          el.children.push(child);
          return child;
        },
        remove() {},
      };
      return el;
    };
    const body: El[] = [];
    const sample: HudSample = {
      fps: 60,
      heapUsedBytes: null,
      engineKind: 'webgl2',
      caps,
    };
    const hud = createDebugHud(
      {
        createElement: makeEl,
        body: {
          appendChild(child: El) {
            body.push(child);
            return child;
          },
        },
      },
      () => sample,
      { setIntervalFn: () => 0, clearIntervalFn: () => undefined },
    );
    const root = body[0]!;
    expect(root.attrs['data-webverse-hud-clamped']).toBe('true');
    const banner = root.children.find(
      (c) => c.attrs['data-webverse-hud-line'] === 'banner',
    );
    expect(banner?.textContent).toBe(HUD_CLAMP_BANNER);
    // NFR3's budget is surfaced alongside the heap readout.
    const heap = root.children.find((c) => c.attrs['data-webverse-hud-line'] === 'heap');
    expect(heap?.textContent).toContain(`/ ${RESIDENT_MEMORY_BUDGET_MB} MB`);
    hud.dispose();
  });

  it('NFR3 policy: the resident-memory budget constant is 512 MB (v4 browser policy pin)', () => {
    expect(RESIDENT_MEMORY_BUDGET_MB).toBe(512);
  });

  it('NFR2/NFR3: debugHud is Babylon-free, deviceCaps is import-free, and main.ts only imports the HUD dynamically', () => {
    const files = listSourceFiles(join(PROJECT_ROOT, 'src'));
    expect(files.length).toBeGreaterThan(5); // the scan actually scanned

    // debugHud.ts: no RUNTIME @babylonjs imports (its only main-graph
    // crossing is a type-only import, erased at compile time).
    const hudPath = files.find((f) => f.endsWith(join('debug', 'debugHud.ts')));
    expect(hudPath).toBeDefined();
    const hudSource = readFileSync(hudPath!, 'utf8');
    const importRe = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
    const hudSpecifiers: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(hudSource)) !== null) hudSpecifiers.push(m[1] ?? '');
    expect(hudSpecifiers.filter((s) => s.startsWith('@babylonjs'))).toEqual([]);
    expect(hudSource).toMatch(
      /import type \{[^}]*ResolvedDeviceCaps[^}]*\} from '\.\.\/engine\/deviceCaps'/,
    );

    // deviceCaps.ts: a pure main-bundle module — ZERO import statements.
    const capsPath = files.find((f) => f.endsWith(join('engine', 'deviceCaps.ts')));
    expect(capsPath).toBeDefined();
    const capsSource = readFileSync(capsPath!, 'utf8');
    expect(capsSource).not.toMatch(/^\s*import\s/m);

    // main.ts: the HUD must never enter the static graph (code-split
    // negative at source level) — no static import/export statement of any
    // shape (named, default, bare side-effect `import './debug/debugHud'`,
    // or `export ... from` re-export; review finding: the old regex missed
    // the from-less forms). The dynamic `await import('./debug/debugHud')`
    // and type-position `import('./debug/debugHud')` both contain `(` so
    // they cannot match; `import type` is erased and stays legal.
    const mainPath = files.find((f) => f.endsWith('main.ts'));
    expect(mainPath).toBeDefined();
    const mainSource = readFileSync(mainPath!, 'utf8');
    expect(mainSource).not.toMatch(
      /^\s*(?:import(?!\s+type\b)|export)\b[^('"]*['"][^'"]*debugHud['"]/m,
    );
    expect(mainSource).toMatch(/await import\('\.\/debug\/debugHud'\)/);
  });
});
