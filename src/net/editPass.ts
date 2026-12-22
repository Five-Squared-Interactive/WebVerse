// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * An edit pass, as WebVerse gets one from a world's host. A world runs in StraightFour's frame, which holds no
 * sign-in, so a host that lets its worlds be edited here gives a pass for one world's store at a time.
 *
 * Only the host the page signs in at is asked, and only for a world it serves. The page makes a random verifier,
 * keeps it in the tab with the world and its host (the flow), and sends the tab to the host with the verifier's hash
 * (`<host>/auth/edit-pass?world=<id>&challenge=<hash>&return_to=<this page>`). Someone who may edit comes back with a
 * one-use ticket after the `#` (`edit-ticket=`), anyone else with `edit=refused`; the host names the world either way
 * (`world-url=`). The page takes the answer off its address before anything reads it, and acts on it only if this
 * tab started a flow for that very world at that host: it trades the ticket there, with the verifier
 * (`POST <host>/auth/edit-pass`), and keeps the pass only if it is for that world. A ticket seen anywhere else is
 * worthless without the verifier, and a return this tab did not ask for is ignored.
 *
 * The frame writes with the pass, and asks the host's vouching file with it, so the host vouches for that world alone.
 *
 * Asking a host for a pass (startEditFlow) is in editPassStart.ts, loaded only when a visitor asks to edit.
 *
 * Zero imports, DOM-free.
 */

/** A world's address on a host that gives edit passes: `<origin>/w/<id>/...`. */
const HOST_WORLD = /^\/w\/([A-Za-z0-9_-]{1,64})\//;
/** How long a flow the tab started is waited for. */
export const EDIT_FLOW_TTL_MS = 10 * 60_000;

/** The world at `worldUrl` on a host that gives edit passes: its host's origin and its id; null for any other. */
export function hostWorldOf(worldUrl: string): { origin: string; id: string } | null {
  let u: URL;
  try {
    u = new URL(worldUrl);
  } catch {
    return null;
  }
  const id = HOST_WORLD.exec(u.pathname)?.[1];
  // https, or this machine over plain http while developing.
  if (id === undefined || (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')))) return null;
  return { origin: u.origin, id };
}

/**
 * Where a visitor refused a private world signs in to see it: the world's own page on its host, asked to sign them
 * in. Only when `issuer`, the origin of the host this page signs in at, is that world's host; null otherwise, so a
 * world on any other host can never choose where its refusal sends the visitor.
 */
export function hostSignInAddress(worldUrl: string, issuer: string | null): string | null {
  const at = hostWorldOf(worldUrl);
  return at !== null && at.origin === issuer ? `${at.origin}/w/${at.id}?sign-in=now` : null;
}

/** What the tab keeps while it waits: the verifier, the host asked, the world, and when it asked. */
export interface EditFlow {
  verifier: string;
  origin: string;
  world: string;
  at: number;
}

/** A flow as it is kept in the tab. */
export function editFlowText(flow: EditFlow): string {
  return JSON.stringify(flow);
}

/** The flow kept in the tab, while it is fresh; null for none, a spoiled one, or one older than EDIT_FLOW_TTL_MS. */
export function keptEditFlow(text: string | null, now: number): EditFlow | null {
  if (text === null) return null;
  try {
    const f = JSON.parse(text) as Partial<Record<keyof EditFlow, unknown>>;
    if (typeof f.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(f.verifier)) return null;
    if (typeof f.origin !== 'string' || typeof f.world !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(f.world)) return null;
    if (typeof f.at !== 'number' || f.at > now || now - f.at > EDIT_FLOW_TTL_MS) return null;
    return { verifier: f.verifier, origin: f.origin, world: f.world, at: f.at };
  } catch {
    return null;
  }
}

/**
 * The trade a return calls for: this tab's own flow, at its host, for its world, which must be the world the host
 * named on the way back. Null for a return this tab did not start, or one that names another world or host.
 */
export function tradeFor(flow: EditFlow | null, worldUrl: string | null, ticket: string): { origin: string; ticket: string; verifier: string; world: string } | null {
  if (flow === null || worldUrl === null) return null;
  const at = hostWorldOf(worldUrl);
  if (at === null || at.origin !== flow.origin || at.id !== flow.world) return null;
  return { origin: flow.origin, ticket, verifier: flow.verifier, world: flow.world };
}

/** What came back from the host, and the fragment without it; null when the fragment carries neither. */
export interface EditReturn {
  ticket: string | null;
  refused: boolean;
  /** The fragment, leading `#` included, without the ticket or the refusal; empty when nothing else was in it. */
  rest: string;
}

/** A ticket or a refusal in a fragment, taken out of it. Never throws. */
export function takeEditReturn(fragment: string): EditReturn | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (raw === '') return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return null;
  }
  const ticket = params.get('edit-ticket');
  const refused = params.get('edit') === 'refused';
  if (ticket === null && !refused) return null;
  const kept: string[] = [];
  for (const [k, v] of params) if (k !== 'edit-ticket' && k !== 'edit') kept.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return { ticket: ticket && /^[A-Za-z0-9_-]{1,128}$/.test(ticket) ? ticket : null, refused, rest: kept.length > 0 ? `#${kept.join('&')}` : '' };
}

/** An edit pass as the host gives it: the pass, the world it is for, and until when (ms). */
export interface EditPass {
  pass: string;
  world: string;
  expires: number;
}

/**
 * The pass a ticket is good for, traded once at `origin` with the flow's verifier; null when it is not, or when the
 * host gives a pass for any world but `world`. Never throws.
 */
export async function tradeEditTicket(trade: { origin: string; ticket: string; verifier: string; world: string }, fetchImpl: typeof fetch): Promise<EditPass | null> {
  try {
    const res = await fetchImpl(`${trade.origin}/auth/edit-pass`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: new URLSearchParams({ ticket: trade.ticket, verifier: trade.verifier }).toString(),
    });
    if (!res.ok) return null;
    const got = (await res.json()) as { pass?: unknown; world?: unknown; expires?: unknown };
    if (got.world !== trade.world) return null;
    return typeof got.pass === 'string' && typeof got.world === 'string' && typeof got.expires === 'number' ? { pass: got.pass, world: got.world, expires: got.expires } : null;
  } catch {
    return null;
  }
}

const addressOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** `fetchImpl` sending `pass` as a bearer with a request for `origin`'s vouching file alone. */
export function withVouchingPass(fetchImpl: typeof fetch, origin: string, pass: string): typeof fetch {
  const vouching = `${origin}/.well-known/placement-writes.json`;
  return (input, init) => {
    if (addressOf(input) !== vouching) return fetchImpl(input, init);
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${pass}`);
    return fetchImpl(input, { ...init, headers });
  };
}
