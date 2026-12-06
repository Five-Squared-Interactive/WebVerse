// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A service worker that does nothing, for the frame spike: it exists so the
// spec can ask whether a sandboxed cross-site frame may register one at all.
// It handles no fetches, so registering it changes no request.
self.addEventListener('install', () => {
  self.skipWaiting();
});
