// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The page around a visitor's file asking the frame that shows it for a
 * picture of the view the visitor has, and the frame's answer. The page
 * asks as it hands the place to a service, so the place has a picture to
 * show on a card (outer/publishPicture.ts). The answer is the picture's
 * bytes, or none: a frame with no world open, or an engine that could not
 * take one, says so and the place goes without.
 */
import { IMPORT_HANDOFF_TAG, IMPORT_HANDOFF_VERSION } from './importHandoff';

/** The page asking the frame for a picture of the view. */
export const askPicture = (): Record<string, unknown> => ({ [IMPORT_HANDOFF_TAG]: IMPORT_HANDOFF_VERSION, ask: 'picture' });

/** Whether `data` is that question. Never throws. */
export function isPictureAsk(data: unknown): boolean {
  try {
    return typeof data === 'object' && data !== null && (data as Record<string, unknown>)[IMPORT_HANDOFF_TAG] === IMPORT_HANDOFF_VERSION && (data as Record<string, unknown>).ask === 'picture';
  } catch {
    return false;
  }
}

/** The frame's answer: the picture's bytes, or null when it has none to give. */
export const pictureAnswer = (picture: Uint8Array | null): Record<string, unknown> => ({ [IMPORT_HANDOFF_TAG]: IMPORT_HANDOFF_VERSION, picture });

/** The picture in an answer, null for an answer of none, undefined when `data` is no answer. Never throws. */
export function readPictureAnswer(data: unknown): Uint8Array | null | undefined {
  try {
    if (typeof data !== 'object' || data === null) return undefined;
    const fields = data as Record<string, unknown>;
    if (fields[IMPORT_HANDOFF_TAG] !== IMPORT_HANDOFF_VERSION || !('picture' in fields)) return undefined;
    // Told by its tag, as a world's files are: bytes that crossed from another page are another page's kind of array.
    return Object.prototype.toString.call(fields.picture) === '[object Uint8Array]' ? (fields.picture as Uint8Array) : null;
  } catch {
    return undefined;
  }
}
