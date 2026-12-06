// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the cooperative deadline binds ACROSS an await boundary: the
// post-await while(true) is interrupted (dropped-not-fatal), the world survives.
(async function () {
  await Promise.resolve();
  Logging.Log('before-loop');
  while (true) {}
})();
// A separate, well-behaved marker proves the world keeps running.
setTimeout(function () { Logging.Log('world-alive'); }, 40);
