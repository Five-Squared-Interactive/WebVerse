// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the thirdpersoncharacter.js-style character-INPUT-read
// path: the `move`/`look` inputevents drive MoveCharacter/LookCharacter, and a
// Time.SetInterval CharacterUpdate branches on Input.IsVR + reads Input.GetMoveValue
// (the EXACT shape the corpus uses). Character MOTION is covered elsewhere — this
// proves only that the input-READ path runs end-to-end. Observations via Logging.

var mode = "desktop";
var currentMotion = { x: 0, z: 0 };

// The corpus's MoveCharacter(x, y): currentMotion.x = y * mult; .z = -x * mult.
function MoveCharacter(x, y) {
  currentMotion.x = y;
  currentMotion.z = -1 * x;
  Logging.Log("MoveCharacter=" + x + "," + y);
}
function EndMoveCharacter() {
  currentMotion = { x: 0, z: 0 };
  Logging.Log("EndMoveCharacter=1");
}
function LookCharacter(x, y) { Logging.Log("LookCharacter=1"); }
function EndLookCharacter() { Logging.Log("EndLookCharacter=1"); }

// The corpus CharacterUpdate branch (Input.IsVR + GetMoveValue), motion elided.
var loggedBranch = false;
function CharacterUpdate() {
  if (mode === "vr" || Input.IsVR) {
    if (!loggedBranch) { loggedBranch = true; Logging.Log("branch=vr"); }
  } else if (!Input.IsVR) {
    if (!loggedBranch) {
      loggedBranch = true;
      var m = Input.GetMoveValue();
      Logging.Log("branch=desktop");
      Logging.Log("corpus-move=" + m.x + "," + m.y);
    }
  }
}
Time.SetInterval(function () { CharacterUpdate(); }, 0.05);

Logging.Log("corpus-ready=1");
