// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The page's own words around what a service's file gives (serviceAddons.ts).
 * They are kept apart from the rest of the page's words (outerStrings.ts)
 * only because they are fetched with that part of the page, after a world is
 * in, rather than with its first paint.
 *
 * Plain text only: each string is set as text, never as markup. The name in
 * each is the service's own, from its file.
 */
export const SERVICE_STRINGS = {
  /** The chip in the bar, while the open world is on the service. */
  on: (name: string) => `on ${name}`,
  /** Under the service's worlds in the Worlds panel: the way to the rest of them. */
  more: (name: string) => `More on ${name}`,
  /** The service's privacy policy and terms at the foot of the menu: the words the build's own go under (menuParts.ts). */
  privacy: 'Privacy',
  terms: 'Terms',
} as const;
