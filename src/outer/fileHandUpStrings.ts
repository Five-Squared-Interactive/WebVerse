// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Every word of the card that asks whether to save a file a place offers,
 * in one place. They are kept apart from the rest of the page's words
 * (outerStrings.ts) only because the card is fetched the first time a place
 * offers a file, and its words come with it rather than with the page's
 * first paint.
 *
 * Plain text only: each string is set as text, never as markup.
 */
export const SAVE_STRINGS = {
  /** `site` is the page's own knowledge of where the place is: the host of the address it opened. */
  lead: (site: string) => `This place, on ${site}, offers you a file to save:`,
  save: 'Save',
  cancel: 'Cancel',
  /** The file's size, after its type. */
  bytes: (n: number) => `${n} bytes`,
  kilobytes: (n: string) => `${n} KB`,
  megabytes: (n: string) => `${n} MB`,
} as const;
