// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: an infinite loop. The cooperative deadline MUST
// interrupt it so the tab is not frozen forever; the world still loads.
Logging.Log("runaway-start");
while (true) {}
