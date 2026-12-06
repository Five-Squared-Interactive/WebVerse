// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// What the look tests count as the page complaining about the sky or the
// look. The browser's own GL driver notes on performance are not the page
// complaining: they depend on the machine's GPU path, and on a runner whose
// browser draws through an OpenGL driver they arrive on any page that reads
// pixels back. Everything else about the sky, textures, shaders or WebGL
// still counts, a driver's own error messages included.
import { describe, expect, it } from 'vitest';
import { lookComplaints } from '../e2e/consoleComplaints';

// As Chromium printed them in e2e job 145254003061.
const DRIVER_PERFORMANCE = [
  '[.WebGL-0x30f4001c0800]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels',
  '[.WebGL-0x30f4001c0800]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels (this message will no longer repeat)',
];

describe('lookComplaints', () => {
  it("leaves out the browser's GL driver notes on performance", () => {
    expect(lookComplaints(DRIVER_PERFORMANCE)).toEqual([]);
  });

  it('still counts a real error about the sky, the look or WebGL (the check is not emptied)', () => {
    const real = [
      "[webverse] panorama failed to load http://localhost:4173/fixtures/sky.hdr: HTTP 404 Not Found",
      '[.WebGL-0x30f4001c0800]GL_INVALID_OPERATION: Texture format does not support mipmap generation.',
      'WebGL: INVALID_VALUE: texImage2D: bad image data',
      '[.WebGL-0x30f4001c0800]GL Driver Message (OpenGL, Error, GL_INVALID_OPERATION, High): a draw call failed',
      'GPUValidationError: Invalid ShaderModule "view-bloom"',
      "Uncaught TypeError: Cannot read properties of undefined (reading 'exposure') at view-look.js:12",
    ];
    expect(lookComplaints([...DRIVER_PERFORMANCE, ...real])).toEqual(real);
  });

  it('ignores what is not about the sky or the look, as before', () => {
    expect(lookComplaints(['[webverse] worldsync: transport error on ws://example.test/'])).toEqual([]);
  });
});
