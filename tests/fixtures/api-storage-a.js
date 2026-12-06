// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: world A writes WorldStorage (world-scoped) + LocalStorage (cross-world).
WorldStorage.SetItem("wkey", "world-A-value");
LocalStorage.SetItem("lkey", "local-A-value");
Logging.Log("A-wrote ws=" + WorldStorage.GetItem("wkey") + " ls=" + LocalStorage.GetItem("lkey"));
