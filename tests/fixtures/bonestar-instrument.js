// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// An instrument camera on a spacecraft's nose, aimed at the Moon: shown on
// the cockpit console, and as a picture-in-picture where the view allows one.
var ship = Entity.GetByTag('spacecraft');
var moon = Entity.GetByTag('moon');
var screen = Entity.GetByTag('console-screen');

var instrument = Camera.Create({ fov: 2, near: 0.00001, far: 10000 });
if (instrument) {
  // 6 m ahead of the hull's center.
  instrument.AttachToEntity(ship, new Vector3(0, 0, 0.00006));
  instrument.LookAt(moon.GetPosition());
  instrument.ShowOnEntity(screen, { width: 1024, height: 1024 });
  instrument.SetRate(15);
}

// The pilot flips the instrument to a picture-in-picture; where that cannot be
// shown (a headset with no panel), it stays on the console.
function showPip() {
  if (!instrument.ShowInViewport(0.72, 0.04, 0.25, 0.25)) {
    instrument.ShowOnEntity(screen, { width: 1024, height: 1024 });
  }
}

// Zooming the main view as a telescope, and tilting the horizon.
function zoomIn() {
  ClientHints.Set('view.fov', '10');
}
function bank(degrees) {
  var r = (degrees * Math.PI) / 180;
  Camera.SetRotation(new Quaternion(0, 0, Math.sin(r / 2), Math.cos(r / 2)));
}
