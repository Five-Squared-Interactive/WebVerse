// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e fixture: every half second, try the two things consent gates — write
// and read back a remembered value, and ask where the visitor stands — and
// log what came back. Before the visitor answers, both are nothing; after
// an Allow, each works on the next probe.
var probes = 0;
function probe() {
  probes += 1;
  LocalStorage.SetItem('visits', String(probes));
  var stored = LocalStorage.GetItem('visits');
  var pos = Camera.GetPosition(false);
  Logging.Log('probe storage=' + (stored === null ? 'null' : 'ok') + ' position=' + (pos === null ? 'null' : 'ok'));
}
probe();
Time.SetInterval(probe, 0.5);
