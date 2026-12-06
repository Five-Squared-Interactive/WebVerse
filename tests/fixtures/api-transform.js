// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver — GetTransform (.forward/.right/.position) + Size + Euler
// + Delete-cascade. No pixels: the e2e polls the Logging testLog +
// worldState.registryCount. Mirrors the thirdpersoncharacter.js transform-read
// path (GetTransform().forward / .position on an authored entity).
function Run() {
  var box = Entity.GetByTag("box");
  if (box == null) {
    Logging.Log("nobox=1");
    return;
  }

  // SetEulerRotation (world, DEGREES). +90 yaw about Y.
  Logging.Log("euler-set=" + box.SetEulerRotation(new Vector3(0, 90, 0), false));

  // GetTransform snapshot: the corpus reads .forward / .right / .position.
  var t = box.GetTransform();
  // +90 yaw (LH Y-up): forward swings +Z -> +X, right swings +X -> -Z.
  Logging.Log("fwd-x=" + (Math.abs(t.forward.x - 1) < 0.01));
  Logging.Log("fwd-z=" + (Math.abs(t.forward.z) < 0.01));
  Logging.Log("right-z=" + (Math.abs(t.right.z + 1) < 0.01));
  Logging.Log("up-y=" + (Math.abs(t.up.y - 1) < 0.01));
  Logging.Log("pos-z=" + (Math.abs(t.position.z + 3) < 0.01)); // authored z=-3

  // GetEulerRotation round-trips the set value (degrees).
  Logging.Log("euler-y=" + (Math.abs(box.GetEulerRotation(false).y - 90) < 0.5));

  // Size is REAL-WORLD (absolute), DISTINCT from Scale (a multiplier).
  box.SetScale(new Vector3(5, 5, 5));
  Logging.Log("size-after-scale5=" + (Math.abs(box.GetSize().x - 5) < 0.5)); // 1m*5 = 5m
  Logging.Log("size-set=" + box.SetSize(new Vector3(2, 2, 2)));
  Logging.Log("size-abs=" + (Math.abs(box.GetSize().x - 2) < 0.3)); // absolute 2m, not 5*2

  // Delete-cascade over a script-built tree (parent -> child -> grandchild).
  var parent = ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, "grp", "grpid", null);
  var child = MeshEntity.CreateCube(parent, Color.white, Vector3.zero, Quaternion.identity, "childid", null);
  MeshEntity.CreateSphere(child, Color.white, Vector3.zero, Quaternion.identity, "grandid", null);
  Logging.Log("built=" + (Entity.Get("grpid") != null && Entity.Get("childid") != null && Entity.Get("grandid") != null));
  parent.Delete();
  Logging.Log("parent-gone=" + (Entity.Get("grpid") === null));
  Logging.Log("child-gone=" + (Entity.Get("childid") === null));
  Logging.Log("grand-gone=" + (Entity.Get("grandid") === null));

  Logging.Log("done=1");
}
Run();
