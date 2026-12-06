// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { engineBootLogLine } from '../../src/engine/engineChoice';

describe('engine path log-line contract (NFR3)', () => {
  it('boot log line contract is stable (asserted by the e2e smoke)', () => {
    expect(engineBootLogLine('webgpu')).toBe('[webverse] engine: webgpu');
    expect(engineBootLogLine('webgl2')).toBe('[webverse] engine: webgl2');
  });
});
