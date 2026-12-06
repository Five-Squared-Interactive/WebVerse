// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — await MeshEntity.CreateCubeAsync resolves to a live handle
// registry-identical to the sync path (walkable/visible in worldState).
(async function () {
  var cube = await MeshEntity.CreateCubeAsync(null, Color.red, new Vector3(2, 1, 0), Quaternion.identity);
  cube.SetVisibility(true);
  Logging.Log('cube-id=' + cube.id.ToString());
  Logging.Log('cube-visible=' + cube.GetVisibility());
})();
