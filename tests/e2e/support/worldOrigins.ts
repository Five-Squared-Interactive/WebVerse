// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import type { Page } from '@playwright/test';
import { WORLD_ORIGINS_META } from '../../../src/net/worldRequests';

/**
 * Serve the client's page as a host that opens worlds from other sites writes
 * it: with the list of world origins in its head.
 *
 * The client opens worlds only from its own origin unless the page it runs on
 * lists others (src/net/worldRequests.ts). A link, a script or a test hook
 * cannot widen that, by design, so a spec that opens a world from another
 * origin has to change the page itself. Call this before the page is opened;
 * `clientPage` is the address the spec will open, and `origins` is the whole
 * list (include the client's own origin to keep its own worlds open, or pass
 * `['*']` for any).
 *
 * Not for a spec whose worlds are served from this machine. The page is
 * rewritten as the browser driver fulfils it, and a document that arrives
 * that way has no network address behind it: the browser treats it as one
 * from the public network and refuses its requests to a loopback address
 * ("Permission was denied for this request to access the `loopback` address
 * space"). Such a spec has the changed page served by the static server
 * instead (`--overlay`, with `withHeadMarkup` in ../hostileWorlds.ts).
 */
export async function listWorldOrigins(page: Page, clientPage: string, origins: readonly string[]): Promise<void> {
  const target = new URL(clientPage);
  const meta = `<meta name="${WORLD_ORIGINS_META}" content="${origins.join(' ')}" />`;
  await page.route(
    (url) => url.origin === target.origin && url.pathname === target.pathname,
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      if (!html.includes('<head>')) throw new Error(`${target.href} has no <head> to list world origins in`);
      await route.fulfill({ response, body: html.replace('<head>', `<head>\n    ${meta}`) });
    },
  );
}
