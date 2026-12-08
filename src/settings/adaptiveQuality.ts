// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Quality that follows how the device copes, on Auto.
 *
 * Auto starts from what the browser says about the device (quality.ts), which
 * cannot say how fast its graphics card really is. So once a world has been
 * entered, the frames it is drawn in are watched. A world drawn slowly for a
 * few seconds steps the tier down one, then again once that has settled, as far
 * as low. A long run of good frames steps it back up, never past what the
 * device may reach, and not again once a step up has had to be taken back, so
 * the tier does not swing. Load hitches, frames while the page is hidden, and
 * the first seconds after arrival or a step are not counted. A tier the visitor
 * chose is never changed. The tier Auto settles on is kept on the device, and
 * the next visit starts there.
 */
import { autoCeiling, autoTier, lowerTier, QUALITY_TIERS, type DeviceFacts, type QualityTier } from './quality';

export const ADAPT = {
  /** Not counted after arrival, while the world finishes coming in. */
  graceMs: 3000,
  /** The frames judged together. */
  windowMs: 5000,
  /** Not counted after a step, while the new tier takes hold. */
  settleMs: 3000,
  /** A frame longer than this is a hitch (a load, a tab switch), not slowness. */
  hitchMs: 250,
  /** Under this many frames a second at the median, the tier steps down. */
  downFps: 30,
  /** At or over this many, the frames are good. */
  upFps: 55,
  /** How long the frames must stay good before the tier steps up. */
  upAfterMs: 60_000,
  /** How often the frames are judged. */
  judgeEveryMs: 250,
  /** The fewest frames a window must count to be judged: one a second for five seconds is a page not being drawn, not a slow one. */
  minFrames: 20,
} as const;

export type Step = 'down' | 'up';

/** One judgement of the frames: when, their median, how many, and what the governor made of it. */
export interface Judgement {
  atMs: number;
  medianMs: number;
  frames: number;
  /** 'down' or 'up' when it stepped; 'hold' when it did not; 'floor' when too slow already at low. */
  verdict: Step | 'hold' | 'floor';
  tier: QualityTier;
}

export interface Governor {
  /** A world was entered (or the tier was set afresh): nothing is counted for a moment. */
  arrived(nowMs: number): void;
  /** One frame drawn: how long it took, when it ended, whether the page could be seen. A step taken, or null. */
  frame(dtMs: number, nowMs: number, visible: boolean): Step | null;
  tier(): QualityTier;
}

const rank = (t: QualityTier): number => QUALITY_TIERS.indexOf(t);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Steps a tier between low and `ceiling` by how fast frames are drawn. */
export function createGovernor(o: { start: QualityTier; ceiling: QualityTier; judged?: (j: Judgement) => void }): Governor {
  let tier = lowerTier(o.start, o.ceiling);
  let armed = false;
  let quietUntil = 0;
  let lastJudged = 0;
  let goodSince: number | undefined;
  let lastWasUp = false;
  let noMoreUp = false;
  const window: Array<{ at: number; dt: number }> = [];

  const quiet = (now: number, ms: number): void => {
    quietUntil = now + ms;
    window.length = 0;
    goodSince = undefined;
  };

  return {
    arrived(now) {
      armed = true;
      quiet(now, ADAPT.graceMs);
    },
    frame(dt, now, visible) {
      if (!armed || now < quietUntil) return null;
      if (!visible || !(dt > 0) || dt > ADAPT.hitchMs) return null;
      window.push({ at: now, dt });
      while (window.length > 0 && window[0]!.at < now - ADAPT.windowMs) window.shift();
      if (now - lastJudged < ADAPT.judgeEveryMs) return null;
      lastJudged = now;
      // Judged only over a full window, counted from when counting began.
      if (now - quietUntil < ADAPT.windowMs) return null;
      if (window.length < ADAPT.minFrames) return null;
      const m = median(window.map((w) => w.dt));
      const judged = (verdict: Judgement['verdict']): void => o.judged?.({ atMs: now, medianMs: m, frames: window.length, verdict, tier });
      if (m > 1000 / ADAPT.downFps) {
        if (rank(tier) === 0) {
          judged('floor');
          return null;
        }
        tier = QUALITY_TIERS[rank(tier) - 1]!;
        if (lastWasUp) noMoreUp = true;
        lastWasUp = false;
        judged('down');
        quiet(now, ADAPT.settleMs);
        return 'down';
      }
      if (m <= 1000 / ADAPT.upFps) {
        goodSince ??= now - ADAPT.windowMs;
        if (!noMoreUp && rank(tier) < rank(o.ceiling) && now - goodSince >= ADAPT.upAfterMs) {
          tier = QUALITY_TIERS[rank(tier) + 1]!;
          lastWasUp = true;
          judged('up');
          quiet(now, ADAPT.settleMs);
          return 'up';
        }
      } else {
        goodSince = undefined;
      }
      judged('hold');
      return null;
    },
    tier: () => tier,
  };
}

/** Where a device keeps the tier Auto settled on. */
export interface TierStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const AUTO_TIER_KEY = 'webverse:auto-tier';

