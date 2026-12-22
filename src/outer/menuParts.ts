// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the menu needs only once it is used, kept off the page's first paint:
 * it rides in the hand-over's chunk (handoffChunk.ts), which the page fetches
 * as it starts, so it costs the menu no fetch of its own.
 *
 * - The deployment's privacy policy and terms, at the foot of the menu: each
 *   an https address the page's markup names (`webverse-privacy`,
 *   `webverse-terms`, written by the build; outerPolicy.ts, `linkedPage`),
 *   and nothing when it names none. The client has none of its own and
 *   names no site. A service the build names may give its own in its file,
 *   which then stand in this line instead (serviceAddons.ts).
 * - Forgetting everything WebVerse keeps in the browser but one key: the
 *   visitor's choice not to be counted.
 */
import { linkedPage } from './outerPolicy';
import { COUNT_OFF_KEY } from './visitCount';

/** The words the links go under, in the page's voice (outerStrings.ts keeps the rest). */
export const POLICY_WORDS = { privacy: 'Privacy', terms: 'Terms' } as const;

/** Adds the deployment's privacy policy and terms at the foot of the menu (`#outer-menu-panel`), once, when the page names either. */
export function drawPolicyLinks(doc: Document): void {
  const menu = doc.getElementById('outer-menu-panel');
  if (menu === null || doc.getElementById('outer-legal') !== null) return;
  const legal = doc.createElement('p');
  legal.id = 'outer-legal';
  for (const [name, text] of Object.entries(POLICY_WORDS)) {
    const address = linkedPage(doc.querySelector(`meta[name="webverse-${name}"]`)?.getAttribute('content'));
    if (address === null) continue;
    if (legal.firstChild !== null) legal.append(' · ');
    const link = doc.createElement('a');
    link.textContent = text;
    link.href = address;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    legal.append(link);
  }
  if (legal.firstChild !== null) menu.append(legal);
}

/**
 * Forgets everything WebVerse keeps in `stores` (the page's lasting storage and the tab's): every key of its own,
 * which all start `webverse` (its records `webverse.`, StraightFour's areas `webverse-host:`, a frame's
 * `webverse:`), but the visitor's choice not to be counted (visitCount.ts, COUNT_OFF_KEY), so a record added later
 * is forgotten too. Forgetting is something a visitor does for their privacy, so it never turns counting back on.
 * Keys of anything else on the same site are left alone. A browser's storage lists its keys as its own properties,
 * which is how they are read.
 *
 * The visitor's sign-in is among what goes, so the menu's sign-in row, when the page has one, then says
 * `words.signIn` and no longer who the visitor was signed in as. Only then is `words.forgot` said, with `say`: the
 * page says it forgot once it has.
 */
export function forgetEverything(
  doc: Document,
  words: { signIn: string; forgot: string },
  say: (text: string) => void,
  ...stores: Array<Storage | null>
): void {
  for (const store of stores) {
    if (store === null) continue;
    try {
      for (const key of Object.keys(store)) if (/^webverse[.:-]/.test(key) && key !== COUNT_OFF_KEY) store.removeItem(key);
    } catch {
      // Storage refused: nothing more to forget there.
    }
  }
  const row = doc.querySelector('#outer-sign-in span');
  if (row !== null) row.textContent = words.signIn;
  const who = doc.getElementById('outer-signed-in-as');
  if (who !== null) {
    who.textContent = '';
    who.hidden = true;
  }
  say(words.forgot);
}
