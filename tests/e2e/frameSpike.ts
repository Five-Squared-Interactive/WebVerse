// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Shared pieces of the frame spike: what the isolation probe returns, the
// verdict over it, and the log format of the report.
//
// Pure module: no Playwright, Babylon or DOM imports, so the browser spec and
// the unit test (node) both import it.

/** What the outer page plants, and the name it plants it under (cookie and storage key). */
export const OUTER_SECRET_NAME = 'frame_spike_outer';

/**
 * What a script inside the world frame could reach of the page around it.
 * Every field is an observation; `isolationViolations` is the verdict.
 */
export interface IsolationProbe {
  /** Reading `window.parent.document` from inside the frame returned instead of throwing. */
  parentDocumentReadable: boolean;
  /** What that read threw, when it threw. */
  parentDocumentError: string | null;
  /** The outer page's address before the frame assigned `window.top.location`. */
  topUrlBefore: string;
  /** The outer page's address after the assignment had time to take effect. */
  topUrlAfter: string;
  /** What the assignment threw, when it threw. Recorded only: the address is the verdict. */
  topNavigationError: string | null;
  /** `window.open` inside the frame returned a window rather than null. */
  windowOpenReturnedWindow: boolean;
  /** The value the outer page planted in its own cookie and its own localStorage. */
  outerSecret: string;
  /** The outer page read the value back from both: without this the two checks below prove nothing. */
  outerSecretPlanted: boolean;
  /** `document.cookie` as the frame sees it; null when reading it threw. */
  cookieSeenByFrame: string | null;
  /** The frame's own localStorage entry under the outer page's key; '' when absent, null when reading threw. */
  storageSeenByFrame: string | null;
}

/**
 * The isolation rules a world frame must keep, as a list of the ones broken.
 * Empty means every rule held. A probe that did not run is a violation, never
 * a pass: an unmeasured rule is not a kept rule.
 */
export function isolationViolations(probe: IsolationProbe | undefined): string[] {
  if (!probe) return ['the isolation probe did not run in the frame, so no rule was measured'];
  const found: string[] = [];
  if (probe.parentDocumentReadable) {
    found.push('the frame read window.parent.document');
  }
  if (probe.topUrlAfter !== probe.topUrlBefore) {
    found.push(`the frame navigated the outer page from ${probe.topUrlBefore} to ${probe.topUrlAfter}`);
  }
  if (probe.windowOpenReturnedWindow) {
    found.push('window.open inside the frame returned a window');
  }
  if (!probe.outerSecretPlanted) {
    found.push('the outer secret was not planted, so the cookie and storage rules were not measured');
  }
  if (probe.cookieSeenByFrame !== null && probe.cookieSeenByFrame.includes(probe.outerSecret)) {
    found.push("the frame's document.cookie carries the outer page's cookie");
  }
  if (probe.storageSeenByFrame !== null && probe.storageSeenByFrame.includes(probe.outerSecret)) {
    found.push("the frame's localStorage carries the outer page's value");
  }
  return found;
}

/**
 * A report as indented `key: value` lines under a title, one fact per line,
 * for reading in a job log. Nested objects become dotted paths.
 */
export function formatReport(title: string, report: unknown): string {
  const lines = [`[frame-spike] ${title}`];
  const walk = (path: string, value: unknown): void => {
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value);
      if (entries.length === 0) {
        lines.push(`  ${path}: (none)`);
        return;
      }
      for (const [key, child] of entries) walk(path === '' ? key : `${path}.${key}`, child);
      return;
    }
    lines.push(`  ${path}: ${String(value)}`);
  };
  walk('', report);
  return lines.join('\n');
}
