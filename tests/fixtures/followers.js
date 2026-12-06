// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver — the camera & rig follower chain. A single script
// exercises all three follow directions, driven from the e2e via the `key`
// inputevent (OnKey). Character MOTION is not exercised — here the "character"
// (a script cube) is moved by SetPosition and the camera/rig FOLLOW it.
Logging.Log("followers-start=1");

var camFollower = null; // an entity that follows the CAMERA (AddCameraFollower)
var rigFollower = null; // an entity that follows the RIG (AddRigFollower)

// The third-person "character": camera rides it (PlaceCameraOn + offset).
var cube = MeshEntity.CreateCube(null, new Color(1, 0, 0, 1), new Vector3(0, 0, 3),
  Quaternion.identity, "cube", "OnCubeLoaded");

function OnCubeLoaded() {
  cube.SetVisibility(true);
  // Desktop third-person: parent the camera to the cube, offset 2 m behind + 1 up.
  cube.PlaceCameraOn();
  Camera.SetPosition(new Vector3(0, 1, -2), true);
  Logging.Log("followers-ready=1");
}

function OnKey(k) {
  if (k === "5") {
    // Move the "character" — the attached camera must TRACK it (+ offset).
    cube.SetPosition(new Vector3(10, 0, 10), false);
    Logging.Log("moved-cube=1");
  } else if (k === "6") {
    Camera.AttachToEntity(null); // detach → free-look restored
    Logging.Log("detached=1");
  } else if (k === "7") {
    camFollower = MeshEntity.CreateCube(null, new Color(0, 1, 0, 1), new Vector3(0, 0, 0),
      Quaternion.identity, "camfollow", "OnCamFollowerLoaded");
  } else if (k === "8") {
    rigFollower = MeshEntity.CreateCube(null, new Color(0, 0, 1, 1), new Vector3(0, 0, 0),
      Quaternion.identity, "rigfollow", "OnRigFollowerLoaded");
  } else if (k === "9") {
    // Disposed-guard: attach the camera to a temp entity, then Delete it — the
    // follow loop must drop it (no crash) + restore free-look.
    MeshEntity.CreateCube(null, new Color(1, 1, 0, 1), new Vector3(2, 0, 2),
      Quaternion.identity, "tmp", "OnTmpLoaded");
  }
}

function OnCamFollowerLoaded() {
  // Kept HIDDEN: a VISIBLE (walkable) cube co-located with the camera would
  // collide with the player capsule → a feedback loop pushing the player. The
  // node position still tracks the camera each frame (GetPosition reads it) —
  // the tracking is what we assert.
  Camera.AddCameraFollower(camFollower); // the ENTITY follows the camera
  Logging.Log("camfollower-ready=1");
}

function OnRigFollowerLoaded() {
  // Kept HIDDEN so the avatar-at-the-feet is not walkable (else the player would
  // ground on its own follower → a climb feedback loop). The node position still
  // tracks the rig each frame (GetPosition reads it) — the tracking is what we
  // assert. In the corpus the VR avatar is likewise hidden while rig-following.
  Input.AddRigFollower(rigFollower); // the ENTITY follows the rig (feet)
  Logging.Log("rigfollower-ready=1");
}

function OnTmpLoaded() {
  var tmp = Entity.GetByTag("tmp");
  tmp.PlaceCameraOn();
  tmp.Delete();
  Logging.Log("deleted-attach-target=1");
}

// Log the follower positions each tick so the e2e can assert they track the
// camera / the rig. A function closure captures the (reassigned) globals. Round
// to 2 dp for stable string compares.
Time.SetInterval(function () {
  if (camFollower != null) {
    var cf = camFollower.GetPosition(false);
    if (cf != null) Logging.Log("camfollow=" + Math.round(cf.x * 100) / 100 + "," + Math.round(cf.z * 100) / 100);
  }
  if (rigFollower != null) {
    var rf = rigFollower.GetPosition(false);
    if (rf != null) Logging.Log("rigfollow=" + Math.round(rf.x * 100) / 100 + "," + Math.round(rf.y * 100) / 100 + "," + Math.round(rf.z * 100) / 100);
  }
}, 0.1);
