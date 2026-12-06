// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: script MUTATES the live scene. All observations via Logging
// (the e2e reads scriptReport.testLog — no pixels).

// (1) lookup a VEML-authored entity by tag.
var floor = Entity.GetByTag("floor");
Logging.Log("floortag=" + (floor ? floor.tag : "none"));

// (2) World.GetQueryParam — own param visible, reserved shell params excluded.
Logging.Log("lvl=" + World.GetQueryParam("level"));
Logging.Log("spawnparam=" + String(World.GetQueryParam("spawn")));

// (3) create a parent + child, reparent (entity-tree-on-demand), delete.
var parent = ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, "grp", "p-id", null);
var child = MeshEntity.CreateCube(null, Color.blue, new Vector3(1, 0, 0), Quaternion.identity, "child-id", null);
child.SetParent(parent);
Logging.Log("children=" + parent.GetChildren().length);
Logging.Log("parent=" + (child.GetParent() ? child.GetParent().id.ToString() : "none"));
child.Delete();
Logging.Log("afterdel=" + (Entity.Get("child-id") ? "exists" : "null"));

// (4) Camera teleport (the player).
Camera.SetPosition(new Vector3(5, 1.75, 5), false);
Logging.Log("cam=" + Camera.GetPosition(false).ToString());

// (5) a factory with a NAME-STRING onLoaded (fires on a subsequent tick).
globalThis.onCube = function (cube) {
  Logging.Log("created=" + cube.id.ToString());
  Logging.Log("hidden=" + cube.GetVisibility());
  cube.SetVisibility(true);
  Logging.Log("shown=" + cube.GetVisibility());
  cube.SetPosition(new Vector3(2, 1, 2), true);
  Logging.Log("pos=" + cube.GetPosition(true).ToString());
  Logging.Log("done=1");
};
MeshEntity.CreateCube(null, Color.red, new Vector3(0, 1, 0), Quaternion.identity, "cube-id", "onCube");
