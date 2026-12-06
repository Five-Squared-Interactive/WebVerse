// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver — Environment.SetSolidColorSky + LightEntity setters +
// BaseEntity interaction state. No pixels: the e2e polls the
// Logging testLog + worldState.background. (SetSkyTexture is exercised by the
// separate api-sky-world so the color swap here stays observable.)
function Run() {
  // WORLD-level solid-color sky (drives the shell's environment system).
  var solid = Environment.SetSolidColorSky(new Color(1, 0, 0, 1));
  Logging.Log("solidsky=" + solid);

  // Light type swap (VEML-authored point light → directional) + properties.
  var sun = Entity.GetByTag("sun");
  if (sun != null) {
    Logging.Log("lighttype=" + sun.SetLightType(LightType.Directional));
    Logging.Log("lightprops=" + sun.SetLightProperties(new Color(0, 1, 0, 1), 0, 2));
  } else {
    Logging.Log("lighttype=nosun");
  }

  // Interaction state: Static honored, Hidden hides, Physical degrades.
  var scenery = Entity.GetByTag("scenery");
  if (scenery != null) {
    Logging.Log("static=" + scenery.SetInteractionState(InteractionState.Static));
    Logging.Log("getstate=" + scenery.GetInteractionState());
    scenery.SetInteractionState(InteractionState.Hidden);
    Logging.Log("hidden-vis=" + scenery.GetVisibility());
    scenery.SetInteractionState(InteractionState.Physical); // degrades, no throw
    Logging.Log("physical=" + scenery.GetVisibility());
    // Tolerance: a forged state string + SetLightType on a non-light → false.
    Logging.Log("forgedstate=" + scenery.SetInteractionState("__proto__"));
    Logging.Log("nonlight=" + scenery.SetLightType(LightType.Point));
  } else {
    Logging.Log("static=noscenery");
  }

  Logging.Log("done=1");
}
Run();
