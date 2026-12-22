// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Three blocks: save a text file, open a file, save a camera's picture.
// Each press of a block makes one File call; what came of it is written on
// the sign and logged.
var sign = null;
var canvas = CanvasEntity.Create(null, new Vector3(0, 2.05, 5), Quaternion.identity, new Vector3(4.4, 0.5, 1), false, 'files-sign', 'files-sign', null);
if (canvas) {
  sign = TextEntity.Create(canvas, 'Press a block: green saves text, blue opens a file, orange saves a picture', 28, new Vector2(0.5, 0.5), new Vector2(0.96, 0.8), 'files-sign-text', 'files-sign-text', null);
  canvas.SetVisibility(true);
  if (sign) sign.SetVisibility(true);
}

function say(text) {
  Logging.Log(text);
  if (sign) sign.SetText(text);
}

// The world's own camera, looking at the blocks from the visitor's right, shown on the screen above the sign.
var instrument = Camera.Create({ position: new Vector3(4, 2.2, 1.5), fov: 50 });
if (instrument) {
  instrument.LookAt(new Vector3(0, 1, 5));
  instrument.ShowOnEntity(Entity.Get('camera-screen'), { width: 640, height: 360 });
  instrument.SetRate(15);
}

var presses = 0;

function saveText() {
  var lines = ['time,value'];
  for (var i = 0; i < 5; i++) lines.push(i + ',' + (i * i));
  File.Save('telemetry.csv', lines.join('\n') + '\n', 'text/csv').then(function (saved) {
    say(saved ? 'Saved telemetry.csv' : 'Not saved');
  });
}

function openFile() {
  File.Open(['text/plain', 'text/csv', 'application/json', 'application/octet-stream'], 'bytes').then(function (file) {
    say(file ? 'Opened ' + file.name + ' (' + file.size + ' bytes)' : 'Nothing opened');
  });
}

function savePicture() {
  if (!instrument) { say('No camera'); return; }
  instrument.Capture({ width: 1280, height: 720 }).then(function (picture) {
    if (!picture) { say('No picture taken'); return null; }
    return File.Save('instrument.png', picture).then(function (saved) {
      picture.Release();
      say(saved ? 'Saved instrument.png (' + picture.width + ' x ' + picture.height + ')' : 'Picture not saved');
    });
  });
}

world.actions.on('files.press', function (data) {
  presses++;
  var id = data && data.entity;
  if (id === 'save-text') saveText();
  else if (id === 'open-file') openFile();
  else if (id === 'save-picture') savePicture();
});

// A dialog the visitor did not ask for is refused: this one, made as the world loads, never shows.
File.Save('unasked.txt', 'This file is never offered.').then(function (saved) {
  Logging.Log('unasked=' + saved);
});
Logging.Log('files-world ready, limits=' + JSON.stringify(File.GetLimits()));
