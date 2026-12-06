// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A note the browser's GL driver prints about performance, such as
 * `[.WebGL-0x30f4001c0800]GL Driver Message (OpenGL, Performance,
 * GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels`. It says how the
 * machine's GPU path coped, not that the page did anything wrong, and it
 * appears or not depending on which driver the browser draws through. Only
 * the Performance type is matched: a driver message of any other type, an
 * Error above all, is still a complaint.
 */
const DRIVER_PERFORMANCE_NOTE = /^\[\.WebGL-0x[0-9a-f]+\]GL Driver Message \([^,()]+, Performance, [^()]*\): /i;

/** What a page said (console errors and warnings, page errors) that is about the sky or the look. */
export function lookComplaints(said: string[]): string[] {
  return said.filter((t) => /panorama|texture|view-|hdr|shader|WebGL|GL_|GPUValidation/i.test(t) && !DRIVER_PERFORMANCE_NOTE.test(t));
}
