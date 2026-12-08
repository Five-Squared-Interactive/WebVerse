// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * The import card's "Details": what a program said, kept folded until a
 * visitor asks for it, and never among the lines the card reads out.
 */
import { describe, expect, it } from 'vitest';
import { showStage } from '../../src/import/importMode';

const card = (): HTMLElement => document.querySelector('[data-webverse-import]')!;

describe('the import card', () => {
  it('with details, keeps them folded under "Details", as text, apart from its own lines', () => {
    showStage(document, 'failed', 'The converter could not convert room.blend', ['A plain sentence.'], [], undefined, ['KeyError: <b>x</b>', 'Traceback (most recent call last):']);
    const fold = card().querySelector('details[data-webverse-import-details]') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toBe('Details');
    expect(fold.querySelector('pre')!.textContent).toBe('KeyError: <b>x</b>\nTraceback (most recent call last):');
    expect(fold.querySelector('b')).toBeNull();
    const lines = [...card().querySelectorAll('[data-webverse-import-summary] li')].map((li) => li.textContent);
    expect(lines).toEqual(['A plain sentence.']);
    showStage(document, 'closed');
  });

  it('without details, has no such fold', () => {
    showStage(document, 'failed', 'Could not open room.blend', ['A plain sentence.']);
    expect(card().querySelector('details')).toBeNull();
    showStage(document, 'closed');
  });
});
