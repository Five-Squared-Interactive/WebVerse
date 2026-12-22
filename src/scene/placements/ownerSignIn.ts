// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Under the WebVerse app, signing in for a world whose store names its own
 * pass issuer. The frame can sign nobody in, so it asks the page around it
 * on its port, and the page does the rest (outer/ownerSignIn.ts): it asks
 * the visitor in its own words, signs them in, and hands back a pass.
 *
 * Nothing is asked until the store refuses a request for want of standing,
 * and then once. From there this only waits. It draws no offer and takes
 * no press: the visitor answers the page, never the frame, so nothing the
 * frame sends could stand for their yes.
 *
 * Frame to page: `{ type: 'sign-in', id, issuer, audience, resource,
 * description }`. Page to frame: `{ type: 'sign-in', id, pass }`. The `id`
 * is this flow's own, so an answer to a view since closed is no answer to
 * the next. The pass is held here for this world's view alone.
 */
import type { PassFlow } from './passFlow';

/** The port the frame was started on, as this uses it. */
export interface OwnerPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener?(type: 'message', listener: (event: { data: unknown }) => void): void;
}

let nextId = 1;

/**
 * `base`, able to ask the page around the frame to sign the visitor in for the store at `resource`. No pass is
 * sought before `vouched` says the store vouches for this world.
 */
export function withOwnerSignIn(
  base: PassFlow,
  port: OwnerPort,
  o: { passIssuer: string; audience: string; resource: string; description: string; vouched: () => boolean; changed?: () => void },
): PassFlow {
  const id = nextId++;
  let pass: string | null = null;
  let asked = false;
  let disposed = false;
  const onMessage = (event: { data: unknown }): void => {
    const d = event.data as { type?: unknown; id?: unknown; pass?: unknown } | null;
    if (disposed || d === null || typeof d !== 'object' || d.type !== 'sign-in' || d.id !== id) return;
    if (typeof d.pass !== 'string' || d.pass === '') return;
    pass = d.pass;
    o.changed?.();
  };
  port.addEventListener('message', onMessage);
  return {
    token: () => base.token() ?? pass,
    trusted: () => base.trusted(),
    upstream: () => base.upstream(),
    begin: () => base.begin(),
    beginHere: (here) => base.beginHere(here),
    resume: () => base.resume(),
    idle: () => base.idle(),
    refused() {
      if (asked || disposed || !o.vouched() || base.token() !== null) return;
      asked = true;
      port.postMessage({ type: 'sign-in', id, issuer: o.passIssuer, audience: o.audience, resource: o.resource, description: o.description });
    },
    dispose() {
      disposed = true;
      pass = null;
      port.removeEventListener?.('message', onMessage);
      base.dispose();
    },
    ...(base.fromHost !== undefined ? { fromHost: base.fromHost } : {}),
  };
}
