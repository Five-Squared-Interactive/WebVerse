// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The world's own "physics": this script alone decides where the sun is, what time it is,
// and how lit the second box is. The shell only draws what it is told.

// The world's clock: the real date now, running a thousand times fast. The clouds race with it.
var RATE = 1000;
Time.SetWorldClock(Date.now() / 1000, RATE);

// A day of the world's time, in seconds: at a thousand times fast it passes in 86.4 seconds.
var DAY = 86400;
var dimmed = Entity.Get('dimmed');
var logged = -1;

Time.OnFrame(function () {
  var clock = Time.GetWorldClock();
  // The sun circles the planet's axis (+y) once a day, a little north of the equator. Noon at the
  // arrival point (the planet frame's +x) is when the angle is 0.
  var angle = 2 * Math.PI * ((clock.time % DAY) / DAY - 0.5);
  Environment.SetSun(new Vector3(Math.cos(angle), 0.2, Math.sin(angle)));

  // The second box passes through shade every twelve seconds of the visitor's time: lit, partly lit, dark.
  var phase = (Date.now() / 1000) % 12;
  var share = phase < 4 ? 1 : phase < 6 ? 1 - (phase - 4) / 2 : phase < 10 ? 0 : (phase - 10) / 2;
  if (dimmed) dimmed.SetSunlight(share);

  var second = Math.floor(Date.now() / 1000);
  if (second !== logged && second % 5 === 0) {
    logged = second;
    var sun = Environment.GetSun();
    Logging.Log('world time ' + new Date(clock.time * 1000).toISOString() + ' x' + clock.rate +
      ' | sun ' + sun.x.toFixed(2) + ',' + sun.y.toFixed(2) + ',' + sun.z.toFixed(2) +
      ' | dimmed box sunlight ' + (dimmed ? dimmed.GetSunlight().toFixed(2) : 'n/a'));
  }
});
