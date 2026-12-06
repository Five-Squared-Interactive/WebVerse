// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — hash navigation + the NavigationController seam
// (F.6-F.9) + the generic loader + reserved-param model (F.10-F.11), keyed to
// conformance clauses §F. Every F clause is v4-NATIVE (as with C.19/C.20), so
// the whole section is v4 spec with no earlier reference behaviour to compare
// against. F.6 (hash format), F.7 (single-transition seam +
// the double-fire guard), F.8 (boot-from-hash / shareable link), F.9 (the
// controller drives the session's unload-load only), F.10 (the generic loader
// + world's-own-query pass-through), F.11 (the reserved-param registry + the
// placement boundary).
//
// (// comments only — Vite 8/rolldown terminates block comments on clause-id
// patterns.)
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatWorldUrlHash,
  parseWorldUrlHash,
} from '../../src/navigation/worldUrlHash';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import {
  createHashNavigationController,
  type NavigationHost,
  type NavigationSession,
} from '../../src/navigation/navigationController';
import { createPortalInteraction } from '../../src/interaction/portalInteraction';
import type { PortalEntry } from '../../src/scene/entityRegistry';
import type { VemlLink } from '../../src/veml/documentModel';
import {
  RESERVED_PARAM_NAMES,
  isReservedParamName,
  readReservedParam,
  worldQueryParams,
} from '../../src/navigation/reservedParams';
import type { VemlParseResult } from '../../src/veml/parser';
import {
  CHURN_CYCLES,
  HEAP_PLATEAU_TOLERANCE,
  PLATEAU_BASELINE_CYCLE,
} from '../../tests/e2e/memoryChurn';

