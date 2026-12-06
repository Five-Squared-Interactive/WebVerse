// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: GetContext in the SECOND script file (cross-file sharing).
var c = Context.GetContext("shared");
Logging.Log("ctx-n=" + (c ? c.n : "MISSING"));
Logging.Log("ctx-label=" + (c ? c.label : "MISSING"));
