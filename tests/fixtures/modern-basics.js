// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — console levels + native Date + legacy/modern timer coexist +
// await-across-ticks. Observed via scriptReport.testLog (Logging + console share
// the one runtime-log surface) and the browser console (warn/error forwarded).

// (a) console.* → the leveled runtime log (same surface as Logging)
console.log('c-log');
console.info('c-info');
console.debug('c-debug');
console.warn('c-warn');
console.error('c-error');

// (b) native Date — a sane wall-clock value
Logging.Log('date-now-ok=' + (Date.now() > 1700000000000));
Logging.Log('date-year=' + new Date().getFullYear());

// (f) legacy (name-string + seconds) and modern (closure + ms) timers coexist
globalThis.__lc = 0; globalThis.__mc = 0;
globalThis.legacyTick = function () {
  globalThis.__lc++;
  if (globalThis.__lc === 1) Logging.Log('legacy-fired');
};
Time.SetInterval('legacyTick', 0.02);
setInterval(function () {
  globalThis.__mc++;
  if (globalThis.__mc === 1) Logging.Log('modern-fired');
}, 20);

// (c) an await over a setTimeout RESOLVES across ticks (the centerpiece)
(async function () {
  await new Promise(function (r) { setTimeout(r, 30); });
  Logging.Log('awaited');
})();