// A scripted host + session (the unit tier proves the full matrix; here we
// assert the clause-level guarantees).
function harness(initialHash = '') {
  const listeners: Array<() => void> = [];
  const location = {
    pathname: '/',
    search: '',
    _hash: initialHash,
    get hash(): string {
      return this._hash;
    },
    set hash(v: string) {
      this._hash = v.startsWith('#') ? v : `#${v}`;
    },
  };
  const host: NavigationHost = {
    location,
    history: { pushState: (_d, _u, url) => (location._hash = String(url).includes('#') ? location._hash : '') },
    addEventListener: (_t, l) => listeners.push(l),
    removeEventListener: (_t, l) => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  const loads: string[] = [];
  const okResult = { ok: true } as unknown as VemlParseResult;
  const session: NavigationSession = {
    loadWorld: vi.fn((url: string) => {
      loads.push(url);
      return Promise.resolve(okResult);
    }),
    unloadWorld: vi.fn(),
  };
  return { host, location, loads, session, fire: () => listeners.forEach((l) => l()) };
}

describe('F.6 the #world-url= hash format (v4 spec)', () => {
  it('F.6 formats as #world-url=<encodeURIComponent(url)>; the world query rides inside the encoded value', () => {
    const url = 'https://h.example/w.veml?theme=night&x=1';
    const hash = formatWorldUrlHash(url);
    expect(hash).toBe(`#world-url=${encodeURIComponent(url)}`);
    // Exactly one app-level key=value — the world's own ?&/# are encoded, so
    // they can never collide with app params.
    expect(hash.slice(1)).not.toContain('&');
    expect(parseWorldUrlHash(hash)).toBe(url);
  });

  it('F.6 no-key / no-hash means NO world target (= the no-world scene)', () => {
    expect(parseWorldUrlHash('')).toBeNull();
    expect(parseWorldUrlHash('#')).toBeNull();
    expect(parseWorldUrlHash('#other=1')).toBeNull();
  });

  it('F.6 a malformed value parses leniently to a raw target (the load-failed path owns it — never a throw)', () => {
    expect(parseWorldUrlHash('#world-url=http%3A%2F%2F%zz')).toBe('http://%zz');
  });
});

describe('F.7 the NavigationController seam performs ONE transition — the double-fire guard', () => {
  it('F.7 programmatic navigate writes the hash then loads; its own echo no-ops', async () => {
    const h = harness();
    const nav = createHashNavigationController(h.host, h.session);
    await nav.navigate('/a.veml');
    h.fire(); // the navigate's own hashchange echo
    await Promise.resolve();
    expect(h.loads).toEqual(['/a.veml']);
  });

  it('F.7 the stale-echo race: two navigates before either echo → exactly two loads', async () => {
    const h = harness();
    const nav = createHashNavigationController(h.host, h.session);
    void nav.navigate('/b.veml');
    void nav.navigate('/c.veml');
    h.fire();
    h.fire();
    await Promise.resolve();
    expect(h.loads).toEqual(['/b.veml', '/c.veml']);
  });

  it('F.7 same-URL navigation is idempotent (no extra transition); force = explicit reload', async () => {
    const h = harness();
    const nav = createHashNavigationController(h.host, h.session);
    await nav.navigate('/a.veml');
    await nav.navigate('/a.veml');
    expect(h.loads).toEqual(['/a.veml']);
    await nav.navigate('/a.veml', { force: true });
    expect(h.loads).toEqual(['/a.veml', '/a.veml']);
  });

  it('F.7 an external hashchange (Back/Forward) routes through the same reconcile — one load', async () => {
    const h = harness();
    const nav = createHashNavigationController(h.host, h.session);
    await nav.navigate('/a.veml');
    h.location._hash = formatWorldUrlHash('/b.veml');
    h.fire();
    await Promise.resolve();
    expect(h.loads).toEqual(['/a.veml', '/b.veml']);
  });
});

describe('F.8 boot-from-hash / shareable link (v4 spec)', () => {
  it('F.8 opening WITH #world-url= auto-loads that world through the same reconcile path', async () => {
    const h = harness(formatWorldUrlHash('/shared.veml'));
    const nav = createHashNavigationController(h.host, h.session);
    await nav.syncFromHash();
    expect(h.loads).toEqual(['/shared.veml']);
    expect(nav.currentWorldUrl()).toBe('/shared.veml');
  });

  it('F.8 the main app routes the __webverse hook through the controller (structural: hash reflects hook loads)', () => {
    // The hook-driven load must update the hash (a shareable link tracks the
    // live world). Assert the wiring at the source of truth.
    const main = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    // With the home world its deployment's build may name (src/navigation/homeWorld.ts).
    expect(main).toContain('createHashNavigationController(window, session, home === null ? {} : { home })');
    // loadWorld routes through navigate(force); unload clears the hash.
    expect(main).toMatch(/loadWorld:\s*\(url: string\)\s*=>\s*navigation\.navigate\(url, \{ force: true \}\)/);
    expect(main).toContain('unloadWorld: () => navigation.clear()');
    // Boot-from-hash: syncFromHash on a present target instead of bootCompleted.
    expect(main).toContain('navigation.syncFromHash()');
  });
});

describe('F.9 navigation drives the session unload-load ONLY (single active world)', () => {
  it('F.9 the controller calls nothing but session.loadWorld / session.unloadWorld', async () => {
    const h = harness();
    const nav = createHashNavigationController(h.host, h.session);
    await nav.navigate('/a.veml');
    nav.clear(); // back to no-world
    // Every transition went through the two session entry points; teardown
    // order + registry count→0 are the session's existing contract (the C.*
    // disposal clauses), exercised per transition, not reimplemented here.
    expect(h.session.loadWorld).toHaveBeenCalledTimes(1);
    expect(h.session.unloadWorld).toHaveBeenCalledTimes(1);
  });
});

describe('F.10 the generic loader + world-own-query pass-through (v4 spec)', () => {
  it('F.10 the main index doubles as the loader (boot-from-hash routes any #world-url= target)', () => {
    // No dedicated loader.html — the main app IS the generic loader (via
    // boot-from-hash). Assert the wiring source of truth (structural clause).
    const main = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    expect(main).toContain('parseWorldUrlHash(window.location.hash)');
    expect(main).toContain('navigation.syncFromHash()');
  });

  it("F.10 the world's own ?query rides inside the encoded world-url value and is preserved", () => {
    const target = 'https://host/foo.veml?level=3&theme=night';
    const hash = formatWorldUrlHash(target);
    // Structurally one key=value pair (own separators encoded) → no collision.
    expect(hash.slice(1)).not.toContain('&');
    // The decoded target keeps its own query; the loader passes it to the fetch.
    const decoded = parseWorldUrlHash(hash)!;
    expect(decoded).toBe(target);
    const q = worldQueryParams(decoded);
    expect(q.get('level')).toBe('3');
    expect(q.get('theme')).toBe('night');
  });
});

describe('F.11 the reserved-param registry + the placement boundary (v4 spec)', () => {
  it('F.11 the reserved set is exactly {world-url, spawn, log, debug, limits, isolate, import}, all unbranded', () => {
    expect([...RESERVED_PARAM_NAMES]).toEqual(['world-url', 'spawn', 'log', 'debug', 'limits', 'isolate', 'import']);
    for (const n of RESERVED_PARAM_NAMES) expect(isReservedParamName(n)).toBe(true);
    expect(isReservedParamName('wv-pos')).toBe(false); // the wv- prefix is retired
  });

  it('F.11 a reserved param on the APP url is a loader param; a world own param passes through', () => {
    const appHash = formatWorldUrlHash('/w.veml') + '&spawn=0,2,0';
    expect(readReservedParam('spawn', '', appHash)).toBe('0,2,0'); // loader param
    expect(worldQueryParams('/w.veml').get('spawn')).toBeNull(); // not in the world query
  });

  it('F.11 placement boundary: `spawn` INSIDE world-url is the WORLD own param, not the override', () => {
    const hash = formatWorldUrlHash('/w.veml?spawn=9,9,9&level=3');
    // The loader does NOT consume it (it is encoded inside world-url)...
    expect(readReservedParam('spawn', '?', hash)).toBeNull();
    // ...the world DOES keep it (its own query).
    const decoded = parseWorldUrlHash(hash)!;
    expect(worldQueryParams(decoded).get('spawn')).toBe('9,9,9');
    expect(worldQueryParams(decoded).get('level')).toBe('3');
  });
});

// --- declarative portals (F.12-F.14, all v4-NATIVE) -------------------------
// The link DATA follows the OMI_link model; the portal INTERACTION is v4 spec
// with no earlier reference behaviour. F.12 focus/affordance, F.13
// activation-through-the-seam + href resolution, F.14 failure-stays-put.

const PORTAL_LINK: VemlLink = {
  href: '../world-b/index.veml',
  resolvedHref: 'https://host/world-b/index.veml',
  label: 'To World B',
};

// A NullEngine scene + a FreeCamera facing +Z + a link-carrying box dead ahead,
// plus the fakes the interaction needs (input/navigation/overlay/canvas).
function portalHarness(locked: boolean, link: VemlLink = PORTAL_LINK) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('cam', new Vector3(0, 0, 0), scene);
  camera.rotation.set(0, 0, 0);
  camera.computeWorldMatrix();
  const box = CreateBox('portal-b', { size: 2 }, scene);
  box.position = new Vector3(0, 0, 6);
  const entry: PortalEntry = {
    entity: { tag: 'portal-b' } as PortalEntry['entity'],
    link,
    meshes: [box],
  };
  const navigate = vi.fn(() => Promise.resolve(null));
  const shown: string[] = [];
  const interaction = createPortalInteraction({
    getActive: () => ({ camera }),
    getPortals: () => [entry],
    navigation: { navigate },
    input: { isPointerLocked: () => locked },
    doc: {} as unknown as Document,
    canvas: {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      clientWidth: 800,
      clientHeight: 600,
    },
    overlay: {
      showFocus: (t: string) => shown.push(t),
      placeFocus: () => undefined,
      hideFocus: () => undefined,
      setReticleVisible: () => undefined,
      dispose: () => undefined,
    },
  });
  return { engine, interaction, navigate, shown };
}

