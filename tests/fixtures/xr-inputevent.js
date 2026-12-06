// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// IWER VR e2e fixture — log each XR-routed inputevent so the e2e can read it
// from scriptReport.testLog (no pixels). Matches the inputevent dispatch names.
function OnLeft(p) { Logging.Log("xrleft"); }
function OnRight(p) { Logging.Log("xrright"); }
function OnMove(p) { Logging.Log("xrmove=" + p.x + "," + p.y); }
Logging.Log("xr-input-ready=1");
