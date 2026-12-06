// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: a throwing script — reported WITHOUT killing the
// world; later scripts still run.
Logging.Log("before-throw");
throw new Error("deliberate script error");
