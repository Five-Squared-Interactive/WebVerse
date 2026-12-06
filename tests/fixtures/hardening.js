// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the async-hardening surfaces, in a real browser.
// (a) an AWAITED *Async whose glb load 404s REJECTS catchably (the error channel) —
//     it does NOT resolve to a dead handle / stall.
// (b) an async handler that throws is SURFACED via console.error (internal catch).
// (c) a FIRE-AND-FORGET failing *Async surfaces as an "Uncaught (in promise)" line.

// (a) awaited → caught rejection (a missing glb 404s → onError → reject).
(async function () {
  try {
    await MeshEntity.CreateAsync(null, null, ['missing-awaited.glb'], new Vector3(0, 1, 0), Quaternion.identity, 'awaited-mesh');
    Logging.Log('NOREJECT-awaited');
  } catch (e) {
    Logging.Log('awaited-rejected=' + (e && e.message ? 'yes' : 'no'));
  }
})();

// (b) an async timer handler that throws → console.error (Uncaught in promise).
setTimeout(async function () {
  throw new Error('async-handler-boom');
}, 30);

// (c) a fire-and-forget failing *Async → surfaces (Uncaught in promise), not silent.
MeshEntity.CreateAsync(null, null, ['missing-ff.glb'], new Vector3(0, 1, 0), Quaternion.identity, 'ff-mesh');

// A well-behaved marker proving the world keeps running after all of the above.
setTimeout(function () { Logging.Log('hardening-alive'); }, 60);
