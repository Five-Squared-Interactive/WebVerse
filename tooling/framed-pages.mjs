// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The client's page as it is served inside the outer page.
 *
 * The world frame's page and the page kept for a visitor's file are the
 * client's own built page with two things written into its head: the one
 * line of markup by which the page says which of the two it is, and a
 * stylesheet for how the client looks when another page's bar and panels
 * float over it. They are made from the built page, not built as entries of
 * their own, so all three pages load the very same files and the client's
 * own page keeps its first paint byte for byte. Nothing here adds script.
 */

/**
 * `html` with `<meta name="${mark}">` and `css` written in at the top of its
 * head. Throws when the page has no head to write into.
 */
export function framedPage(html, mark, css) {
  if (!html.includes('<head>')) throw new Error('the client page has no <head> to mark as a framed page');
  return html.replace('<head>', `<head>\n    <meta name="${mark}" content="1" />\n    <style>\n${css.trim()}\n    </style>`);
}
