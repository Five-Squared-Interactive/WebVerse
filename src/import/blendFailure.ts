// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What to say when Blender does not finish a file.
 *
 * Two kinds of failure reach the page. Blender can stop itself, from inside
 * its own code: the Blender that runs in the browser lacks parts that
 * Blender on a computer has, and some scenes end it. Or the export script
 * can meet something in the file it does not handle, and Python ends it with
 * an error. Neither message ("native code called abort()", a traceback) tells
 * a visitor anything, so the card says in a sentence what happened and where
 * the file can be converted instead. What Blender said is kept: behind
 * "Details" on the card, for someone who will report it, and for whoever
 * keeps the account of the work.
 */

/** Where a `.blend` this page cannot convert can be converted. */
export const CONVERT_ELSEWHERE = "Convert the .blend with Blender's add-on (Save and Publish) or with veml-ingest on a computer with Blender.";

const STOPPED = 'The converter stopped partway through this file. It cannot do everything Blender on a computer can.';
const NOT_HANDLED = 'Something in this file is not handled here yet, so it could not be converted.';

/** Blender ending itself, as the runtime words it: an abort, or a fault in its compiled code. */
const STOPPED_ITSELF = /^Blender aborted\b|^Aborted\(|\bRuntimeError\b/;

/** How many of Blender's last lines are kept for the account, and how many behind "Details". */
const LAST_LINES = 6;
const DETAIL_LINES = 14;

/**
 * The card's lines for a run that failed with `message`; what Blender said,
 * for behind "Details" (`details`); and the same in one line for the account
 * (`why`).
 */
export function blenderFailure(message: string, output: string | undefined): { lines: string[]; details: string[]; why: string } {
  const said = output ? output.split('\n') : [];
  return {
    lines: [STOPPED_ITSELF.test(message) ? STOPPED : NOT_HANDLED, CONVERT_ELSEWHERE],
    details: [message, ...said.slice(-DETAIL_LINES)],
    why: [message, ...said.slice(-LAST_LINES)].join(' '),
  };
}
