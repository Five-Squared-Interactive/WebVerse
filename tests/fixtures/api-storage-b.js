// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: world B reads — WorldStorage is world-scoped (null), LocalStorage cross-world.
Logging.Log("B-ws=" + WorldStorage.GetItem("wkey"));
Logging.Log("B-ls=" + LocalStorage.GetItem("lkey"));
