// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the continuous move/look inputevents + the Input polling API.
// Observations via Logging (the e2e reads scriptReport.testLog; no pixels).
// Shared by continuous-input-world.veml (a target cube AHEAD → GetPointerRaycast
// hits it) and continuous-input-empty-world.veml (floor only → the crosshair,
// looking horizontally, hits nothing → GetPointerRaycast is null).

var ctx = {
  lastKeyW: null,   // edge-log GetKeyValue('w') so testLog stays bounded
  loggedMove: false,
  loggedRay: false,
  nullPolls: 0,     // consecutive null-raycast polls (avoids a transient miss)
};

// The continuous inputevents (payload = the raw x, y delta pair).
function OnMove(x, y) { Logging.Log("move=" + x + "," + y); }
function OnEndMove() { Logging.Log("endmove=1"); }
function OnLook(x, y) { Logging.Log("look=1"); }
function OnEndLook() { Logging.Log("endlook=1"); }

// Input.IsVR is a PROPERTY (no parens) — false in a desktop session.
Logging.Log("isvr=" + Input.IsVR);
// A forged/prototype key degrades to false (GetKeyValue uses a Set).
Logging.Log("forged-key=" + Input.GetKeyValue("__proto__"));

// A character-update poll loop (the corpus's Time.SetInterval idiom).
Time.SetInterval(function () {
  // GetMoveValue / GetLookValue — the live movement/look vectors.
  var m = Input.GetMoveValue();
  if (!ctx.loggedMove && (m.x !== 0 || m.y !== 0)) {
    ctx.loggedMove = true;
    Logging.Log("getmove=" + m.x + "," + m.y);
    var l = Input.GetLookValue();
    Logging.Log("getlook=" + (typeof l.x === "number" && typeof l.y === "number"));
  }
  // GetKeyValue — edge-logged (true while held, false on release).
  var kw = Input.GetKeyValue("w");
  if (kw !== ctx.lastKeyW) {
    ctx.lastKeyW = kw;
    Logging.Log("key-w=" + kw);
  }
  // GetPointerRaycast — the crosshair ray's nearest entity (handle-as-id), or null.
  if (!ctx.loggedRay) {
    var hit = Input.GetPointerRaycast();
    if (hit && hit.entity) {
      ctx.loggedRay = true;
      Logging.Log("raycast-ent=" + hit.entity.id.ToString());
      Logging.Log("raycast-hit=" + (hit.hitPoint != null));
    } else if (hit === null) {
      ctx.nullPolls += 1;
      if (ctx.nullPolls === 5) { // stable null (empty world) — not a transient miss
        ctx.loggedRay = true;
        Logging.Log("raycast-null=1");
      }
    }
  }
}, 0.05);

Logging.Log("input-ready=1");
