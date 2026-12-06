// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — inputevent dispatch + on-load-event. Observations via Logging
// (the e2e reads scriptReport.testLog; no pixels).
function OnKeyPress(k) { Logging.Log("down=" + k); }
function OnKeyUp(k) { Logging.Log("up=" + k); }
function OnClick(p) {
  Logging.Log("click=" + p.x + "," + p.y + ",btn=" + p.button + ",ent=" + String(p.entity));
}
// on-load-event fires on the tick AFTER the entity loads (scene live). Prove the
// scene exists by reaching the entity through the Entity API inside it.
function OnCubeLoad(id) {
  var e = Entity.Get(id);
  Logging.Log("loaded=" + id);
  Logging.Log("onload-visible=" + (e ? e.GetVisibility() : "none"));
}
Logging.Log("script-ready=1");