/** Writes each step as it is judged, and how the frames stand every 2 s between, one line each. */
export function logJudgements(write: (line: string) => void): (j: Judgement & { applied: boolean }) => void {
  let lastHold = -Infinity;
  return (j) => {
    if (j.verdict === 'hold' && j.atMs - lastHold < 2000) return;
    if (j.verdict === 'hold') lastHold = j.atMs;
    const step = j.verdict === 'down' || j.verdict === 'up' ? (j.applied ? ' applied' : ' held') : '';
    write(`[auto-quality] t=${Math.round(j.atMs)}ms median=${j.medianMs.toFixed(1)}ms frames=${j.frames} tier=${j.tier} verdict=${j.verdict}${step}`);
  };
}

export interface AdaptiveQuality {
  /** The tier in force: the visitor's, or Auto's as it stands now. */
  tier(): QualityTier;
  /** The tier Auto would start on afresh, for the menu to name. */
  autoStart(): QualityTier;
  /** A world was entered: frames are watched from a moment after. */
  arrived(nowMs: number): void;
  /** One frame drawn. A step taken, or null; never on a tier the visitor chose. */
  frame(dtMs: number, nowMs: number, visible: boolean): Step | null;
  /** The visitor's setting changed: choosing Auto again forgets what Auto learned. */
  settingsChanged(): void;
  /** What Auto has judged so far, for a test to read. */
  report(): AutoReport;
}

export interface AutoReport {
  /** The tier in force. */
  tier: QualityTier;
  /** Whether Auto holds its starting tier and only notes its steps. */
  held: boolean;
  /** Each step, with applied false for one only noted. */
  steps: Array<Judgement & { applied: boolean }>;
  judgements: number;
  /** The slowest and fastest median frame judged, in ms. */
  slowestMedianMs: number | null;
  fastestMedianMs: number | null;
}

/** The tier the page draws at: the visitor's choice, or Auto following how the device copes. */
export function createAdaptiveQuality(o: {
  chosen: () => QualityTier | 'auto';
  device: DeviceFacts;
  store?: TierStore;
  /**
   * A tier Auto is held to from now on, whatever it started at or settled on: for what is learned of the device
   * only after the page has started (a standalone headset, which the browser reports late). Never the visitor's
   * own choice.
   */
  cap?: () => QualityTier | undefined;
  /**
   * Auto keeps the tier it starts on and only notes the steps it would take. For a page under automation, whose
   * frame times say more about the machine running the tests than about anyone's device.
   */
  hold?: boolean;
  /** Each judgement, as it is made. */
  judged?: (j: Judgement & { applied: boolean }) => void;
}): AdaptiveQuality {
  const held = o.hold === true;
  const steps: Array<Judgement & { applied: boolean }> = [];
  let judgements = 0;
  let slowest: number | null = null;
  let fastest: number | null = null;
  const judged = (j: Judgement): void => {
    judgements += 1;
    slowest = slowest === null ? j.medianMs : Math.max(slowest, j.medianMs);
    fastest = fastest === null ? j.medianMs : Math.min(fastest, j.medianMs);
    const noted = { ...j, applied: !held };
    if (j.verdict === 'down' || j.verdict === 'up') steps.push(noted);
    o.judged?.(noted);
  };
  const ceiling = autoCeiling(o.device);
  const remembered = (): QualityTier | undefined => {
    let v: string | null = null;
    try {
      v = o.store?.get(AUTO_TIER_KEY) ?? null;
    } catch {
      v = null;
    }
    return (QUALITY_TIERS as readonly string[]).includes(v ?? '') && rank(v as QualityTier) <= rank(ceiling) ? (v as QualityTier) : undefined;
  };
  const fresh = (from: QualityTier): Governor => createGovernor({ start: from, ceiling, judged });
  // Held, Auto starts where the device says: nothing kept from an earlier visit moves it.
  let start = held ? autoTier(o.device) : (remembered() ?? autoTier(o.device));
  let governor = fresh(start);
  let was = o.chosen();
  const autoNow = (): QualityTier => {
    const tier = held ? lowerTier(start, ceiling) : governor.tier();
    const cap = o.cap?.();
    return cap ? lowerTier(tier, cap) : tier;
  };
  return {
    tier: () => {
      const c = o.chosen();
      return c === 'auto' ? autoNow() : c;
    },
    autoStart: () => autoTier(o.device),
    arrived: (now) => governor.arrived(now),
    frame(dt, now, visible) {
      if (o.chosen() !== 'auto') return null;
      const step = governor.frame(dt, now, visible);
      if (held) return null;
      if (step) {
        try {
          o.store?.set(AUTO_TIER_KEY, governor.tier());
        } catch {
          /* kept for this visit only */
        }
      }
      return step;
    },
    settingsChanged() {
      const now = o.chosen();
      if (now === 'auto' && was !== 'auto') {
        try {
          o.store?.remove(AUTO_TIER_KEY);
        } catch {
          /* nothing kept */
        }
        start = autoTier(o.device);
        governor = fresh(start);
      }
      was = now;
    },
    report: () => {
      const c = o.chosen();
      return { tier: c === 'auto' ? autoNow() : c, held, steps: [...steps], judgements, slowestMedianMs: slowest, fastestMedianMs: fastest };
    },
  };
}
