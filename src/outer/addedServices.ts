// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A service the visitor adds for Get a link.
 *
 * The page is built with the services its host names. A visitor can add
 * another by pasting the address that service gives for this: its hand-over
 * address, whole. The page asks no site for anything to find it. It reads
 * the pasted address with the reader that reads a built-in service's, and
 * believes of it exactly what an address says: where a form would go, and
 * on which site.
 *
 * An added service has no name of its own and no words of its own. It is
 * called by its site, which the page works out from the address, and the
 * page promises nothing for it.
 *
 * What is kept of an added service is its address and nothing else. Read
 * back, each is checked again as if a stranger wrote it, and one that fails
 * is dropped. Nothing kept can say what a service is called, where it
 * really is, or that the visitor already agreed to send a place there.
 *
 * A site's name from one of these goes into the page's policy as written
 * (narrowPolicy.ts), so it has to be one plain site.
 *
 * Pure: no DOM, no storage, no network.
 */
import { handoffTarget, type HandoffTarget } from './handoff';

/** The most services a visitor may have added at once. */
export const MAX_ADDED = 8;
/** The longest thing pasted that is looked at. */
const MAX_PASTED_LENGTH = 2048;

/** A service the visitor added. */
export interface AddedService extends HandoffTarget {
  /** What the page calls it: its site, always. */
  name: string;
}

/**
 * One plain site, with a port if it has one. A browser reads `*`, `;`, `,`
 * and quotes in a host name without complaint, and each means something in
 * a content security policy; none of them is in a real site's name.
 */
const PLAIN_SITE = /^(?:\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::\d{1,5})?$/;

/** The service at `address`, by the reader for any service's address and the rule above; null when it is not one. */
function addedAt(address: unknown): AddedService | null {
  const target = handoffTarget(address);
  if (target === null || !PLAIN_SITE.test(target.host)) return null;
  return { ...target, name: target.host };
}

/**
 * The service a visitor pasted the address of, or null. The address is
 * whole, as the service gives it: over https, or in the clear on this
 * machine. A site's bare name is not an address, and nothing is guessed
 * for it.
 */
export function readPastedService(pasted: string): AddedService | null {
  const address = pasted.trim();
  return address === '' || address.length > MAX_PASTED_LENGTH ? null : addedAt(address);
}

/** The text kept for `services`: each one's address. */
export function storedServices(services: readonly AddedService[]): string {
  return JSON.stringify(services.slice(0, MAX_ADDED).map(({ address }) => ({ address })));
}

/**
 * The services in kept text, each checked as a stranger's: an address a
 * world may be handed to, from which its origin and site are worked out
 * again. Anything else kept beside the address is not read. One that
 * fails, or names an address already had, is left out. Never more than a
 * few.
 */
export function readStoredServices(raw: string | null): AddedService[] {
  let kept: unknown;
  try {
    kept = raw === null ? null : JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(kept)) return [];
  const services: AddedService[] = [];
  for (const one of kept as unknown[]) {
    if (services.length >= MAX_ADDED) break;
    if (one === null || typeof one !== 'object') continue;
    const service = addedAt((one as { address?: unknown }).address);
    if (service === null || services.some((other) => other.address === service.address)) continue;
    services.push(service);
  }
  return services;
}
