// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — hostile-input hardening for the remaining factories. A forged /
// __proto__ id, a non-text SetText, a non-canvas MakeScreenCanvas all degrade to
// false/null — no crash, no prototype pollution. Runs AFTER api-factories.js.
function RunForged() {
  var forged = new BaseEntity("forged-does-not-exist");
  Logging.Log("forged-settext=" + (forged.SetText("x") === false));
  Logging.Log("forged-gettext=" + (forged.GetText() === null));
  Logging.Log("forged-screen=" + (forged.MakeScreenCanvas() === false));
  Logging.Log("forged-isscreen=" + (forged.IsScreenCanvas() === false));

  var proto = new BaseEntity("__proto__");
  Logging.Log("proto-settext=" + (proto.SetText("y") === false));

  // A hostile create-spec (a __proto__ tag) must not pollute Object.prototype.
  CanvasEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, null, "__proto__", null);
  Logging.Log("nopollute=" + (({}).polluted === undefined));

  // SetText on a non-text entity (the created canvas) -> false.
  var cv = Entity.GetByTag("panel");
  if (cv != null) Logging.Log("canvas-settext=" + (cv.SetText("z") === false));

  Logging.Log("forged-done=1");
}
RunForged();
