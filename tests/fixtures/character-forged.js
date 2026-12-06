// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — hostile / degenerate character-motion inputs degrade SANELY (no
// crash, no prototype pollution, the render loop keeps ticking). Observed via
// Logging + window.__webverse (loaded/frame) — no pixels.
Logging.Log("forged-start=1");

var charID = "forgedchar";
var character = CharacterEntity.Create(null, new Vector3(0, 5, 0), Quaternion.identity,
  Vector3.one, false, "forgedchar", charID, "OnLoaded");

function OnLoaded() {
  character = Entity.Get(charID);
  character.SetVisibility(true, true);
  character.SetPhysicalProperties(new EntityPhysicalProperties(null, null, null, true, null));
  Logging.Log("forged-ready=1");
}

function OnKey(k) {
  if (k === "1") {
    // A forged handle / a non-character (nothing to move) → false, no crash.
    var fake = new BaseEntity("does-not-exist");
    var r1 = fake.Move(new Vector3(1, 0, 0));
    var r2 = fake.Jump(5);
    var r3 = fake.SetPhysicalProperties(new EntityPhysicalProperties(null, null, null, true, null));
    var r4 = fake.GetPhysicalProperties();
    Logging.Log("forged-degrade=" + r1 + "," + r2 + "," + r3 + "," + (r4 === null));
  } else if (k === "2") {
    // A hostile props object must never pollute Object.prototype.
    character.SetPhysicalProperties(JSON.parse('{"__proto__":{"polluted":true}}'));
    var clean = ({}).polluted === undefined;
    Logging.Log("forged-nopollute=" + clean);
  } else if (k === "3") {
    // A Jump in progress, then Delete — the per-frame tick must drop it (no crash).
    character.Jump(6, false);
    character.Delete();
    var r = character.Move(new Vector3(1, 0, 0)); // now-deleted → false
    Logging.Log("forged-deleted-move=" + r);
  } else if (k === "4") {
    // A non-finite Move / a NaN Jump amount → safe no-op / false.
    var nan = character.Jump(NaN);
    Logging.Log("forged-nan-jump=" + nan);
  }
}
