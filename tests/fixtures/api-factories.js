// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E driver for the Character and UI entity factories. No pixels: the e2e
// polls the Logging testLog + worldState. Exercises the character (KINEMATIC,
// registry-identical, spawn-hidden, deferred onLoaded), the UI factories (Canvas +
// Button/Text/Image/Input, SetText/GetText live glyph content, button-click via
// the inputevent dispatch), the MakeScreenCanvas world-space degrade, plus the
// createAsync promise form (resolve + reject).

function OnBtnClick() {
  var label = Entity.Get("labelId");
  if (label != null) label.SetText("clicked");
  Logging.Log("btn-clicked=1");
}

function OnCharLoaded(ch) {
  // onLoaded fires on a subsequent tick with the reconstructed handle.
  Logging.Log("char-onloaded=" + (ch != null));
  var e = Entity.Get("heroId");
  // Registry-identical to a mesh: the character is in the registry + owns a mesh.
  Logging.Log("char-registered=" + (e != null));
  ch.SetVisibility(true); // reveal the KINEMATIC character (spawn-hidden until now)
}

function Run() {
  // CharacterEntity.Create (KINEMATIC; null mesh -> default capsule body;
  // tag BEFORE id). onLoaded is a NAME-string ("OnCharLoaded").
  CharacterEntity.Create(null, new Vector3(0, 1, 2), Quaternion.identity, Vector3.one,
    false, "hero", "heroId", "OnCharLoaded");
  // KINEMATIC: moveable by SetPosition (the free motion mode).
  var hero = Entity.Get("heroId");
  Logging.Log("char-move=" + hero.SetPosition(new Vector3(1, 1, 2), true));

  // CanvasEntity.Create (id BEFORE tag) + the world-space UI panel.
  var canvas = CanvasEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one,
    false, "panelId", "panel", null);
  Logging.Log("canvas-built=" + (canvas != null));

  // MakeScreenCanvas -> world-space degrade (succeeds; IsScreenCanvas false).
  Logging.Log("screen=" + canvas.MakeScreenCanvas());
  Logging.Log("isscreen=" + canvas.IsScreenCanvas());
  canvas.SetVisibility(true);

  var btn = ButtonEntity.Create(canvas, "OnBtnClick();", new Vector2(0.2, 0.5),
    new Vector2(0.2, 0.2), "btnId", "btn", null);
  var label = TextEntity.Create(canvas, "start", 20, new Vector2(0.6, 0.5),
    new Vector2(0.3, 0.1), "labelId", "label", null);
  var img = ImageEntity.Create(canvas, "sky-pano.jpg", new Vector2(0.8, 0.5),
    new Vector2(0.1, 0.1), "imgId", "img", null);
  var input = InputEntity.Create(canvas, new Vector2(0.5, 0.85), new Vector2(0.4, 0.1),
    "inputId", "input", null);
  btn.SetVisibility(true);
  label.SetVisibility(true);
  img.SetVisibility(true);
  input.SetVisibility(true);

  Logging.Log("btn-built=" + (Entity.Get("btnId") != null));
  Logging.Log("text-built=" + (Entity.Get("labelId") != null));
  Logging.Log("image-built=" + (Entity.Get("imgId") != null));
  Logging.Log("input-built=" + (Entity.Get("inputId") != null));

  // SetText/GetText live round-trip (the corpus's speedText.SetText/GetText).
  label.SetText("hello");
  Logging.Log("text-roundtrip=" + (label.GetText() === "hello"));
  input.SetText("typed");
  Logging.Log("input-roundtrip=" + (input.GetText() === "typed"));

  // The createAsync promise form resolves to a registry-identical handle.
  CanvasEntity.CreateAsync(null, Vector3.zero, Quaternion.identity, Vector3.one,
    false, "asyncId", "asyncPanel").then(function (h) {
      Logging.Log("async-ok=" + (h != null && Entity.Get("asyncId") != null));
    });

  // A FAILING async mesh create REJECTS catchably (the onError channel).
  MeshEntity.CreateAsync(null, "does-not-exist.glb", ["does-not-exist.glb"],
    Vector3.zero, Quaternion.identity, "badId").then(
      function () { Logging.Log("async-reject=false"); },
      function () { Logging.Log("async-reject=true"); }
    );

  Logging.Log("done=1");
}
Run();
