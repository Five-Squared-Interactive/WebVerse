// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — reentrancy: a key handler navigates via World.LoadWorld. The
// nav routes through the NavigationController (op-queue) — teardown runs
// AFTER the drain returns, so there is no sandbox use-after-free mid-dispatch.
function Go(k) { Logging.Log("go=" + k); World.LoadWorld("/fixtures/portal-b.veml"); }
Logging.Log("nav-ready=1");
