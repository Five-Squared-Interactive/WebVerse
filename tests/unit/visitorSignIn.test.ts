// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Signing in on the page around StraightFour, so a world shows the visitor by their own name and avatar.
 *
 * The page holds no sign-in. It sends the tab to the sign-in its build names, which sends it back with a one-use
 * ticket after the `#`; the page takes the ticket off its address before anything reads it, trades it once for a
 * name and an avatar address, and keeps those two in the `visitor` area StraightFour is handed. The world is given
 * the name and avatar it could always be given, and nothing that signs anyone in.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SIGNED_IN_KEY,
  isSignedIn,
  keepVisitor,
  signInAddress,
  signInHref,
  signOut,
  takeTicket,
  tradeTicket,
} from '../../src/outer/visitorSignIn';
import { VISITOR_AVATAR_KEY, VISITOR_NAME_KEY, visitorAvatar } from '../../src/net/visitorIdentity';
import { createHostAreas, type AreaStorage } from '../../src/outer/hostAreas';

const WHO = 'https://signin.example/auth/who';
const WORN = 'https://files.example/avatars/k3j4.glb';
const TICKET = 'aB3_-'.repeat(8);

function memoryStore(): AreaStorage & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (k) => all.get(k) ?? null,
    setItem: (k, v) => void all.set(k, v),
    removeItem: (k) => void all.delete(k),
    key: (i) => [...all.keys()][i] ?? null,
    get length() {
      return all.size;
    },
  };
}
const metaDoc = (content: string | null) => ({
  querySelector: (s: string) => (s === 'meta[name="webverse-sign-in"]' && content !== null ? { getAttribute: () => content } : null),
});

describe('which sign-in the page offers', () => {
  it('the one its build names, an https address or http on this machine', () => {
    expect(signInAddress(metaDoc(WHO))).toBe(WHO);
    expect(signInAddress(metaDoc('http://localhost:8787/auth/who'))).toBe('http://localhost:8787/auth/who');
  });
  it('none without the meta, or with one that is not such an address: no Sign in is offered', () => {
    for (const c of [null, '', 'http://signin.example/auth/who', 'javascript:x', '/auth/who', 'https://u:p@signin.example/auth/who']) {
      expect(signInAddress(metaDoc(c)), String(c)).toBeNull();
    }
  });
  it('sends the tab there with the page address to come back to, the world in front included', () => {
    const page = 'https://app.example/?from=li#world-url=https%3A%2F%2Fw.example%2Fa';
    expect(signInHref(WHO, page)).toBe(`${WHO}?return_to=${encodeURIComponent(page)}`);
  });
});

describe('the ticket on the way back', () => {
  it('is taken off the address, and the rest of it is kept as it was', () => {
    expect(takeTicket(`#world-url=https%3A%2F%2Fw.example%2Fa&who=${TICKET}`)).toEqual({ ticket: TICKET, rest: '#world-url=https%3A%2F%2Fw.example%2Fa' });
    expect(takeTicket(`#who=${TICKET}`)).toEqual({ ticket: TICKET, rest: '' });
  });
  it('nothing when there is none, or it is not one', () => {
    expect(takeTicket('#world-url=x')).toBeNull();
    expect(takeTicket('')).toBeNull();
    expect(takeTicket('#who=short')).toBeNull();
    expect(takeTicket('#who=<script>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });

  it('is traded once, with no cookie, for a name and an avatar address held to the room rules', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init! });
      return new Response(JSON.stringify({ name: '  Dylan  ', avatar: WORN }), { status: 200 });
    };
    expect(await tradeTicket(WHO, TICKET, fetchImpl as typeof fetch)).toEqual({ name: 'Dylan', avatar: WORN });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(WHO);
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.body).toBe(TICKET);
    expect(calls[0]!.init.credentials).toBe('omit');
  });
  it('an avatar that is not https or is too long is no avatar; a long name is cut', async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    expect(await tradeTicket(WHO, TICKET, answer({ name: 'x'.repeat(60), avatar: 'http://files.example/a.glb' }))).toEqual({ name: 'x'.repeat(40) });
    expect(await tradeTicket(WHO, TICKET, answer({ avatar: `https://files.example/${'a'.repeat(2100)}` }))).toEqual({});
  });
  it('a refused or failed trade is nothing, and never throws', async () => {
    expect(await tradeTicket(WHO, TICKET, (async () => new Response('', { status: 404 })) as unknown as typeof fetch)).toBeNull();
    expect(
      await tradeTicket(WHO, TICKET, (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch),
    ).toBeNull();
  });
});

