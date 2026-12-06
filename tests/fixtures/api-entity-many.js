// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: a script creating many entities respects the sandbox's
// deadline/memory limits — the world enters and every cube registers.
var n = 200;
for (var i = 0; i < n; i++) {
  var c = MeshEntity.CreateCube(null, Color.white, new Vector3(i % 20, 0, (i / 20) | 0), Quaternion.identity, "many-" + i, null);
  c.SetVisibility(true);
}
Logging.Log("many-created=" + n);
