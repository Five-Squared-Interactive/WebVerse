// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture — a rejected promise is catchable and surfaces via console.error
// across the pumped tick (rejection propagation in a real browser). The async-
// factory SYNC-null reject path is unit/requirements-covered (needs an absent
// host; a real scene always creates the entity).
Promise.reject(new Error('boom')).catch(function (e) {
  console.error('caught=' + e.message);
  Logging.Log('caught=' + e.message);
});
