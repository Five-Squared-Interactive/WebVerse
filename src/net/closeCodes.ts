// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The close code a room's connection ends with when the tab holding the room is gone without handing it on: its
 * tab closed or died, and the others noticed from their side. In the range WebSocket leaves to applications, so it
 * is never mistaken for a network's own close.
 */
export const HOLDER_GONE_CLOSE = 4001;
