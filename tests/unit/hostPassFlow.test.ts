// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The frame's pass flow under the WebVerse app, from what its host said at start: from the host and trusted only when
// the host can ask this world's host for an edit pass (`edits`), and holding the edit pass the host gave, if any.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostPassFlowFor } from '../../src/scene/placements/hostPassFlow';

describe('the frame’s pass flow, from its start', () => {
  it('is from the host and trusted when the host can ask for an edit pass', () => {
    const flow = hostPassFlowFor({ edits: true }, () => undefined);
    expect([flow.fromHost, flow.trusted(), flow.token()]).toEqual([true, true, null]);
  });

  it('is neither when the host cannot, whether it said so or said nothing', () => {
    for (const start of [{}, { editPass: 'pay.sig' }]) {
      const flow = hostPassFlowFor(start, () => undefined);
      expect([flow.fromHost, flow.trusted()]).toEqual([false, false]);
    }
  });

  it('holds the edit pass the host gave, and asking to sign in asks the host', () => {
    let asked = 0;
    const flow = hostPassFlowFor({ editPass: 'pay.sig', edits: true }, () => void asked++);
    expect(flow.token()).toBe('pay.sig');
    flow.begin();
    expect(asked).toBe(1);
  });
});

describe('StraightFour, wired', () => {
  const main = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  it('keeps what its host said at start about editing as it was said, and makes the flow from that alone', () => {
    expect(main).toMatch(/\n\s*editStart = start;/);
    expect(main).toMatch(/passFlow: \(\) => hostPassFlowFor\(editStart, \(\) => frame\.onEdit\(\)\)/);
    // Nowhere else is the flow made, or `edits` read or set.
    expect(main).not.toMatch(/createHostPassFlow\(/);
    expect(main).not.toMatch(/\bedits\b/);
  });
});
