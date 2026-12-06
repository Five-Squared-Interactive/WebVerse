// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether a world that did not load was a web page: its address answered
 * with an HTML page with no world in it. Told from what came back, never
 * from the address, and apart from a world that did not open (unreachable,
 * refused, damaged, a page that points at another page, a world address
 * that served a page). A door may lead to any address, and the visitor is
 * then offered the page itself, in a tab of its own.
 *
 * Read from the report the HTML dialect writes (htmlDialect.ts), so that
 * telling the two apart adds nothing to what every world's load carries.
 */

const NO_WORLD_IN_PAGE = /is an HTML page with no veml-\* elements/;

export function isWebPageFailure(errors: ReadonlyArray<{ kind: string; message: string }>): boolean {
  const first = errors[0];
  return first?.kind === 'not-veml' && NO_WORLD_IN_PAGE.test(first.message);
}
