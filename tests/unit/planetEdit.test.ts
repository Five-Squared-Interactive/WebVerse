// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Digging and placing blocks on a planet whose host lets visitors edit: what
 * the planet offers, what the world's hints ask, what the shell sends, and
 * how it hears of changes.
 */
import { describe, expect, it } from 'vitest';
import { HINT_DEFAULTS, validateHint } from '../../src/veml/clientHintsVocabulary';
import {
  changeOf,
  decodeNodes,
  editAskOf,
  readPlanetEdit,
  sendEdit,
  type PlanetEditOffer,
} from '../../src/scene/planet/planetEdit';

const DESC = 'https://planet.example/w/planet.json';

const described = {
  format: 'planet/1',
  terrain: 'terrain/tileset.json',
  surface: {
    scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
    areas: [
      {
        slot: 'pz,0,1',
        region: 'pz-0-1',
        chunks: 'area/pz-0-1/chunk/{x}_{y}_{z}.glb',
        nodes: 'area/pz-0-1/nodes/{x}_{y}_{z}.json',
        icons: 'area/pz-0-1/block/{name}.png',
        node: 'https://wos.example/area/pz-0-1/node/{x}_{y}_{z}',
      },
    ],
  },
  edit: { policy: 'signed-in', issuer: 'https://id.example/', reach: 6, blocks: 'blocks.json' },
  changes: { type: 'worldsync', address: 'wss://sync.example/', session: 'planet' },
};

describe('the hints a world steers editing with', () => {
  it('registers edit, reach, blocks, the bar, the menu and the keys, each auto by default', () => {
    for (const n of ['planet.edit', 'planet.reach', 'planet.blocks', 'planet.edit-bar', 'planet.edit-menu', 'planet.edit-keys'] as const) {
      expect(HINT_DEFAULTS[n]).toBe('auto');
    }
    expect(validateHint('planet.edit', 'dig')).toEqual({ ok: true, value: 'dig' });
    expect(validateHint('planet.edit', 'both')).toEqual({ ok: true, value: 'both' });
    expect(validateHint('planet.edit', 'smash').ok).toBe(false);
    expect(validateHint('planet.reach', '7.5')).toEqual({ ok: true, value: '7.5' });
    expect(validateHint('planet.reach', '200')).toEqual({ ok: true, value: '64', reason: 'out-of-range' });
    expect(validateHint('planet.edit-bar', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.edit-menu', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.blocks', 'mcl_core:stone mcl_core:cobble')).toEqual({ ok: true, value: 'mcl_core:stone mcl_core:cobble' });
    expect(validateHint('planet.edit-keys', 'mouse-left mouse-right i')).toEqual({ ok: true, value: 'mouse-left mouse-right i' });
  });
});

describe('what the planet offers', () => {
  it('reads the policy, the issuer, the reach, the offered list and the changes room, and each area’s nodes, icons and writes', () => {
    const e = readPlanetEdit(described, DESC)!;
    expect(e.policy).toBe('signed-in');
    expect(e.issuer).toBe('https://id.example/');
    expect(e.reach).toBe(6);
    expect(e.blocks).toBe('https://planet.example/w/blocks.json');
    expect(e.changes).toEqual({ address: 'wss://sync.example/', session: 'planet' });
    const a = e.areas.get('pz,0,1')!;
    expect(a.region).toBe('pz-0-1');
    expect(a.nodes(16, 0, -32)).toBe('https://planet.example/w/area/pz-0-1/nodes/16_0_-32.json');
    expect(a.icon('mcl_core:stone')).toBe('https://planet.example/w/area/pz-0-1/block/mcl_core%3Astone.png');
    expect(a.node(-4, 20, 7)).toBe('https://wos.example/area/pz-0-1/node/-4_20_7');
  });

  it('offers nothing when the planet says nothing of editing, or lets nobody', () => {
    expect(readPlanetEdit({ ...described, edit: undefined }, DESC)).toBeUndefined();
    expect(readPlanetEdit({ ...described, edit: { policy: 'nobody' } }, DESC)).toBeUndefined();
  });

  it('reads the planet’s own client at its issuer, and nothing else of signing in', () => {
    const withSignIn = { ...described, edit: { ...described.edit, signIn: { clientId: 'planet-client', authorize: 'https://evil.example/a', token: 'https://evil.example/t' } } };
    expect(readPlanetEdit(withSignIn, DESC)!.signIn).toEqual({ clientId: 'planet-client' });
    expect(readPlanetEdit(described, DESC)!.signIn).toBeUndefined();
    expect(readPlanetEdit({ ...described, edit: { ...described.edit, signIn: { clientId: '' } } }, DESC)!.signIn).toBeUndefined();
  });

  it('reads an area’s wake route only on the write origin and in the node route’s own shape; any other is read as absent', () => {
    const withWake = (wake: unknown) => {
      const d = JSON.parse(JSON.stringify(described));
      d.surface.areas[0].wake = wake;
      return readPlanetEdit(d, DESC)!.areas.get('pz,0,1')!;
    };
    expect(readPlanetEdit(described, DESC)!.areas.get('pz,0,1')!.wake).toBeUndefined();
    expect(withWake('https://wos.example/area/pz-0-1/wake').wake).toBe('https://wos.example/area/pz-0-1/wake');
    // Elsewhere than the write origin, another region's, with a query, or not a string: a pass goes nowhere else.
    expect(withWake('https://evil.example/area/pz-0-1/wake').wake).toBeUndefined();
    expect(withWake('https://wos.example/area/pz-0-0/wake').wake).toBeUndefined();
    expect(withWake('https://wos.example/area/pz-0-1/wake?x=1').wake).toBeUndefined();
    expect(withWake(7).wake).toBeUndefined();
  });

  it('reads nodes and icons only from the description’s own origin', () => {
    const elsewhere = JSON.parse(JSON.stringify(described));
    elsewhere.surface.areas[0].nodes = 'https://evil.example/n/{x}_{y}_{z}.json';
    expect(readPlanetEdit(elsewhere, DESC)!.areas.has('pz,0,1')).toBe(false);
  });
});

