// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The settings panel fits the screen. It has grown to a dozen rows, and on
 * a laptop or a phone held sideways it ran past the bottom edge with the
 * Close button out of reach. The panel is capped to the viewport and
 * scrolls inside itself instead.
 */
import { describe, expect, it } from 'vitest';
import { createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';

function panelRule(): string {
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const m = css.match(/\[data-webverse-menu\]\{([^}]*)\}/);
  expect(m, 'the panel has a style rule').not.toBeNull();
  return m![1]!.replace(/\s+/g, '');
}

describe('the settings panel fits the screen', () => {
  it('is capped to the viewport height and scrolls inside itself', () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    const menu = mountSettingsMenu(document, { controller: createSettingsController() });
    const rule = panelRule();
    // Capped to the dynamic viewport, the one a phone's browser chrome
    // shrinks, with a plain viewport fallback first for a browser or
    // webview without dvh, which then still gets a bounded panel.
    expect(rule).toMatch(/max-height:calc\(100vh-\d+px\);max-height:calc\(100dvh-\d+px\)/);
    // No overscroll rule: the page behind the panel is the canvas and
    // never scrolls, and the boot bundle is at its byte ceiling.
    expect(rule).toContain('overflow-y:auto');
    menu.dispose();
  });
});
