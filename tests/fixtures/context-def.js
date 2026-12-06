// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: DefineContext in the FIRST script file of the world.
Context.DefineContext("shared", { n: 42, label: "hello" });
Logging.Log("defined");
