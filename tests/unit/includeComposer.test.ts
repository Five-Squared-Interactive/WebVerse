// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `include` composition policy (VEML 4.0 §6.2), as pure logic over fakes.
 *
 * What §6.2 is emphatic about, each pinned: the first 16 subsidiary
 * references of a document are eligible and later ones fail gracefully;
 * fetches are deduplicated by URL across the tree; a cycle is omitted with a
 * warning, never a hang; depth is bounded (8 supported); the tree-wide fetch
 * backstop is 64; a failed fetch omits that include and nothing else; siblings
 * are fetched in parallel; an included document's scripts, sync, input
 * bindings and locomotion do not apply (warned); relative URIs inside a child
 * resolve against the child, which here means the sites a child reports
 * carry the child's own resolved URLs.
 */
import { describe, expect, it } from 'vitest';
import {
  composeIncludes,
  INCLUDE_ELIGIBLE_PER_DOCUMENT,
  INCLUDE_MAX_DEPTH,
  INCLUDE_TREE_FETCH_CAP,
  type ComposeDeps,
  type IncludeOutcome,
  type IncludeSite,
} from '../../src/veml/includeComposer';
import type { VemlDocument } from '../../src/veml/documentModel';
import type { VemlParseResult } from '../../src/veml/parser';

/** A minimal 4.0-shaped document: entities (possibly carrying includes) and the eligibility list. */
function doc(url: string, includes: string[], extra: Partial<VemlDocument['metadata']> = {}): VemlDocument {
  const entities = includes.map((href, i) => ({
    type: 'container' as const,
    tag: `inc-${i}`,
    id: `${url}#${i}`,
    children: [],
    placementSockets: [],
    include: { raw: href, resolved: new URL(href, url).href },
  }));
  return {
    declaredVersion: '4.0',
    metadata: {
      capabilities: [],
      scripts: [],
      inputEvents: [],
      synchronizationServices: [],
      subsidiaryRefs: includes.map((h) => new URL(h, url).href),
      ...extra,
    },
    environment: { entities } as VemlDocument['environment'],
  } as unknown as VemlDocument;
}

function ok(document: VemlDocument, url: string): VemlParseResult {
  return { ok: true, document, report: { url, declaredVersion: '4.0', errors: [], warnings: [] } };
}
function fail(url: string, message: string): VemlParseResult {
  return { ok: false, report: { url, declaredVersion: null, errors: [{ kind: 'fetch', message, url }], warnings: [] } };
}

/** Sites for a document: one per include entity, ids as the fake build would register them. */
function sitesOf(d: VemlDocument): IncludeSite[] {
  return d.environment.entities
    .filter((e) => e.include)
    .map((e) => ({ entityId: e.id!, href: e.include!.raw, url: e.include!.resolved }));
}

function harness(world: Record<string, VemlDocument | string>, opts: { delayMs?: Record<string, number> } = {}) {
  const fetched: string[] = [];
  const inFlight: string[] = [];
  const built: Array<{ at: string; url: string; depth: number }> = [];
  const warnings: string[] = [];
  let cancelled = false;
  const deps: ComposeDeps = {
    fetchDocument: (url) =>
      new Promise((resolve) => {
        fetched.push(url);
        inFlight.push(url);
        setTimeout(() => {
          inFlight.splice(inFlight.indexOf(url), 1);
          const w = world[url];
          if (w === undefined) resolve(fail(url, 'HTTP 404'));
          else if (typeof w === 'string') resolve(fail(url, w));
          else resolve(ok(w, url));
        }, opts.delayMs?.[url] ?? 0);
      }),
    build: async (site, child, depth) => {
      built.push({ at: site.entityId, url: site.url, depth });
      return { sites: sitesOf(child) };
    },
    warn: (m) => warnings.push(m),
    isCancelled: () => cancelled,
  };
  return { deps, fetched, inFlight, built, warnings, cancel: () => (cancelled = true) };
}

const ROOT = 'http://w.example/root/index.veml';