describe('what the world asks of the shell', () => {
  const offer: PlanetEditOffer = { policy: 'signed-in', reach: 6, blocks: ['a:stone', 'a:wood', 'a:glass'], signedIn: true };
  const hints = (set: Record<string, string>) => (n: string) => set[n] ?? 'auto';

  it('offers digging and placing, the planet’s reach and its blocks, with the bar, the menu and the default keys, when the world says auto', () => {
    expect(editAskOf(hints({}), offer)).toEqual({
      dig: true,
      place: true,
      reach: 6,
      blocks: ['a:stone', 'a:wood', 'a:glass'],
      bar: true,
      menu: true,
      keys: { dig: 'mouse-left', place: 'mouse-right', menu: 'e' },
    });
  });

  it('offers nothing to a visitor who is not signed in, and nothing when the world says none', () => {
    expect(editAskOf(hints({}), { ...offer, signedIn: false })).toMatchObject({ dig: false, place: false });
    expect(editAskOf(hints({ 'planet.edit': 'none' }), offer)).toMatchObject({ dig: false, place: false });
  });

  it('follows the world’s hints: only digging, a shorter reach, fewer blocks, no bar or menu, other keys', () => {
    const a = editAskOf(
      hints({ 'planet.edit': 'dig', 'planet.reach': '3', 'planet.blocks': 'a:wood a:nope', 'planet.edit-bar': 'none', 'planet.edit-menu': 'none', 'planet.edit-keys': 'mouse-left q i' }),
      offer,
    );
    expect(a).toEqual({ dig: true, place: false, reach: 3, blocks: ['a:wood'], bar: false, menu: false, keys: { dig: 'mouse-left', place: 'q', menu: 'i' } });
    // A world never reaches past the planet: the planet's server would refuse it.
    expect(editAskOf(hints({ 'planet.reach': '40' }), offer).reach).toBe(6);
    expect(editAskOf(hints({ 'planet.edit': 'place' }), offer)).toMatchObject({ dig: false, place: true });
  });
});

