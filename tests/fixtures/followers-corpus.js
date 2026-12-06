// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the CORPUS third-person CAMERA path (thirdpersoncharacter.js /
// vrcharacter.js call SHAPES). Character MOTION is covered elsewhere; here the
// character is a kinematic CharacterEntity moved by SetPosition, and the camera
// follows it (desktop third-person) exactly as the corpus wires it.
Logging.Log("corpus-start=1");

// The corpus's null-mesh kinematic character (default capsule body).
var character = CharacterEntity.Create(null, new Vector3(0, 0, 0),
  Quaternion.identity, Vector3.one, false, "hero", null, "FinishLoadingCharacter");

function FinishLoadingCharacter() {
  character.SetVisibility(true);
  // Desktop third-person offset — the exact corpus shape.
  character.PlaceCameraOn();
  Camera.SetPosition(new Vector3(0, 1, -2), true);
  Logging.Log("corpus-ready=1");
}

function OnKey(k) {
  if (k === "5") {
    // Move the character (SetPosition — the "free" motion mode, not Move).
    character.SetPosition(new Vector3(6, 0, 8), false);
    Logging.Log("corpus-moved=1");
  } else if (k === "6") {
    // The corpus's VR branch: RemoveRigFollower → PlaceCameraOn (desktop toggle).
    Input.AddRigFollower(character);
    Input.RemoveRigFollower(character);
    Camera.AddCameraFollower(character);
    Camera.RemoveCameraFollower(character);
    Logging.Log("corpus-toggle=1");
  }
}