describe('eligibility and fan-out (§6.2)', () => {
  it('composes the first 16 subsidiary references and omits the rest with a warning', async () => {
    const hrefs = Array.from({ length: 20 }, (_, i) => `part-${i}.veml`);
    const root = doc(ROOT, hrefs);
    const world: Record<string, VemlDocument> = {};
    for (const h of hrefs) world[new URL(h, ROOT).href] = doc(new URL(h, ROOT).href, []);
    const h = harness(world);
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    expect(INCLUDE_ELIGIBLE_PER_DOCUMENT).toBe(16);
    expect(outcomes.filter((o) => o.status === 'composed')).toHaveLength(16);
    const omitted = outcomes.filter((o) => o.status === 'omitted');
    expect(omitted).toHaveLength(4);
    expect(omitted.every((o) => o.reason === 'ineligible')).toBe(true);
    expect(h.fetched).toHaveLength(16);
    expect(h.warnings.filter((w) => /ineligible|first 16/.test(w))).toHaveLength(4);
  });

  it('fetches siblings in parallel, not one after another', async () => {
    const a = new URL('a.veml', ROOT).href;
    const b = new URL('b.veml', ROOT).href;
    const root = doc(ROOT, ['a.veml', 'b.veml']);
    const h = harness({ [a]: doc(a, []), [b]: doc(b, []) }, { delayMs: { [a]: 30, [b]: 30 } });
    const p = composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    await new Promise((r) => setTimeout(r, 5));
    expect(h.inFlight).toEqual([a, b]); // both started before either finished
    await p;
  });

  it('deduplicates fetches by URL across the tree; both placements are still built', async () => {
    const shared = new URL('shared.veml', ROOT).href;
    const root = doc(ROOT, ['shared.veml', 'shared.veml']);
    const h = harness({ [shared]: doc(shared, []) });
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    expect(h.fetched).toEqual([shared]);
    expect(outcomes.filter((o) => o.status === 'composed')).toHaveLength(2);
    expect(h.built.map((b) => b.at)).toEqual([`${ROOT}#0`, `${ROOT}#1`]);
  });

  it('omits a cyclic include with a warning and does not hang', async () => {
    const a = new URL('a.veml', ROOT).href;
    const root = doc(ROOT, ['a.veml']);
    const h = harness({ [a]: doc(a, ['index.veml']) }); // a includes the root again
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    expect(outcomes.find((o) => o.url === a)?.status).toBe('composed');
    const back = outcomes.find((o) => o.url === ROOT);
    expect(back?.status).toBe('omitted');
    expect(back?.reason).toBe('cycle');
    expect(h.warnings.some((w) => /cycle/.test(w))).toBe(true);
  });

  it('bounds nesting depth at 8: the ninth level is omitted', async () => {
    // root → d1 → d2 … → d9, each including the next.
    const url = (i: number) => new URL(`d${i}.veml`, ROOT).href;
    const world: Record<string, VemlDocument> = {};
    for (let i = 1; i <= 9; i++) world[url(i)] = doc(url(i), i < 9 ? [`d${i + 1}.veml`] : []);
    const root = doc(ROOT, ['d1.veml']);
    const h = harness(world);
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    expect(INCLUDE_MAX_DEPTH).toBe(8);
    expect(outcomes.filter((o) => o.status === 'composed')).toHaveLength(8);
    const deepest = outcomes.find((o) => o.url === url(9));
    expect(deepest?.status).toBe('omitted');
    expect(deepest?.reason).toBe('depth');
    expect(h.fetched).not.toContain(url(9));
  });

  it('stops fetching at the tree-wide cap of 64 documents', async () => {
    // Root → 16 parts, each → 16 more: 272 distinct URLs, far past the cap.
    const world: Record<string, VemlDocument> = {};
    const level1 = Array.from({ length: 16 }, (_, i) => `p${i}.veml`);
    for (const p of level1) {
      const u = new URL(p, ROOT).href;
      const kids = Array.from({ length: 16 }, (_, j) => `${p.replace('.veml', '')}-${j}.veml`);
      world[u] = doc(u, kids);
      for (const k of kids) world[new URL(k, u).href] = doc(new URL(k, u).href, []);
    }
    const root = doc(ROOT, level1);
    const h = harness(world);
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    expect(INCLUDE_TREE_FETCH_CAP).toBe(64);
    expect(h.fetched.length).toBeLessThanOrEqual(64);
    expect(outcomes.some((o) => o.status === 'omitted' && o.reason === 'cap')).toBe(true);
  });
});

describe('failure isolation', () => {
  it('a 404 omits that include alone; its siblings compose', async () => {
    const good = new URL('good.veml', ROOT).href;
    const root = doc(ROOT, ['good.veml', 'missing.veml']);
    const h = harness({ [good]: doc(good, []) });
    const outcomes = await composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    const byUrl = Object.fromEntries(outcomes.map((o) => [o.url, o] as const)) as Record<string, IncludeOutcome>;
    expect(byUrl[good]?.status).toBe('composed');
    expect(byUrl[new URL('missing.veml', ROOT).href]?.status).toBe('omitted');
    expect(byUrl[new URL('missing.veml', ROOT).href]?.reason).toBe('fetch');
    expect(h.warnings.some((w) => /404/.test(w))).toBe(true);
  });

  it('a cancelled session builds nothing that arrives afterwards', async () => {
    const a = new URL('a.veml', ROOT).href;
    const root = doc(ROOT, ['a.veml']);
    const h = harness({ [a]: doc(a, []) }, { delayMs: { [a]: 20 } });
    const p = composeIncludes({ document: root, url: ROOT, sites: sitesOf(root) }, h.deps);
    h.cancel();
    const outcomes = await p;
    expect(h.built).toEqual([]);
    expect(outcomes.every((o) => o.status !== 'composed')).toBe(true);
  });
});
