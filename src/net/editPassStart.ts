// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Starting to ask a world's host for an edit pass (editPass.ts has the whole flow). Apart from the rest so the outer
 * page loads it only when a visitor asks to edit, and its first paint stays small.
 *
 * DOM-free.
 */
import { hostWorldOf, type EditFlow } from './editPass';

/** Where to ask for an edit pass for the world at `worldUrl`, with `challenge`, coming back to `returnTo`; null for any other world. */
export function editPassAddress(worldUrl: string, returnTo: string, challenge: string): string | null {
  const at = hostWorldOf(worldUrl);
  if (at === null) return null;
  return `${at.origin}/auth/edit-pass?world=${at.id}&challenge=${challenge}&return_to=${encodeURIComponent(returnTo)}`;
}

/** The parts of the browser's crypto a flow uses. */
type FlowCrypto = Pick<Crypto, 'getRandomValues' | 'subtle'>;

const base64url = (bytes: Uint8Array): string => {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/**
 * Starts asking for an edit pass for the world at `worldUrl`: only when `issuer`, the origin of the host this page
 * signs in at, is that world's host. The address to send the tab to, and the flow to keep; null otherwise, so a world
 * on any other host can never send the tab anywhere by asking to be edited.
 */
export async function startEditFlow(worldUrl: string, issuer: string | null, returnTo: string, now: number, crypto: FlowCrypto): Promise<{ address: string; flow: EditFlow } | null> {
  const at = hostWorldOf(worldUrl);
  if (at === null || at.origin !== issuer) return null;
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const address = editPassAddress(worldUrl, returnTo, challenge);
  return address === null ? null : { address, flow: { verifier, origin: at.origin, world: at.id, at: now } };
}