describe('F.12 portal focus + affordance (v4 spec)', () => {
  it('F.12 a link-carrying entity under the crosshair focuses; the affordance shows the label', () => {
    const h = portalHarness(true);
    h.interaction.update();
    expect(h.interaction.focusedPortal()).toEqual({
      tag: 'portal-b',
      label: 'To World B',
      href: 'https://host/world-b/index.veml',
    });
    expect(h.shown).toContain('To World B');
    h.engine.dispose();
  });

  it('F.12 an unlabeled link shows the destination href instead of a label', () => {
    const h = portalHarness(true, { href: 'gate.veml', resolvedHref: 'https://host/gate.veml', label: '' });
    h.interaction.update();
    expect(h.shown).toContain('gate.veml'); // raw href fallback
    h.engine.dispose();
  });
});

describe('F.13 portal activation through the seam + href resolution (v4 spec)', () => {
  it('F.13 activation calls the SAME navigate seam with the parse-time resolved (absolute) href', () => {
    const h = portalHarness(true);
    h.interaction.update();
    h.interaction.activateFocused();
    // The relative `../world-b/index.veml` was resolved at parse time (A.9);
    // navigation receives the ABSOLUTE resolvedHref — the same seam as hash/Back.
    expect(h.navigate).toHaveBeenCalledWith('https://host/world-b/index.veml');
    h.engine.dispose();
  });
});

