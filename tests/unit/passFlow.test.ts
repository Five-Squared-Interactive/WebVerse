// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The pass flow tells whoever made it when it has a pass, so a page that
// waits on one (the placements view: its sign-in notice, its edit bar, the
// menu's Build tab) moves on the moment the sign-in finishes, not at the
// visitor's next click or key.

import { describe, expect, it, vi } from 'vitest';
import { createPassFlow } from '../../src/scene/placements/passFlow';
import { usePassIssuer, upstreamTokenKey, type KeyStore } from '../../src/scene/planet/signIn';

const ID = 'https://id.example';
const PASSES = 'https://passes.example';
const store = (): KeyStore => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

function flow(answer: number) {
  const keep = store();
  const pending = store();
  // Signed in upstream in this tab already, and this pass issuer chosen: begin() exchanges at once.
  pending.setItem(upstreamTokenKey(ID, 'shell'), 'upstream-token');
  usePassIssuer(pending, PASSES);
  const changed = vi.fn();
  const fetchImpl = async (url: string) => {
    if (url === `${ID}/.well-known/openid-configuration`) return new Response(JSON.stringify({ issuer: ID, authorization_endpoint: `${ID}/authorize`, token_endpoint: `${ID}/token` }));
    if (url === `${PASSES}/token`) return new Response(JSON.stringify(answer === 200 ? { access_token: 'the-pass' } : { error: 'invalid_target' }), { status: answer });
    return new Response('{}', { status: 404 });
  };
  const f = createPassFlow({
    passIssuer: PASSES,
    audience: 'shell-client',
    resource: 'https://wos.example',
    fetchImpl,
    vouched: () => true,
    say: () => {},
    keep,
    pending,
    shellBase: 'https://shell.example/',
    shellSignIn: async () => ({ issuer: ID, clientId: 'shell', passIssuers: [{ issuer: PASSES, tokenEndpoint: `${PASSES}/token` }] }),
    changed,
  });
  return { f, changed };
}

describe('signing in in place, without a popup', () => {
  it('goes to the issuer from this page and back, then exchanges once the store vouches', async () => {
    const keep = store();
    const pending = store();
    let vouched = false;
    const went: string[] = [];
    const fetchImpl = async (url: string) => {
      if (url === `${ID}/.well-known/openid-configuration`) return new Response(JSON.stringify({ issuer: ID, authorization_endpoint: `${ID}/authorize`, token_endpoint: `${ID}/token` }));
      if (url === `${ID}/token`) return new Response(JSON.stringify({ access_token: 'upstream-token', expires_in: 3600 }));
      if (url === `${PASSES}/token`) return new Response(JSON.stringify({ access_token: 'the-pass' }));
      return new Response('{}', { status: 404 });
    };
    const make = () =>
      createPassFlow({
        passIssuer: PASSES,
        audience: 'shell-client',
        resource: 'https://wos.example',
        fetchImpl,
        vouched: () => vouched,
        say: () => {},
        keep,
        pending,
        shellBase: 'https://shell.example/',
        shellSignIn: async () => ({ issuer: ID, clientId: 'shell', passIssuers: [{ issuer: PASSES, tokenEndpoint: `${PASSES}/token` }] }),
        navigate: (url) => void went.push(url),
      });
    // On the world's page, the store vouching as it does before any sign-in: go to the issuer, keeping where to come back to.
    vouched = true;
    const first = make();
    first.beginHere('https://shell.example/w/w_1');
    await first.idle();
    expect(went).toHaveLength(1);
    const there = new URL(went[0]!);
    expect(there.origin + there.pathname).toBe(`${ID}/authorize`);
    expect(pending.getItem('webverse:sign-in-return-to')).toBe('https://shell.example/w/w_1');
    first.dispose();
    // The return page kept what came back; the world's page loads again and finishes it, before the store has vouched again.
    vouched = false;
    pending.setItem('webverse:sign-in-returned', JSON.stringify({ type: 'sign-in:return', code: 'c1', state: there.searchParams.get('state'), error: null }));
    const second = make();
    await second.idle();
    expect(pending.getItem('webverse:sign-in-returned')).toBeNull();
    expect(second.token()).toBeNull();
    vouched = true;
    second.resume();
    await second.idle();
    expect(second.token()).toBe('the-pass');
    second.dispose();
  });
});

describe('the pass flow', () => {
  it('says when it has a pass', async () => {
    const { f, changed } = flow(200);
    expect(f.token()).toBeNull();
    f.begin();
    await f.idle();
    expect(f.token()).toBe('the-pass');
    expect(changed).toHaveBeenCalledTimes(1);
    f.dispose();
  });

  it('says nothing when the exchange is refused', async () => {
    const { f, changed } = flow(400);
    f.begin();
    await f.idle();
    expect(f.token()).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    f.dispose();
  });
});
