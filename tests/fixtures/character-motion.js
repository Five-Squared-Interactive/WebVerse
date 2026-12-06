// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver — CharacterEntity KINEMATIC motion (Move/Jump/
// SetPhysicalProperties). Driven from the e2e via the `key` inputevent (OnKey).
// The per-frame updateCharacters tick (the render loop) integrates the fall +
// jump arc. Observed via Logging (scriptReport.testLog) — no pixels.
Logging.Log("character-motion-start=1");

var characterID = "e2echar";
var character = CharacterEntity.Create(null, new Vector3(0, 5, 0), Quaternion.identity,
  Vector3.one, false, "e2echar", characterID, "OnCharLoaded");

function OnCharLoaded() {
  character = Entity.Get(characterID);
  character.SetVisibility(true, true);
  character.SetInteractionState(InteractionState.Physical);
  // SURFACE mode (gravitational=true) — gravity + grounding active.
  character.SetPhysicalProperties(new EntityPhysicalProperties(null, null, null, true, null));
  Logging.Log("character-motion-ready=1");
  // Let it fall + settle, then log the grounded Y (must NOT fall through the floor).
  // Settled is measured, not assumed after a fixed wait: each frame's step is capped,
  // so on a slow machine the fall from 5 m takes longer than it would in real time.
  whenSettled(4, function (y) {
    Logging.Log("grounded-y=" + y.toFixed(3));
  });
}

// Calls done(y) once the character has come down below `below` and its height has
// held still for half a second. After 15 s it calls done anyway, so a character
// that never settles (falling through the floor) is reported rather than waited on.
function whenSettled(below, done) {
  var last = null;
  var still = 0;
  var polls = 0;
  var timer = Time.SetInterval(function () {
    var y = character.GetPosition(false).y;
    polls++;
    still = last !== null && y < below && Math.abs(y - last) < 0.001 ? still + 1 : 0;
    last = y;
    if (still >= 5 || polls >= 150) {
      Time.StopInterval(timer);
      done(y);
    }
  }, 0.1);
}

function OnKey(k) {
  if (k === "m") {
    // Walk toward the wall at x=6 — the SAME collision as the player must STOP it.
    for (var i = 0; i < 60; i++) {
      character.Move(new Vector3(0.5, 0, 0));
    }
    var p = character.GetPosition(false);
    Logging.Log("blocked-x=" + p.x.toFixed(3));
  } else if (k === "j") {
    var pre = character.GetPosition(false).y;
    Logging.Log("pre-jump-y=" + pre.toFixed(3));
    Logging.Log("jump-accepted=" + (character.Jump(6) ? 1 : 0));
    // The apex is the highest point seen over the arc, read often, rather than one
    // reading at a fixed time, which a slow frame can land before the rise. Once the
    // character is back down (or after 5 s), it is let settle and its landing logged.
    var apex = pre;
    var polls = 0;
    var arc = Time.SetInterval(function () {
      var y = character.GetPosition(false).y;
      polls++;
      if (y > apex) apex = y;
      if ((apex > pre + 0.05 && y <= pre + 0.05) || polls >= 250) {
        Time.StopInterval(arc);
        Logging.Log("apex-y=" + apex.toFixed(3));
        whenSettled(pre + 1, function (l) {
          Logging.Log("land-y=" + l.toFixed(3));
        });
      }
    }, 0.02);
  } else if (k === "p") {
    // Record + return the physical properties (a guaranteed round-trip).
    character.SetPhysicalProperties(new EntityPhysicalProperties(0.1, null, 0.2, false, 2));
    var got = character.GetPhysicalProperties();
    Logging.Log("props=" + got.mass + "," + got.gravitational + "," + got.drag);
    // gravitational=false → FREE mode → it must NOT fall; log its held Y later.
    var heldStart = character.GetPosition(false).y;
    Logging.Log("free-start-y=" + heldStart.toFixed(3));
    Time.SetTimeout(function () {
      var h = character.GetPosition(false);
      Logging.Log("free-held-y=" + h.y.toFixed(3));
    }, 1.0);
  }
}