describe('F.14 failure stays put — load-then-swap (v4 spec)', () => {
  it('F.14 worldSession tears the outgoing world down only AFTER a successful parse', () => {
    // Structural clause (the behavior is proven in tests/unit/worldSessionSwap):
    // the fetch/parse-failure emit RETURNS before swapTeardown() runs, so a
    // failed navigation never disposes the current world.
    const src = readFileSync(join(process.cwd(), 'src', 'scene', 'worldSession.ts'), 'utf8');
    const failEmit = src.indexOf("emitLifecycle({ kind: 'load-failed', url, errors: result.report.errors })");
    const swapCall = src.indexOf('swapTeardown();');
    expect(failEmit).toBeGreaterThan(0);
    expect(swapCall).toBeGreaterThan(failEmit); // swap happens after the failure gate
    // And the old top-of-load teardown is gone (no unconditional unloadNow at
    // the very start of doLoad).
    expect(src).toContain('LOAD-THEN-SWAP');
  });
});

// --- navigation churn (F.15, v4-NATIVE) -------------------------------------
// The same-world memory-churn guard (C.21/NFR4) extended to world-to-world
// navigation: the A<->B portal pick->activate->load-then-swap chain
// (F.12-F.14) sustained over CHURN_CYCLES transitions must PLATEAU the heap
// using the SHARED recalibrated predicate + tolerance constant (NOT a
// forked copy) and FULLY DISPOSE each departed world per transition. The live
// heap plateau is proven in
// tests/e2e/navigation-churn.spec.ts; the deterministic per-transition teardown
// in tests/unit/navigationChurn.test.ts. Here we pin the clause-level
// guarantee: ONE shared predicate governs BOTH churn variants.

describe('F.15 navigation churn is leak-free, reusing the shared 2.8 plateau predicate (v4 spec)', () => {
  it('F.15 the navigation-churn e2e reuses the SHARED memoryChurn constants + predicate (no forked tolerance)', () => {
    const spec = readFileSync(
      join(process.cwd(), 'tests', 'e2e', 'navigation-churn.spec.ts'),
      'utf8',
    );
    // It imports the shared module — one recalibrated predicate governs BOTH
    // churn variants (same-world + navigation), never a second copy.
    expect(spec).toMatch(/import\s*\{[\s\S]*?\}\s*from\s*'\.\/memoryChurn'/);
    for (const sym of [
      'CHURN_CYCLES',
      'PLATEAU_BASELINE_CYCLE',
      'HEAP_PLATEAU_TOLERANCE',
      'heapPlateaued',
    ]) {
      expect(spec).toContain(sym);
    }
    // It does NOT fork a second tolerance: no re-declaration of the constant and
    // no inline ceiling literal (the shared constant is the single source).
    expect(spec).not.toMatch(/HEAP_PLATEAU_TOLERANCE\s*=/);
    expect(spec).not.toContain('* 1.1');
  });

  it('F.15 the shared post-warmup plateau window governs the navigation churn (same constants as 2.8)', () => {
    // The nav churn measures the plateau across the SAME recalibrated window the
    // same-world churn + the C.21 clause pin: baseline cycle 15, final cycle 25,
    // tolerance 10% (imported, not re-derived — a drift reddens C.21 too).
    expect(HEAP_PLATEAU_TOLERANCE).toBe(0.1);
    expect(CHURN_CYCLES).toBe(25);
    expect(PLATEAU_BASELINE_CYCLE).toBe(15);
    expect(CHURN_CYCLES).toBeGreaterThan(PLATEAU_BASELINE_CYCLE);
  });

  it('F.15 per-transition teardown: each swap fully disposes the departed world (deterministic guard exists)', () => {
    // The behavioral drive lives in tests/unit/navigationChurn.test.ts (the
    // deterministic discriminator — exact counts, not a noisy heap). Pin that
    // the guard exists and asserts the departed-world teardown + the
    // no-accumulation invariant, so "every same-world registry teardown
    // assertion holds per transition" cannot silently regress to a non-guard.
    const unit = readFileSync(
      join(process.cwd(), 'tests', 'unit', 'navigationChurn.test.ts'),
      'utf8',
    );
    expect(unit).toContain('departingScene.isDisposed'); // departed scene torn down
    expect(unit).toContain('engine.scenes.length'); // no leaked old Scene accumulates
    expect(unit).toContain('registryCount'); // active count returns to per-world baseline
  });
});
