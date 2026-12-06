// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: a bigint crossing to a host bridge degrades sanely (no crash).
Logging.Log("typeof-bigint=" + (typeof 10n));
WorldStorage.SetItem("bk", 10n);
Logging.Log("bk=" + WorldStorage.GetItem("bk"));
Logging.Log("survived");
