// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: the timer/deferred plumbing. tick() fires these.
Logging.Log("timers-setup");
setTimeout(function () { Logging.Log("deferred"); }, 0);
setInterval(function () { Logging.Log("interval"); }, 16);