describe('the edit sent', () => {
  it('is a session write: the visitor’s token, the node expected as a quoted tag, and where they stand', async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      sent.push({ url, init: init! });
      return new Response(JSON.stringify({ applied: true, node: 'a:stone' }), { status: 200 });
    };
    const out = await sendEdit(fetchImpl, { url: 'https://wos.example/area/pz-0-1/node/1_2_3', writeOrigin: 'https://wos.example', token: 'T', op: 'place', expect: 'air', node: 'a:stone', variant: 0, from: [1, 3.6, 5] });
    expect(out).toEqual({ result: 'applied', node: 'a:stone' });
    expect(sent[0]!.init.method).toBe('PUT');
    expect(new Headers(sent[0]!.init.headers).get('authorization')).toBe('Bearer T');
    expect(new Headers(sent[0]!.init.headers).get('if-match')).toBe('"air"');
    expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ node: 'a:stone', variant: 0, from: [1, 3.6, 5] });
    await sendEdit(fetchImpl, { url: 'https://wos.example/area/pz-0-1/node/1_2_3', writeOrigin: 'https://wos.example', token: 'T', op: 'dig', expect: 'a:dirt', from: [1, 3.6, 5] });
    expect(sent[1]!.init.method).toBe('DELETE');
  });

  it('reads the planet’s answer as applied, accepted, or refused with its reason', async () => {
    const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    const edit = { url: 'https://wos.example/area/pz-0-1/node/0_0_0', writeOrigin: 'https://wos.example', token: 'T', op: 'dig' as const, expect: 'a:dirt', from: [0, 0, 0] as [number, number, number] };
    expect(await sendEdit(answer(202, { accepted: true }), edit)).toEqual({ result: 'accepted' });
    expect(await sendEdit(answer(403, { reason: 'protected' }), edit)).toEqual({ result: 'refused', reason: 'protected' });
    expect(await sendEdit(answer(412, { reason: 'changed', node: 'a:stone' }), edit)).toEqual({ result: 'refused', reason: 'changed', node: 'a:stone' });
    expect(await sendEdit(answer(401, { code: 'UNAUTHENTICATED' }), edit)).toEqual({ result: 'refused', reason: 'sign-in' });
    expect(await sendEdit(answer(503, {}), edit)).toEqual({ result: 'refused', reason: 'unavailable' });
    expect(await sendEdit(async () => { throw new Error('offline'); }, edit)).toEqual({ result: 'refused', reason: 'unavailable' });
  });

  it('tells the planet the part-block a place is built on, as the visitor saw it, and reads the whole block it became', async () => {
    const sent: RequestInit[] = [];
    const answer = (body: unknown) => async (_url: string, init?: RequestInit) => {
      sent.push(init!);
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const place = { url: 'https://wos.example/area/pz-0-1/node/1_2_3', writeOrigin: 'https://wos.example', token: 'T', op: 'place' as const, expect: 'air', node: 'a:stone', variant: 0, from: [1, 3.6, 5] as [number, number, number] };
    const on = { at: [1, 1, 3] as [number, number, number], node: 'a:ramp' };
    expect(await sendEdit(answer({ applied: true, node: 'a:stone', filled: 'a:dirt' }), { ...place, on })).toEqual({ result: 'applied', node: 'a:stone', filled: 'a:dirt' });
    expect(JSON.parse(String(sent[0]!.body))).toEqual({ node: 'a:stone', variant: 0, from: [1, 3.6, 5], on: { at: [1, 1, 3], node: 'a:ramp' } });
    // The planet left it as it was: nothing filled.
    expect(await sendEdit(answer({ applied: true, node: 'a:stone' }), { ...place, on })).toEqual({ result: 'applied', node: 'a:stone' });
    // A dig carries nothing built on.
    await sendEdit(answer({ applied: true }), { ...place, op: 'dig', expect: 'a:dirt', on });
    expect(JSON.parse(String(sent[2]!.body))).toEqual({ from: [1, 3.6, 5] });
  });
});

describe('the nodes picked against, and the changes heard of', () => {
  it('reads a chunk’s nodes: each node’s name, x fastest, then y, then z, and the ones a pointer passes through', () => {
    const content = new Uint16Array(4096);
    content[(2 * 16 + 1) * 16 + 3] = 1;
    const bytes = new Uint8Array(content.buffer);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    const n = decodeNodes({ names: ['air', 'a:stone'], nodes: btoa(s), variant: btoa('\0'.repeat(4096)), passable: ['air'] });
    expect(n.name(3, 1, 2)).toBe('a:stone');
    expect(n.name(0, 0, 0)).toBe('air');
    expect(n.solid(3, 1, 2)).toBe(true);
    expect(n.solid(0, 0, 0)).toBe(false);
    // No part-blocks named: none is.
    expect(n.partial(3, 1, 2)).toBe(false);
    const p = decodeNodes({ names: ['air', 'a:ramp'], nodes: btoa(s), variant: btoa('\0'.repeat(4096)), passable: ['air'], partial: ['a:ramp'] });
    expect(p.partial(3, 1, 2)).toBe(true);
    expect(p.solid(3, 1, 2)).toBe(true);
    expect(p.partial(0, 0, 0)).toBe(false);
    // Nothing named as what a placed block takes the place of: nothing is; named, it is.
    expect(p.replaceable(3, 1, 2)).toBe(false);
    const q = decodeNodes({ names: ['air', 'a:grass'], nodes: btoa(s), variant: btoa('\0'.repeat(4096)), passable: ['air'], replaceable: ['a:grass'] });
    expect(q.replaceable(3, 1, 2)).toBe(true);
    expect(q.replaceable(0, 0, 0)).toBe(false);
  });

  it('hears a change to a chunk of a planet’s area, and nothing else', () => {
    expect(changeOf('planet/area/pz-0-1/chunk/0/-2/5', { version: 9 })).toEqual({ region: 'pz-0-1', chunk: [0, -2, 5], version: 9 });
    expect(changeOf('entities/table-1', {})).toBeNull();
    expect(changeOf('planet/area/pz-0-1/chunk/0/x/5', {})).toBeNull();
    expect(changeOf('planet/area/pz-0-1/mapblock/0/-2/5', {})).toBeNull();
  });
});
