// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the full thirdpersoncharacter.js loop SHAPE, run end-to-end
// KINEMATICALLY (single-player): CharacterEntity.Create → PlaceCameraOn + offset
// → SetPhysicalProperties(gravitational=true) → a Time.SetInterval
// CharacterUpdate that reads Input.GetMoveValue + GetTransform().forward/.right and
// drives Move → Jump on the space key. Proves the corpus Move+Jump+PlaceCameraOn+
// GetTransform loop runs. Observed via Logging (scriptReport.testLog) — no pixels.
Logging.Log("corpus-start=1");

var charID = "corpuschar";
var character = CharacterEntity.Create(null, new Vector3(0, 3, 0), Quaternion.identity,
  Vector3.one, false, "corpuschar", charID, "OnLoaded");
var currentMotion = { x: 0, z: 0 };

function OnLoaded() {
  character = Entity.Get(charID);
  character.SetVisibility(true, true);
  character.SetInteractionState(InteractionState.Physical);
  character.SetPhysicalProperties(new EntityPhysicalProperties(null, null, null, true, null));
  // Desktop third-person camera: parent the camera to the character + offset.
  character.PlaceCameraOn();
  Camera.SetPosition(new Vector3(0, 1, -2), true);
  Logging.Log("corpus-ready=1");
  // NOTE: Time.SetInterval takes a closure OR a bare function-NAME string
  // (globalThis lookup), never a code-block string to evaluate; the
  // corpus's `Time.SetInterval(\`<code>\`, ...)` idiom adapts to the bare name here.
  Time.SetInterval("CharacterUpdate", 0.02);
}

// The thirdpersoncharacter CharacterUpdate: world motion from forward/right + the
// current move input; drive Move (physical mode).
function CharacterUpdate() {
  if (character == null) return;
  var mv = Input.GetMoveValue(); // the live continuous move (strafe, forward)
  var motion = {
    x: mv.y * 0.1 + currentMotion.x,
    z: -1 * mv.x * 0.1 + currentMotion.z,
  };
  var t = character.GetTransform();
  var world = new Vector3(
    t.forward.x * motion.x - t.right.x * motion.z,
    0,
    t.forward.z * motion.x - t.right.z * motion.z,
  );
  character.Move(world);
  Logging.Log("corpus-update=1");
}

// The move inputevent handler (currentMotion, the thirdpersoncharacter idiom).
function MoveCharacter(x, y) {
  currentMotion.x = y * 0.1;
  currentMotion.z = -1 * x * 0.1;
  Logging.Log("corpus-movecharacter=" + x + "," + y);
}
function EndMoveCharacter() {
  currentMotion.x = 0;
  currentMotion.z = 0;
}

function OnKey(k) {
  if (k === " " || k === "j") {
    character.Jump(1);
    Logging.Log("corpus-jump=1");
  }
}
