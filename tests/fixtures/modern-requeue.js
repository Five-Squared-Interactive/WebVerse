// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — an infinite self-requeuing promise chain is BOUNDED by the
// per-tick job cap: the tick does NOT hang, the render loop keeps advancing
// (window.__webverse.frame climbs), and the world stays responsive.
globalThis.__n = 0;
(function loop() {
  globalThis.__n++;
  Promise.resolve().then(loop);
})();
// Prove the world is still live right after registering the pathological chain.
Logging.Log('requeue-armed');
