// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — forged / hostile follower inputs must degrade sanely (no
// crash, no prototype pollution, the render loop keeps ticking).
Logging.Log("forged-start=1");

// Forged handles / null / prototype ids → false, never a throw.
var a = Camera.AddCameraFollower({ _id: "__proto__" });
var b = Camera.AddCameraFollower(null);
var c = Camera.AttachToEntity({ _id: "constructor" });
var d = Input.AddRigFollower(null);
var e = Input.AddRigFollower({ _id: "nonexistent" });
var f = Camera.RemoveCameraFollower({ _id: "nope" });
Logging.Log("forged-results=" + a + "," + b + "," + c + "," + d + "," + e + "," + f);

// No prototype pollution from the __proto__ follower id.
var probe = {};
Logging.Log("no-pollution=" + (probe.polluted === undefined));

// A follower whose target we Delete right away → the loop drops it (no crash).
var cube = MeshEntity.CreateCube(null, new Color(1, 0, 0, 1), new Vector3(0, 0, 3),
  Quaternion.identity, "victim", "OnVictimLoaded");
function OnVictimLoaded() {
  cube.SetVisibility(true);
  Camera.AddCameraFollower(cube);
  Input.AddRigFollower(cube);
  cube.PlaceCameraOn();
  cube.Delete(); // the follow loop must drop it + restore free-look, no crash
  Logging.Log("forged-ok=1");
}
