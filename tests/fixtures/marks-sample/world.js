// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The script half of the marks sample: a craft flown round a circle, with the
// path behind it and ahead of it drawn as two lines set again every frame, a
// name carried by the craft, and a line joining the craft to a post.

var craft = Entity.GetByTag('craft');
var CENTER = new Vector3(0, 3, 26);
var RADIUS = 6;
var angle = 0;

function onCircle(a) {
  return new Vector3(CENTER.x + RADIUS * Math.cos(a), CENTER.y + Math.sin(a * 2), CENTER.z + RADIUS * Math.sin(a));
}

function arc(from, to, steps) {
  var points = [];
  for (var i = 0; i <= steps; i++) points.push(onCircle(from + ((to - from) * i) / steps));
  return points;
}

if (world.supports('marks')) {
  // Behind: solid. Ahead: dashed. Both in the world's own coordinates.
  var behind = Marks.CreateLine({ color: new Color(0.4, 0.7, 1, 1), width: 2 });
  var ahead = Marks.CreateLine({ color: new Color(0.4, 0.7, 1, 0.8), width: 2, dash: 8, gap: 6 });
  // Carried by the craft: it goes where the craft goes with no call from here.
  var name = Marks.CreateLabel({ entity: craft, text: 'Craft', point: new Vector3(0, 0.6, 0), color: new Color(1, 1, 1, 1) });
  // A link from a fixed post to the craft, drawn whatever is in front.
  var link = Marks.CreateLine({ color: new Color(1, 0.4, 0.4, 1), width: 1, dash: 4, occluded: false });
  var post = new Vector3(0, 0.2, 14);
  Marks.CreateLabel({ text: 'Post', point: post, anchor: 'below', size: 12 });
  // A ring of 360 points from a script, each its own colour.
  var ring = [];
  var colors = [];
  for (var i = 0; i < 360; i++) {
    var a = (i * Math.PI) / 180;
    ring.push(new Vector3(CENTER.x + 9 * Math.cos(a), 0.3, CENTER.z + 9 * Math.sin(a)));
    colors.push(new Color(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a), 1, 1));
  }
  Marks.CreatePoints({ points: ring, colors: colors, size: 3 });

  var seconds = 0;
  Time.OnFrame(function (dt) {
    seconds += dt;
    angle += dt * 0.5;
    var at = onCircle(angle);
    craft.SetPosition(at);
    behind.SetPoints(arc(angle - 2.5, angle, 60));
    ahead.SetPoints(arc(angle, angle + 2.5, 60));
    link.SetPoints([post, at]);
    name.SetText('Craft  ' + seconds.toFixed(0) + ' s');
  });
} else {
  Logging.Log('this client does not draw marks');
}
