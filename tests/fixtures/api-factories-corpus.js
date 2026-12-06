// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — the CORPUS UI-creation path. Exercises the EXACT
// staticworld.js/loadingindicator.js call SHAPES (arg order + a ~14-element panel,
// the corpus size) to prove the flagship corpus UI-creation path runs end-to-end.
// Mirrors staticworld.js SetUpControls(): CanvasEntity.Create + MakeScreenCanvas,
// ButtonEntity.Create(parent, onClickString, posPct, sizePct, id, tag, onLoaded),
// ImageEntity.Create, TextEntity.Create + SetText/GetText. Respects the deadline.
function FinishControlsCanvas(cv) { cv.MakeScreenCanvas(); cv.SetVisibility(true); }
function FinishControl(e) { e.SetVisibility(true); }

function RunCorpus() {
  var controlsCanvasEntity = CanvasEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one,
    false, "WASDControls2", "WASDControls2", "FinishControlsCanvas");

  var upButton = ButtonEntity.Create(controlsCanvasEntity, "MoveCharacterOneStep(1, 0);",
    new Vector2(0.17, 0.64), new Vector2(0.1, 0.1), "Up2", "Up2", "FinishControl");
  ImageEntity.Create(upButton, "Images/arrow_up.png", new Vector2(0.5, 0.5),
    new Vector2(1, 1), "UpImage2", "UpImage2", "FinishControl");
  var downButton = ButtonEntity.Create(controlsCanvasEntity, "MoveCharacterOneStep(-1, 0);",
    new Vector2(0.17, 0.88), new Vector2(0.1, 0.1), "Down2", "Down2", "FinishControl");
  ImageEntity.Create(downButton, "Images/arrow_down.png", new Vector2(0.5, 0.5),
    new Vector2(1, 1), "DownImage2", "DownImage2", "FinishControl");
  var jumpButton = ButtonEntity.Create(controlsCanvasEntity, "LiftCharacterOneStep();",
    new Vector2(0.92, 0.76), new Vector2(0.1, 0.1), "Jump2", "Jump2", "FinishControl");
  TextEntity.Create(jumpButton, "Jump", 14, new Vector2(0.5, 0.5),
    new Vector2(1, 1), "JumpText2", "JumpText2", "FinishControl");
  var viewButton = ButtonEntity.Create(controlsCanvasEntity, "ToggleView();",
    new Vector2(0.92, 0.15), new Vector2(0.1, 0.1), "View2", "View2", "FinishControl");
  TextEntity.Create(viewButton, "View: unset", 14, new Vector2(0.5, 0.5),
    new Vector2(1, 1), "ViewText2", "ViewText2", "FinishControl");
  var speedText = TextEntity.Create(controlsCanvasEntity, "1", 20, new Vector2(0.93, 0.3),
    new Vector2(0.05, 0.05), "SpeedText2", "SpeedText2", "FinishControl");

  // The corpus reads back the speed value: parseFloat(speedText.GetText()).
  speedText.SetText("2");
  var speed = parseFloat(speedText.GetText());
  Logging.Log("corpus-speed=" + (speed === 2));
  Logging.Log("corpus-built=" + (Entity.GetByTag("WASDControls2") != null
    && Entity.GetByTag("Up2") != null && Entity.GetByTag("JumpText2") != null));
  Logging.Log("corpus-done=1");
}
RunCorpus();
