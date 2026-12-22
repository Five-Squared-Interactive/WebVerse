// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Under the WebVerse app, the page around the world says what is opening, with its line of light, until the world's
 * frame has its own word on the load. The frame's first word ("Loading…" and its spinner) sat in the same middle of
 * the window, over that line. In a frame its first word is not drawn; its later word on the load, and an error, are.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const framed = readFileSync(join(__dirname, '../../src/frame/framedPage.css'), 'utf8');

describe('the frame’s first word, under the app’s', () => {
  it('is not drawn: the frame’s ground stays, its words and spinner do not', () => {
    const at = framed.indexOf("#webverse-feedback[data-webverse-feedback-state='splash'] > *");
    expect(at).toBeGreaterThan(-1);
    expect(framed.slice(at, framed.indexOf('}', at))).toMatch(/visibility: hidden !important/);
  });

  it('its word on the load, and an error, are still drawn', () => {
    expect(framed).not.toMatch(/data-webverse-feedback-state='loading'\] > \*/);
    expect(framed).not.toMatch(/#webverse-feedback > \*/);
  });
});
