// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — isolation: a throwing handler is dropped-not-fatal (a sibling
// handler still fires); a forged handler (NoSuchFn) is a caught ReferenceError;
// an input="__proto__" is a normal map key with no dispatch site.
function Thrower(k) { throw new Error("boom-" + k); }
function Logger(k) { Logging.Log("logged=" + k); }
// Would set a pollution flag if ever called — it must NEVER be (no __proto__ event).
function Polluter() { Object.prototype.polluted = true; }
Logging.Log("guard-ready=1");
