// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — Environment.SetSkyTexture drives the EXISTING panorama path
// (a live color→panorama sky swap). No pixels: the e2e polls the testLog +
// worldState.background.kind/panorama.
function Run() {
  // Resolves against the world URL → dist/fixtures/assets/panorama.png.
  var ok = Environment.SetSkyTexture("assets/panorama.png");
  Logging.Log("skytex=" + ok);
  Logging.Log("done=1");
}
Run();
