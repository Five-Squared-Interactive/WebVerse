// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: Time.SetInterval (closure + name-string), StopInterval, SetTimeout.
globalThis.count = 0;
globalThis.intervalId = Time.SetInterval(function () {
  globalThis.count = globalThis.count + 1;
  Logging.Log("closure-tick");
  if (globalThis.count >= 3) {
    Time.StopInterval(globalThis.intervalId);
    Logging.Log("stopped");
  }
}, 0.001);
globalThis.namedTick = function () { Logging.Log("named-tick"); };
Time.SetInterval("namedTick", 0.001);
Time.SetTimeout(function () { Logging.Log("timeout-once"); }, 0);
