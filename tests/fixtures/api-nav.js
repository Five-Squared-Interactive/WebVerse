// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: World.LoadWorld routes through the SAME NavigationController
// the portals use. Navigate to portal-b after a short delay so the initial
// world has fully entered first.
Logging.Log("nav-start");
Time.SetTimeout(function () {
  World.LoadWorld("/fixtures/portal-b.veml");
}, 0.1);
