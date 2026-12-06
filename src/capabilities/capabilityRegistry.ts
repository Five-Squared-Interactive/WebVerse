// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capability degradation registry.
 *
 * Capabilities are deny-by-default, and the registry reports WHAT WAS SKIPPED
 * rather than failing silently. It is the DATA behind the capability report
 * surface (session state → the shell's feedback surface; console; the
 * code-split debug HUD display).
 *
 * PURE DATA — zero Babylon, zero DOM (like src/veml/documentModel.ts). The
 * scene builder (src/scene/buildWorld.ts) is the only producer: when it walks
 * an entity it cannot build, it classifies and registers a gap here instead of
 * silently dropping it. The report is a plain-JSON snapshot (structured-clone
 * safe for window.__webverse).
 *
 * Two distinct kinds (conformance D.3 — DO NOT conflate):
 *  - 'degraded': a KNOWN VEML subtype (in VEML_ENTITY_TYPES) that the WEB build
 *    does not implement yet — the 8 "Degrade (parse → warn → skip)" types. It
 *    parsed fine (NO parse warning); the web capability profile is why it is
 *    skipped. They are valid VEML that other clients may build natively.
 *  - 'unknown': an xsi:type that is NOT one of the 28 schema subtypes. The
 *    parser already emitted an `unknown-entity-type` warning for it
 *    (conformance A.8); this registry re-surfaces it at the capability level
 *    (kind:'unknown') so the capability report is complete.
 */

export type CapabilityGapKind = 'degraded' | 'unknown';

/**
 * The web "Degrade (parse → warn → skip)" tier — the 8 KNOWN VEML entity types
 * the web build does not implement yet. Each is a self-contained piece of
 * follow-on work. They are valid VEML that other clients may build natively,
 * so degrading them here is a WEB CAPABILITY PROFILE deviation, never a parse
 * failure. The reason strings are deliberately generic ("not implemented on
 * the web build yet"): they name no other client's middleware, only the
 * honest web status. (`html` left this table when the 4.0 html entity was
 * built; it degrades only in an embedder with no DOM, with its own reason.)
 */
export const DEGRADE_TIER_REASONS: Readonly<Record<string, string>> = Object.freeze({
  terrain: 'terrain rendering is not implemented on the web build yet',
  voxel: 'voxel worlds are not implemented on the web build yet',
  automobile: 'vehicle physics are not implemented on the web build yet',
  airplane: 'aircraft physics are not implemented on the web build yet',
  input: 'screen-space input widgets are not implemented on the web build yet',
  // Deliberate for now: a script builds a character through CharacterEntity.Create
  // (capsule or glb); the markup form has no author yet, so it is not wired to
  // that path. The reason says so rather than claiming the whole kind is missing.
  character: 'a character declared in markup is not implemented on the web build yet (a script creates one with CharacterEntity.Create)',
});

/** The reason an `html` entity reports when the embedder has no DOM to host its page. */
export const HTML_NO_DOM_REASON = 'this embedder has no document to host an embedded page';

/** The reason surfaced for a genuinely-unknown xsi:type (kind:'unknown'). */
export const UNKNOWN_TYPE_REASON =
  'unknown entity type — not one of the 28 VEML schema subtypes';

/** A single aggregated capability gap: one feature (entity type) summed over the world. */
export interface CapabilityGap {
  /** The entity xsi:type that could not be built (e.g. 'terrain'); '(missing xsi:type)' when absent. */
  feature: string;
  kind: CapabilityGapKind;
  /** How many entities of this feature were degraded/skipped. */
  count: number;
  /** Tags of the degraded entities in document order (falls back to id, then '(untagged)'). */
  tags: string[];
  /** Human-readable reason the feature was degraded. */
  reason: string;
}

/** Plain-JSON capability report — the snapshot the report surfaces consume. */
export interface CapabilityReport {
  gaps: CapabilityGap[];
  /** Sum of `count` over 'degraded' gaps (entities, not features). */
  degradedCount: number;
  /** Sum of `count` over 'unknown' gaps. */
  unknownCount: number;
}

export interface CapabilityRegistry {
  /**
   * Record one skipped entity. Aggregates by `feature`: the first sighting
   * creates the gap; later sightings of the same feature increment `count` and
   * append `tag`. A feature is 'degraded' XOR 'unknown' (a known type is never
   * unknown), so kind/reason are stable per feature (first wins).
   */
  register(entry: {
    feature: string;
    kind: CapabilityGapKind;
    tag: string;
    reason: string;
  }): void;
  /** Plain-JSON snapshot; `gaps` in first-seen feature order. Fresh objects each call. */
  report(): CapabilityReport;
}

/** An empty report — the no-world / no-gaps snapshot. */
export function emptyCapabilityReport(): CapabilityReport {
  return { gaps: [], degradedCount: 0, unknownCount: 0 };
}

export function createCapabilityRegistry(): CapabilityRegistry {
  // Insertion-ordered so the report lists features in first-seen document order.
  const gaps = new Map<string, CapabilityGap>();

  return {
    register(entry): void {
      const existing = gaps.get(entry.feature);
      if (existing) {
        existing.count += 1;
        existing.tags.push(entry.tag);
        return;
      }
      gaps.set(entry.feature, {
        feature: entry.feature,
        kind: entry.kind,
        count: 1,
        tags: [entry.tag],
        reason: entry.reason,
      });
    },
    report(): CapabilityReport {
      let degradedCount = 0;
      let unknownCount = 0;
      const out: CapabilityGap[] = [];
      for (const gap of gaps.values()) {
        if (gap.kind === 'degraded') degradedCount += gap.count;
        else unknownCount += gap.count;
        // Clone so a consumer mutating the returned report can never corrupt
        // the registry's internal state (window.__webverse hands these out).
        out.push({ ...gap, tags: [...gap.tags] });
      }
      return { gaps: out, degradedCount, unknownCount };
    },
  };
}
