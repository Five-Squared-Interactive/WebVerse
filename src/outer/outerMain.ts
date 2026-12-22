// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The entry of the page around a world frame (app.html).
 *
 * Its first statement narrows where a form may go (narrowPolicy.ts), and
 * only then is the page built. The build checks that this stays the first
 * thing it does (tooling/outer-page.mjs, `entryNarrowsFirst`). What is
 * imported here is evaluated before that statement, so no module of the
 * page does anything at its top but define.
 */
import { narrowFormAction } from './narrowPolicy';
import { mountOuterPage } from './outerPage';
import { browserStorage, createOuterStore } from './outerStore';
import { framedByAnother, refuseFramed } from './outerFramed';
import { createHostAreas } from './hostAreas';
import { EDIT_FLOW_KEY, hostStorage, tabNotes, WORLD_PASS_KEY } from './outerStore';
import { keepVisitor, signInAddress, takeTicket, tradeTicket } from './visitorSignIn';
import { takeWorldPass } from '../net/worldPass';
import { keptEditFlow, takeEditReturn, tradeEditTicket, tradeFor } from '../net/editPass';
import { parseWorldUrlHash } from '../navigation/worldUrlHash';
import type { OuterPageOptions } from './outerPage';

narrowFormAction(document, createOuterStore(browserStorage(window)).added());
// WebVerse does not run inside another page (outerFramed.ts).
if (framedByAnother(window)) refuseFramed(document);
else {
  // A world pass from a world host's link (net/worldPass.ts) comes off the address first, before anything reads the
  // address, so a link copied from the bar never carries it. It is held for the world it names alone (passKeeping.ts).
  const taken = takeWorldPass(window.location.hash);
  if (taken !== null) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${taken.rest}`);
  const options: OuterPageOptions = taken?.pass && taken.worldUrl ? { worldPass: { worldUrl: taken.worldUrl, pass: taken.pass, at: Date.now(), renew: taken.renew ?? undefined } } : {};
  // Back from a world's host with an edit pass ticket, or told no (net/editPass.ts): off the address first too.
  const edit = takeEditReturn(window.location.hash);
  if (edit !== null) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${edit.rest}`);
  const editWorld = edit === null ? null : parseWorldUrlHash(edit.rest);
  // Only a return this tab asked for counts: the flow it kept on the way out. Spent at every start, answer or not, so
  // a visitor who came back another way leaves no verifier for a window this tab opens later (it copies the tab's
  // storage) to find.
  const notes = tabNotes(window);
  const flow = keptEditFlow(notes?.getItem(EDIT_FLOW_KEY) ?? null, Date.now());
  notes?.removeItem(EDIT_FLOW_KEY);
  if (edit?.refused && flow !== null) options.editRefused = true;
  // Back from signing in (visitorSignIn.ts): the ticket comes off the address before anything reads it, and is
  // traded for who the visitor is before StraightFour is handed the visitor area. Any other start waits for nothing.
  const back = takeTicket(window.location.hash);
  const who = signInAddress(document);
  if (back !== null) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${back.rest}`);
  const waits: Array<Promise<unknown>> = [];
  // Else a pass the tab kept, while it lasts: a reload opens the world again without going back to its host.
  if (!options.worldPass && notes?.getItem(WORLD_PASS_KEY))
    waits.push(import('../net/passKeeping').then((m) => void (options.worldPass = m.keptPass(notes, Date.now()) ?? undefined)));
  if (back !== null && who !== null) {
    waits.push(
      tradeTicket(who, back.ticket, (input, init) => window.fetch(input, init)).then((got) => {
        if (got !== null) keepVisitor(createHostAreas(hostStorage(window).lasting, null), got);
        // The visitor's own worlds go to the page, which keeps them among its tab notes, never in a frame's area.
        if (got?.worlds) options.yourWorlds = got.worlds;
      }),
    );
  }
  // The edit pass is traded at the host this tab asked, with the flow's verifier, for the world it asked about and the
  // host named on the way back, before the world opens with it. Anything else is ignored.
  const trade = edit?.ticket ? tradeFor(flow, editWorld, edit.ticket) : null;
  if (trade !== null && editWorld !== null) {
    waits.push(
      tradeEditTicket(trade, (input, init) => window.fetch(input, init)).then((got) => {
        if (got !== null) options.editPass = { worldUrl: editWorld, pass: got.pass };
        else options.editRefused = true;
      }),
    );
  }
  if (waits.length === 0) mountOuterPage(window, document, options);
  else void Promise.allSettled(waits).then(() => mountOuterPage(window, document, options));
}
