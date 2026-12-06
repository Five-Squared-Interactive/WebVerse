// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The name over a person's head, readable. Thin white text with no backing
 * is lost on a bright wall, and a plane and texture of fixed size clip a
 * long name ("Anonymous Beaver" would draw as "nymous Beaver"). So the
 * layout is sized from the name, and the paint puts a dark backing under
 * the text.
 */
import { describe, expect, it } from 'vitest';
import { estimateTextWidthPx, nameLabelLayout, NAME_LABEL, paintNameLabel } from '../../src/scene/nameLabel';

describe('name label layout (#422 test 1)', () => {
  it('a longer name gets a wider label; the height does not change', () => {
    const short = nameLabelLayout(estimateTextWidthPx('Al'));
    const long = nameLabelLayout(estimateTextWidthPx('Anonymous Beaver'));
    expect(long.planeW).toBeGreaterThan(short.planeW);
    expect(long.texW).toBeGreaterThan(short.texW);
    expect(long.planeH).toBe(short.planeH);
  });

  it('the texture holds the whole name with padding on both sides, so nothing is clipped', () => {
    const text = 180;
    const l = nameLabelLayout(text);
    expect(l.texW).toBeGreaterThanOrEqual(text + 2 * NAME_LABEL.padXPx);
    // The plane keeps the texture's shape, so the text is not squashed.
    expect(l.planeW / l.planeH).toBeCloseTo(l.texW / l.texH, 5);
  });

  it('sits just above the head: its bottom clears 1.85 m and its centre is at most 2.05 m', () => {
    const l = nameLabelLayout(estimateTextWidthPx('Anonymous Beaver'));
    expect(l.centerY - l.planeH / 2).toBeGreaterThanOrEqual(1.85);
    expect(l.centerY).toBeLessThanOrEqual(2.05);
  });
});

describe('name label paint (#422 test 1)', () => {
  function recorder() {
    const calls: Array<{ op: string; fill?: string; text?: string }> = [];
    const ctx = {
      fillStyle: '' as string,
      font: '',
      textAlign: '' as string,
      textBaseline: '' as string,
      clearRect: () => calls.push({ op: 'clear' }),
      beginPath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      arcTo: () => undefined,
      closePath: () => undefined,
      fill: () => calls.push({ op: 'fill', fill: ctx.fillStyle }),
      fillText: (text: string) => calls.push({ op: 'text', fill: ctx.fillStyle, text }),
    };
    return { ctx, calls };
  }

  it('draws a dark, see-through backing first, then the whole name in white on it', () => {
    const { ctx, calls } = recorder();
    paintNameLabel(ctx, 'Anonymous Beaver', nameLabelLayout(estimateTextWidthPx('Anonymous Beaver')));
    const backing = calls.findIndex((c) => c.op === 'fill');
    const text = calls.findIndex((c) => c.op === 'text');
    expect(backing).toBeGreaterThanOrEqual(0);
    expect(text).toBeGreaterThan(backing);
    expect(calls[backing]!.fill).toMatch(/^rgba\(0, ?0, ?0, ?0?\.\d+\)$/);
    expect(calls[text]).toMatchObject({ text: 'Anonymous Beaver', fill: '#ffffff' });
  });
});
