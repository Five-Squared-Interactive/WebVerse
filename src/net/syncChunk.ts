// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Everything a world that declares a synchronization service needs (VEML 4.0
 * §7), loaded only for such a world: the session, the socket that may be a
 * rendezvous, the ICE list, and the size check on brought avatars. A world
 * that declares none never fetches it.
 */
export { createWorldsyncSession, networkPose } from './worldsyncSession';
export { openRendezvousAware } from './rendezvousSocket';
export { resolveIceServers } from './iceServers';
export { AVATAR_MAX_BYTES, avatarFitsUnder } from './avatarSize';
export { sharedEntitiesOf } from './entityShare';

export type SyncChunkModule = typeof import('./syncChunk');
