// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What to say when Blender does not finish a file.
 *
 * Two kinds of failure reach the page. The export script can report an
 * error, which names something in the file and is shown as it came, with
 * the last lines Blender said. Or Blender can stop itself, from inside its
 * own code: the Blender that runs in the browser lacks parts that Blender on
 * a computer has, and some scenes end it. Its message then ("native code
 * called abort()") tells a visitor nothing, so the card says in a sentence
 * what happened and where the file can be converted instead, and the
 * message and Blender's last lines go to whoever keeps the account of the
 * work.
 */

/** Where a `.blend` this page cannot convert can be converted. */
export const CONVERT_ELSEWHERE = "Convert the .blend with Blender's add-on (Save and Publish) or with veml-ingest on a computer with Blender.";

const STOPPED = 'Blender stopped partway through this file. The Blender that runs in the browser cannot do everything Blender on a computer can.';

/** Blender ending itself, as the runtime words it: an abort, or a fault in its compiled code. */
const STOPPED_ITSELF = /^Blender aborted\b|^Aborted\(|\bRuntimeError\b/;

/** How many of Blender's last lines are kept with a failure. */
const LAST_LINES = 6;

/** The card's lines for a run that failed with `message`, and the detail for the account (`why`). */
export function blenderFailure(message: string, output: string | undefined): { lines: string[]; why: string } {
  const detail = [message, ...(output ? output.split('\n').slice(-LAST_LINES) : [])];
  if (STOPPED_ITSELF.test(message)) return { lines: [STOPPED, CONVERT_ELSEWHERE], why: detail.join(' ') };
  return { lines: detail, why: detail.join(' ') };
}
