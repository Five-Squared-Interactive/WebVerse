// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the tolerance/pollution guard: a forged / __proto__ id degrades
// sanely (null/false), never a crash, never a prototype reach.
function RunForged() {
  var forged = new BaseEntity("does-not-exist");
  Logging.Log("forged-transform=" + (forged.GetTransform() === null));
  Logging.Log("forged-size=" + (forged.GetSize() === null));
  Logging.Log("forged-setsize=" + (forged.SetSize(new Vector3(1, 1, 1)) === false));
  Logging.Log("forged-geteuler=" + (forged.GetEulerRotation(true) === null));
  Logging.Log("forged-seteuler=" + (forged.SetEulerRotation(new Vector3(0, 0, 0), true) === false));
  var proto = new BaseEntity("__proto__");
  Logging.Log("proto-transform=" + (proto.GetTransform() === null));
  Logging.Log("nopollute=" + (({}).polluted === undefined));
  Logging.Log("forged-done=1");
}
RunForged();
