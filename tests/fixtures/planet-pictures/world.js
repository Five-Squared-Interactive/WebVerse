// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The planet pictures sample. This script alone says what time it is and where the sun is: the shell draws the
// planet's night lights where that sun is down, and the cloud map's picture for that time. Zoom out with the
// wheel to see the planet whole: the night lights show from above its air.

// The world's clock, a thousand times fast: the four cloud pictures go round every 21.6 seconds.
var RATE = 1000;
Time.SetWorldClock(Date.now() / 1000, RATE);

// The sun circles the planet's axis (+y) once every two minutes of the visitor's time, so the dark side comes
// round to wherever the visitor is looking. It starts behind the planet from the arrival point (the frame's +x).
var started = Date.now();
Time.OnFrame(function () {
  var angle = Math.PI + (2 * Math.PI * (Date.now() - started)) / 120000;
  Environment.SetSun(new Vector3(Math.cos(angle), 0.2, Math.sin(angle)));
});

// The card's Save button. The card's page cannot say "the visitor pressed": a message is never a press. It says
// only that the pointer is over its button, and this script asks the shell to take the visitor's next press over
// the card. When the shell has taken one, on the button, the file is saved.
var card = Entity.GetByTag('card');
var button = null;
var saves = 0;

function say(text) {
  Logging.Log('[planet-pictures] ' + text);
  if (card) card.PostMessage({ kind: 'status', text: text });
}

world.actions.on('card.said', function (data) {
  if (!card || !data || typeof data !== 'object') return;
  if (data.over === true && data.button) {
    // Where the button is on the card, as the card says: used only to tell a press on it from one beside it.
    button = data.button;
    card.TakeNextPress().then(function (at) {
      if (!at) return;
      var on = button && at.x >= button.left && at.x <= button.right && at.y >= button.top && at.y <= button.bottom;
      if (!on) return say('pressed beside the button: nothing saved');
      var clock = Time.GetWorldClock();
      var text = 'Saved from the planet pictures sample.\nWorld time: ' + new Date(clock.time * 1000).toISOString() + '\nRate: ' + clock.rate + '\n';
      File.Save('planet-pictures.txt', text, 'text/plain').then(function (saved) {
        saves += saved ? 1 : 0;
        say(saved ? 'saved (' + saves + ')' : 'not saved');
      });
    });
  }
  if (data.over === false) card.LeaveNextPress();
});
