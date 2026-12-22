// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The pass flow of a StraightFour frame whose host gives edit passes (net/editPass.ts). The frame signs nobody in
 * itself: it writes with the pass its host handed it for this world, and "sign in to edit" asks the host for one.
 * `here` is whether the host can ask this world's host for a pass at all: if not, the frame says it cannot sign the
 * visitor in to edit, and a store that has not vouched stays a refusal.
 */
import type { PassFlow } from './passFlow';
import type { StartMessage } from '../../host/portHost';

export function createHostPassFlow(o: { pass?: string; ask: () => void; here: boolean }): PassFlow {
  return {
    token: () => o.pass ?? null,
    trusted: () => o.here,
    upstream: () => null,
    begin: () => o.ask(),
    beginHere: () => o.ask(),
    resume: () => undefined,
    idle: () => Promise.resolve(),
    dispose: () => undefined,
    fromHost: o.here,
  };
}

/** What a frame's host said at start about editing: the edit pass it gave, and whether it can ask for one. */
export type EditStart = Pick<StartMessage, 'editPass' | 'edits'>;

/** The flow for a frame its host started with `start`: from the host only when it said it can ask for a pass. */
export function hostPassFlowFor(start: EditStart, ask: () => void): PassFlow {
  return createHostPassFlow({ ...(start.editPass ? { pass: start.editPass } : {}), ask, here: start.edits === true });
}