describe('what the page keeps', () => {
  it('the name and avatar in the visitor area StraightFour is handed, marked signed in, and nothing else', () => {
    const lasting = memoryStore();
    const areas = createHostAreas(lasting, null);
    keepVisitor(areas, { name: 'Dylan', avatar: WORN });
    expect(areas.snapshot(true, 'visitor')).toEqual({ [VISITOR_NAME_KEY]: 'Dylan', [VISITOR_AVATAR_KEY]: WORN, [SIGNED_IN_KEY]: '1' });
    expect(isSignedIn(areas)).toBe(true);
    // Whatever the ticket was, it is nowhere the page keeps.
    for (const v of lasting.all.values()) expect(v).not.toContain(TICKET);
  });
  it('a visitor with no avatar keeps none, even one from before', () => {
    const areas = createHostAreas(memoryStore(), null);
    areas.write(true, 'visitor', VISITOR_AVATAR_KEY, WORN);
    keepVisitor(areas, { name: 'Dylan' });
    expect(areas.snapshot(true, 'visitor')[VISITOR_AVATAR_KEY]).toBeUndefined();
  });
  it('signing out lets go of the name, the avatar and the mark: the visitor is anonymous again', () => {
    const areas = createHostAreas(memoryStore(), null);
    keepVisitor(areas, { name: 'Dylan', avatar: WORN });
    signOut(areas);
    expect(areas.snapshot(true, 'visitor')).toEqual({});
    expect(isSignedIn(areas)).toBe(false);
  });
});

describe('StraightFour wears the kept avatar', () => {
  const store = (v: string | null) => ({ getItem: (k: string) => (k === VISITOR_AVATAR_KEY ? v : null), setItem: () => undefined });
  it('an https address of at most 2048 characters, and nothing else', () => {
    expect(visitorAvatar(store(WORN))).toBe(WORN);
    expect(visitorAvatar(store(null))).toBeUndefined();
    expect(visitorAvatar(undefined)).toBeUndefined();
    expect(visitorAvatar(store('http://files.example/a.glb'))).toBeUndefined();
    expect(visitorAvatar(store(`https://files.example/${'a'.repeat(2100)}`))).toBeUndefined();
    expect(visitorAvatar(store('not an address'))).toBeUndefined();
  });
  it("the session takes it from the visitor area when the world's page gave none", () => {
    const source = readFileSync(join(__dirname, '../../src/scene/worldSession.ts'), 'utf8');
    expect(source).toMatch(/options\.visitorAvatar \?\? visitorAvatar\(hostStore\('visitor'\)\)/);
  });
});

describe('the page around StraightFour', () => {
  const source = readFileSync(join(__dirname, '../../src/outer/outerPage.ts'), 'utf8');
  const main = readFileSync(join(__dirname, '../../src/outer/outerMain.ts'), 'utf8');
  it('offers Sign in from the menu, only when the build names a sign-in', () => {
    expect(source).toMatch(/signInAddress\(doc\)/);
    expect(source).toMatch(/'outer-sign-in'/);
  });
  it('takes a ticket off its address before anything else reads it', () => {
    expect(main).toMatch(/takeTicket\(window\.location\.hash\)/);
    expect(main.indexOf('takeTicket(')).toBeLessThan(main.indexOf('mountOuterPage(window'));
  });
});
