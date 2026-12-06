// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What Auto quality did on a page under test. A page under automation holds Auto at the tier it starts on and logs
 * each judgement of its frames as an `[auto-quality]` console line. This passes those lines to the test's output,
 * labelled with the page, and adds an annotation per page saying which tier was in force, whether Auto was held,
 * and each step it took or would have taken, with the median frame time that called for it.
 */
import type { Page, TestInfo } from '@playwright/test';

export function watchAutoQuality(page: Page, label: string): void {
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.startsWith('[auto-quality]')) console.log(`${label} ${text}`);
  });
}

export async function annotateAutoQuality(page: Page, label: string, testInfo: TestInfo): Promise<void> {
  const report = await page
    .evaluate(() => window.__webverse?.autoQuality?.())
    .catch(() => undefined);
  if (!report) {
    testInfo.annotations.push({ type: 'auto-quality', description: `${label}: no report` });
    return;
  }
  const steps = report.steps.length
    ? report.steps
        .map((s) => `${s.verdict} to ${s.tier} at t=${Math.round(s.atMs)}ms (median ${s.medianMs.toFixed(1)} ms, ${s.applied ? 'applied' : 'held'})`)
        .join('; ')
    : 'no step';
  const medians =
    report.slowestMedianMs === null
      ? 'no frames judged'
      : `median frame ${report.fastestMedianMs!.toFixed(1)} to ${report.slowestMedianMs.toFixed(1)} ms over ${report.judgements} judgements`;
  const description = `${label}: tier ${report.tier}, ${report.held ? 'held' : 'following'}; ${steps}; ${medians}`;
  testInfo.annotations.push({ type: 'auto-quality', description });
  console.log(`[auto-quality] ${description}`);
}
