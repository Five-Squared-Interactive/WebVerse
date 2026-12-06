// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The page narrows where a form may go, before it does anything else.
 *
 * A visitor may add a service the page was not built with, and a page
 * cannot widen its content security policy from script. So the markup of a
 * page that hands worlds over lets a form go to any https site. Left at
 * that, the browser would check nothing: a form would go wherever the
 * page's own state said.
 *
 * A page can always narrow its policy. A second policy, in a `<meta>` put
 * into the head by script, is enforced from then on, and a browser allows
 * only what every policy of a page allows. This one says one thing: a form
 * may go to the origins of the services the page was built with and of the
 * services this visitor added, and nowhere else. It is put in by the first
 * statement of the page's entry (outerMain.ts), before the page is built,
 * so no form the page makes can leave under the wide policy alone.
 *
 * What the visitor added is read from what the page keeps, as a stranger's
 * (addedServices.ts): only an address that reads as a service's, on one
 * plain site, that the markup's own policy would let a form reach. A policy
 * cannot be widened later, so adding a service means loading the page
 * again; taking one away is narrowing once more, and needs no load.
 */
import { readStoredServices } from './addedServices';
import { handoffTarget } from './handoff';
import { HANDOFF_META, mayHandTo, readPagePolicy } from './outerPolicy';

/** The policy that lets a form go to `origins` and nowhere else; to nowhere at all when there are none. */
export function narrowedPolicy(origins: readonly string[]): string {
  const listed = [...new Set(origins)];
  return `form-action ${listed.length === 0 ? "'none'" : listed.join(' ')}`;
}

/**
 * Puts the narrowing policy into `doc`'s head: the services its markup
 * names, and those in `keptAdded`, the text the page keeps of the services
 * a visitor added (null for none). Each is listed only when the policy in
 * the markup would let a form reach it.
 */
export function narrowFormAction(doc: Document, keptAdded: string | null): void {
  const { policies, referrer } = readPagePolicy(doc);
  const markup = policies[0] ?? null;
  const reachable = (origin: string): boolean => mayHandTo(origin, markup, referrer);
  const built: string[] = [];
  for (const meta of doc.querySelectorAll(`meta[name="${HANDOFF_META}"]`)) {
    const target = handoffTarget(meta.getAttribute('content'));
    if (target !== null && reachable(target.origin)) built.push(target.origin);
  }
  const added = built.length === 0 ? [] : readStoredServices(keptAdded).map((each) => each.origin).filter(reachable);
  const meta = doc.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = narrowedPolicy([...built, ...added]);
  doc.head.appendChild(meta);
}
