// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Every word of the card's "Make it a place" section, in one place. They
 * are kept apart from the rest of the page's words (outerStrings.ts) only
 * because the section is fetched when a file's card first shows, and its
 * words come with it rather than with the page's first paint.
 *
 * Plain text only: each string is set as text, never as markup.
 */
export const PLACE_STRINGS = {
  heading: 'Make it a place',
  light: 'Sky and light',
  asMade: 'As made',
  daylight: 'Daylight',
  ownSky: 'My own sky',
  ground: 'Ground to stand on',
  start: 'Where visitors start',
  startLine: 'Walk to the spot, face the way you want, and press Start here.',
  startSet: 'Visitors start where you stood when you pressed it.',
  startHere: 'Start here',
  reset: 'Reset',
  doors: 'Doors',
  doorUrl: 'Link to another place',
  doorLabel: 'Label (optional)',
  addDoor: 'Add a door',
  remove: 'Remove',
  removeDoor: (label: string) => `Remove the door to ${label}`,
  /** While the world is converted again with the visitor's choices. */
  making: 'Making it again with your choices…',
  made: 'Done. Get a link or save the folder and it goes with them.',
  makeFailed: "That change didn't work. The place is as it was before it.",
  skyKind: "Browsers can't read .hdr or .exr pictures. Choose a .png or .jpg panorama.",
  skySize: 'That picture is too big for a sky. Choose a smaller one.',
  doorAddress: 'A door needs a web link: one that starts with https:// or http:// and names a site.',
  doorsFull: 'Four doors is the most. Remove one first.',
  notInside: 'Walk into the place first, then press Start here.',
} as const;
