// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The script half of the actions fixture world. Registers for the actions the
// document's bindings, on-load and html panel fire, and logs what arrives so
// the e2e can read it off scriptReport.testLog without pixels.
world.actions.on('game.ready', function (data) {
  Logging.Log('ready:' + data.entity);
});
world.actions.on('game.use', function (data) {
  Logging.Log('use:' + data.button);
});
world.actions.on('panel.hello', function (data) {
  Logging.Log('panel:' + (data && data.msg));
});
// A script may not fire a built-in: the client ignores this with a warning.
world.actions.fire('veml.interact', null);
// Nobody handles this one: a legal no-op the log records as unhandled.
world.actions.fire('game.nobody', { n: 1 });
Logging.Log('registered');
