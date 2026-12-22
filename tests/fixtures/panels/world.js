// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The panels sample: three pages, each told the world's count once a second
// and each answered alone when its visitor presses its button.
var pages = {
  left: Entity.GetByTag('left-card'),
  wall: Entity.GetByTag('wall-page'),
  // The right card is made here, not declared: same page, same rules.
  right: HTMLEntity.Create({ url: 'card.html?name=right', tag: 'right-card', screen: [0.76, 0.14, 0.22, 0.4], onMessage: 'card.right' }),
};
var seconds = 0;
var presses = { left: 0, wall: 0, right: 0 };

function tell(name, message) {
  var page = pages[name];
  return page ? page.PostMessage(message) : false;
}

function heard(name) {
  return function (data) {
    presses[name] += 1;
    Logging.Log('[panels] ' + name + ' said ' + JSON.stringify(data));
    // Only the page that spoke is answered.
    tell(name, { kind: 'answer', presses: presses[name], said: data });
    if (data && data.move === true && name !== 'wall') {
      // Move the card that asked to the other side of the view, and back.
      var rect = pages[name].GetScreen();
      if (rect) pages[name].SetScreen([0.98 - rect[0] - rect[2], rect[1], rect[2], rect[3]]);
    }
  };
}

world.actions.on('card.left', heard('left'));
world.actions.on('card.wall', heard('wall'));
world.actions.on('card.right', heard('right'));

setInterval(function () {
  seconds += 1;
  for (var name in pages) tell(name, { kind: 'tick', seconds: seconds, you: name });
}, 1000);
