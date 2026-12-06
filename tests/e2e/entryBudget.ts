// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How long a world took to enter, for the tests that hold it to two seconds: from the page's own record of the load
 * starting to its record of the world entered, both on the page's clock. The time the test itself takes to ask (one
 * call to the page for the clock, another to start the load) is not the world's, and on a busy machine it is not
 * small, so it is said beside the figure and kept out of it. Every run says its figure, pass or fail.
 */
import type { Page } from '@playwright/test';

export interface EntryTimes {
  /** Load started to world entered, in ms. */
  ms: number;
  /** Load started to document parsed, in ms: the fetch and the parse, before anything is built. */
  parsedMs: number | null;
  /** From the test reading the clock to the page starting the load, in ms: the test's own time. */
  askedMs: number;
}

/**
 * The entry times of the world whose address includes `match`, said on the console. `askedAt` is the page's clock
 * as the test read it before asking for the load.
 */
export async function entryMs(page: Page, match: string, askedAt: number): Promise<number> {
  const times = await page.evaluate(
    ([m, asked]) => {
      const log = window.__webverse!.lifecycleLog;
      const entered = log.find((e) => e.kind === 'world-entered' && (e.url ?? '').includes(m as string));
      if (!entered || entered.at === undefined) return null;
      const before = log.filter((e) => (e.url ?? '').includes(m as string) && (e.at ?? Infinity) <= entered.at!);
      const started = [...before].reverse().find((e) => e.kind === 'load-started');
      const parsed = [...before].reverse().find((e) => e.kind === 'document-parsed');
      if (!started || started.at === undefined) return null;
      return {
        ms: entered.at - started.at,
        parsedMs: parsed?.at !== undefined ? parsed.at - started.at : null,
        askedMs: started.at - (asked as number),
      };
    },
    [match, askedAt] as const,
  );
  if (times === null) throw new Error(`the world '${match}' never entered, or its load was not recorded`);
  const t: EntryTimes = times;
  console.log(
    `[entry] ${match}: entered ${Math.round(t.ms)} ms after its load started` +
      ` (document parsed at ${t.parsedMs === null ? '?' : Math.round(t.parsedMs)} ms;` +
      ` the test took ${Math.round(t.askedMs)} ms to ask)`,
  );
  return t.ms;
}
