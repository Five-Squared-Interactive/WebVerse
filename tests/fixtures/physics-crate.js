// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver: a crate made Physical falls onto the floor and comes to rest.
// Observed through Logging (scriptReport.testLog), not pixels.
Logging.Log("physics-start=1");

var crateID = "e2ecrate";
MeshEntity.CreateCube(null, new Color(0.8, 0.3, 0.2, 1), new Vector3(0, 4, 2), Quaternion.identity, crateID, "OnCrateLoaded");

function OnCrateLoaded() {
  var crate = Entity.Get(crateID);
  crate.SetVisibility(true, true);
  crate.SetInteractionState(InteractionState.Physical);
  Logging.Log("physics-ready=1");
  // The engine arrives when its chunk does, so the crate starts falling at a
  // time the script cannot know. Watch it: once it has moved and then held
  // still for three samples in a row, that is where it rests.
  var startY = crate.GetPosition(false).y;
  var lastY = startY;
  var still = 0;
  var samples = 0;
  var watch = Time.SetInterval(function () {
    var y = crate.GetPosition(false).y;
    samples += 1;
    if (Math.abs(y - startY) > 0.05 && Math.abs(y - lastY) < 0.002) still += 1;
    else still = 0;
    lastY = y;
    if (still >= 3 || samples > 400) {
      Time.StopInterval(watch);
      Logging.Log("rest-y=" + y.toFixed(3));
    }
  }, 0.1);
}
