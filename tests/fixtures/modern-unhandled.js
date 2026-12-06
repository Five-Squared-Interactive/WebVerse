// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — a BARE unhandled rejection must not crash the host or leak.
// (Note: QuickJS's host promise-rejection tracker is unwired in emscripten-core
// 0.32, so a bare unhandled native rejection is silently dropped — documented
// limitation. This fixture proves the host SURVIVES it; a handled rejection is
// the surfacing path, see modern-reject.js.)
Promise.reject(new Error('unhandled-boom'));
// The world continues normally.
setTimeout(function () { Logging.Log('survived-unhandled'); }, 30);
