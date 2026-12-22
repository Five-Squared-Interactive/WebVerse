// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The placement editor: with the hint off, nothing is offered and
// nothing is sent; signed out, a notice to sign in; a place is drawn at once
// and sent as PUT with ?if_absent, a move as PUT with If-Match, a delete as
// DELETE with If-Match; a refusal undoes the prediction and says why; a
// change notice refetches the snapshot once per newer sequence; the keys
// follow the hint, and the visitor's own setting wins.

import { describe, expect, it, vi } from 'vitest';
import { createPlacementEditor, editKeys, type PlacementEditorOptions } from '../../src/scene/placements/placementEditor';
import { VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../../src/net/vouching';

const ENTITIES = 'https://wos.example/garden/entities';
/** The world document the visitor opened, and its description. */
const DOC = 'https://worlds.example/w/garden/index.veml';
const DESC = 'https://worlds.example/w/garden/placements.json';
const description = {
  entities: ENTITIES,
  palette: 'https://wos.example/garden/palette',
  writeOrigin: 'https://wos.example',
  edit: { policy: 'owner' as const, issuer: 'https://id.example/auth/v1', clientId: 'shell-client' },
  changes: { address: 'wss://sync.example/', session: 'garden-changes' },
};
const T = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
const snapshot = () => ({
  world_seq: 41,
  placements: [{ id: 'bench-1', prefab_ref: 'assets/bench.glb', transform: T(1), overrides: {}, seq: 40, wid: 'w1' }],
  tombstones: [],
  tombstone_floor: 12 as number | 'none',
  retention_floor: 12 as number | 'none',
});

interface Sent { method: string; url: string; headers: Record<string, string>; body?: unknown }

function harness(over: Partial<PlacementEditorOptions> & { answer?: (s: Sent) => { status: number; body?: unknown }; vouched?: boolean; documents?: unknown } = {}) {
  const warned: string[] = [];
  /** Every request that carried a pass, whatever it was for. */
  const withPass: string[] = [];
  const sent: Sent[] = [];
  const drawn: string[] = [];
  const notices: string[] = [];
  const acted: unknown[] = [];
  let snapshots = 0;
  const answer = over.answer ?? (() => ({ status: 200, body: { seq: 42, wid: 'w9', precondition: null } }));
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === ENTITIES && (!init?.method || init.method === 'GET')) {
      snapshots += 1;
      return new Response(JSON.stringify({ ...snapshot(), world_seq: 41 + snapshots }), { status: 200 });
    }
    if (url === 'https://wos.example/.well-known/placement-writes.json') {
      if (new Headers(init?.headers).has('authorization')) withPass.push(url);
      // `documents: 'absent'` is a store that has not been brought up to date: it lists descriptions and no documents.
      const documents = over.documents === 'absent' ? {} : { documents: { [DESC]: over.documents ?? [DOC] } };
      return new Response(JSON.stringify({ descriptions: over.vouched === false ? [] : [DESC], ...documents }), { status: 200 });
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    if (headers.authorization) withPass.push(url);
    const s: Sent = { method: init?.method ?? 'GET', url, headers, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) };
    sent.push(s);
    const a = answer(s);
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
  }) as typeof fetch;
  const editor = createPlacementEditor({
    description,
    descriptionUrl: DESC,
    documentUrl: DOC,
    warn: (name) => warned.push(name),
    snapshot: snapshot(),
    hint: (name) => ({ 'placements.edit': 'auto', 'placements.edit-bar': 'auto', 'placements.edit-keys': 'auto' })[name] ?? '',
    pass: () => 'pass-token',
    fetchImpl,
    draw: (p) => drawn.push(`draw ${p.id}@${p.transform.position.x}`),
    redraw: (p) => drawn.push(`redraw ${p.id}@${p.transform.position.x}`),
    undraw: (id) => drawn.push(`undraw ${id}`),
    notify: (m) => notices.push(m),
    act: (name, data) => acted.push({ name, ...(data as object) }),
    ...over,
  });
  return { editor, sent, drawn, notices, acted, warned, withPass, snapshots: () => snapshots };
}

const settled = () => new Promise((r) => setTimeout(r, 20));

describe('the placement editor', () => {
  it('with the hint off offers nothing and sends nothing', async () => {
    const h = harness({ hint: (n) => (n === 'placements.edit' ? 'none' : 'auto') });
    expect(h.editor.offered()).toBe(false);
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent).toEqual([]);
    expect(h.drawn).toEqual([]);
  });

  it('signed out, offers sign-in and sends nothing', async () => {
    const h = harness({ pass: () => null });
    expect(h.editor.offered()).toBe(false);
    expect(h.editor.reason()).toBe('sign-in');
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent).toEqual([]);
  });

  it('a store whose vouching file never arrives is given up on: the editor is ready, and offers nothing', async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ fetchImpl: ((input: string | URL | Request) => (String(input).endsWith('/.well-known/placement-writes.json') ? new Promise<Response>(() => {}) : Promise.resolve(new Response('{}')))) as typeof fetch });
      let ready = false;
      void h.editor.ready().then(() => (ready = true));
      await vi.advanceTimersByTimeAsync(VOUCHING_WAIT_MS - 1);
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ready).toBe(true);
      expect(h.editor.offered()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a vouching file past its size vouches for nothing, however it reads', async () => {
    const big = JSON.stringify({ descriptions: [DESC], documents: { [DESC]: [DOC] }, pad: 'x'.repeat(VOUCHING_MAX_BYTES) });
    const h = harness({ fetchImpl: (async (input: string | URL | Request) => new Response(String(input).endsWith('/.well-known/placement-writes.json') ? big : JSON.stringify({ scopes: ['owner', 'placement'] }))) as typeof fetch });
    await h.editor.ready();
    expect(h.editor.vouched()).toBe(false);
    expect(h.editor.offered()).toBe(false);
  });

  it('sends nothing for a description the store does not vouch for', async () => {
    const h = harness({ vouched: false });
    await h.editor.ready();
    expect(h.editor.offered()).toBe(false);
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent).toEqual([]);
  });

  // A description is a public file: a world anywhere can name another world's. The store says which documents
  // a description is for, and a world that is not one of them gets nothing done in the visitor's name.
  describe('a world that names another world’s description', () => {
    const GRANTS = 'https://wos.example/garden/acl/self';
    const granting = { ...description, edit: { policy: 'grants' as const, issuer: 'https://id.example/auth/v1', clientId: 'shell-client', grants: GRANTS } };
    const borrower = 'https://borrower.example/evil/index.veml';

    it('sends the visitor’s pass nowhere: no grants read, no write, and editing is not offered', async () => {
      const h = harness({ description: granting, documentUrl: borrower });
      await h.editor.ready();
      await settled();
      expect(h.editor.offered()).toBe(false);
      expect(h.editor.reason()).toBe('not-vouched');
      expect(h.editor.vouched()).toBe(false);
      await h.editor.place('assets/bench.glb', T(5));
      await h.editor.move('bench-1', T(9));
      await h.editor.remove('bench-1');
      await settled();
      expect(h.withPass).toEqual([]);
      expect(h.sent).toEqual([]);
      expect(h.editor.scopes()).toEqual([]);
    });

    it('is said once, by name, so a world that lost editing is told why', async () => {
      const h = harness({ documentUrl: borrower });
      await h.editor.ready();
      h.editor.reason();
      h.editor.reason();
      expect(h.warned).toEqual(['veml:placements:document-not-vouched']);
    });

    it('a store that lists descriptions and no documents vouches for no document, and that is said too', async () => {
      const h = harness({ description: granting, documents: 'absent' });
      await h.editor.ready();
      await settled();
      expect(h.editor.offered()).toBe(false);
      expect(h.editor.reason()).toBe('not-vouched');
      await h.editor.place('assets/bench.glb', T(5));
      expect(h.withPass).toEqual([]);
      expect(h.sent).toEqual([]);
      expect(h.warned).toEqual(['veml:placements:document-not-vouched']);
    });

    it('is not let in by a document that only resembles a listed one, or by a wildcard', async () => {
      for (const documentUrl of ['https://worlds.example.borrower.example/w/garden/index.veml', 'https://worlds.example/w/garden/index.veml.evil', 'https://worlds.example/w/garden/index.veml?x=1', 'http://worlds.example/w/garden/index.veml', 'https://worlds.example/w/other/index.veml']) {
        const h = harness({ documentUrl });
        await h.editor.ready();
        expect(h.editor.vouched(), documentUrl).toBe(false);
      }
      for (const documents of [['*'], ['https://worlds.example/w/'], [''], 'https://worlds.example', [7, null], { 0: DOC }]) {
        const h = harness({ documents });
        await h.editor.ready();
        expect(h.editor.vouched(), JSON.stringify(documents)).toBe(false);
      }
    });

    it('the world’s own document, or any document on an origin the store lists, edits as before', async () => {
      const own = harness({ description: granting, answer: (s) => (s.url === GRANTS ? { status: 200, body: { scopes: ['placement'] } } : { status: 200, body: { seq: 42 } }) });
      await own.editor.ready();
      await settled();
      expect(own.editor.vouched()).toBe(true);
      expect(own.editor.offered()).toBe(true);
      expect(own.withPass).toEqual([GRANTS]);
      const byOrigin = harness({ documents: ['https://worlds.example'], documentUrl: 'https://worlds.example/w/garden/annex.veml' });
      await byOrigin.editor.ready();
      expect(byOrigin.editor.offered()).toBe(true);
      const withFragment = harness({ documentUrl: `${DOC}#spawn` });
      await withFragment.editor.ready();
      expect(withFragment.editor.offered()).toBe(true);
      expect(own.warned.concat(byOrigin.warned, withFragment.warned)).toEqual([]);
    });

    it('under the WebVerse app it is not turned into a sign-in: with or without a pass, the borrowing world is refused', async () => {
      const without = harness({ documentUrl: borrower, passFromHost: true, pass: () => null });
      await without.editor.ready();
      expect(without.editor.reason()).toBe('not-vouched');
      const withOne = harness({ documentUrl: borrower, passFromHost: true });
      await withOne.editor.ready();
      expect(withOne.editor.reason()).toBe('not-vouched');
      expect(withOne.withPass).toEqual([]);
    });

    it('before the store has answered at all, nothing is offered and nothing is sent', async () => {
      // Not awaited: the vouching file has not come back yet.
      const h = harness();
      expect(h.editor.vouched()).toBe(false);
      expect(h.editor.offered()).toBe(false);
      await h.editor.place('assets/bench.glb', T(5));
      expect(h.sent).toEqual([]);
      expect(h.withPass).toEqual([]);
    });

    it('a write is refused in the editor itself, whatever its caller believed', async () => {
      const h = harness({ documentUrl: borrower });
      await h.editor.ready();
      await h.editor.place('assets/bench.glb', T(5));
      expect(h.sent).toEqual([]);
      expect(h.drawn).toEqual([]);
    });
  });

  it('places: drawn at once, then PUT with ?if_absent quoting the floor, the pass, and the record', async () => {
    const h = harness();
    await h.editor.ready();
    const id = await h.editor.place('assets/bench.glb', T(5));
    expect(h.drawn[0]).toBe(`draw ${id}@5`);
    expect(h.sent).toHaveLength(1);
    const s = h.sent[0]!;
    expect(s.method).toBe('PUT');
    expect(s.url).toBe(`${ENTITIES}/${id}?if_absent=12`);
    expect(s.headers.authorization).toBe('Bearer pass-token');
    expect(s.headers['if-match']).toBeUndefined();
    expect(s.body).toMatchObject({ prefab_ref: 'assets/bench.glb', transform: T(5), overrides: {} });
    expect(h.acted).toContainEqual({ name: 'placements.edit', op: 'place', id, prefab_ref: 'assets/bench.glb', result: 'applied' });
    expect(h.editor.current().placements.find((p) => p.id === id)?.seq).toBe(42);
  });

  it('after its own place, a second place quotes the floor the store moved to', async () => {
    const h = harness();
    await h.editor.ready();
    await h.editor.place('assets/bench.glb', T(5));
    await h.editor.place('assets/bench.glb', T(6));
    expect(h.sent[1]!.url).toMatch(/\?if_absent=42$/);
  });

  it('with no tombstone floor, a place still carries ?if_absent=none: never a bare request', async () => {
    const h = harness({ snapshot: { ...snapshot(), tombstone_floor: 'none', retention_floor: 'none' } });
    await h.editor.ready();
    const id = await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent[0]!.url).toBe(`${ENTITIES}/${id}?if_absent=none`);
  });

  it('moves with If-Match equal to the placement’s seq, and deletes with DELETE and the same', async () => {
    const h = harness();
    await h.editor.ready();
    await h.editor.move('bench-1', T(3));
    expect(h.drawn[0]).toBe('redraw bench-1@3');
    expect(h.sent[0]).toMatchObject({ method: 'PUT', url: `${ENTITIES}/bench-1` });
    expect(h.sent[0]!.headers['if-match']).toBe('"40"');
    await h.editor.remove('bench-1');
    expect(h.drawn).toContain('undraw bench-1');
    expect(h.sent[1]).toMatchObject({ method: 'DELETE', url: `${ENTITIES}/bench-1` });
    expect(h.sent[1]!.headers['if-match']).toBe('"42"');
    expect(h.acted.map((a) => (a as { op: string }).op)).toEqual(['move', 'delete']);
  });

  it('a 412 undoes the prediction, says why, reads the snapshot again, and tells the script "changed"', async () => {
    const h = harness({ answer: () => ({ status: 412, body: { code: 'PRECONDITION_FAILED', seq: 44 } }) });
    await h.editor.ready();
    const before = h.snapshots();
    await h.editor.move('bench-1', T(3));
    await settled();
    expect(h.drawn).toEqual(['redraw bench-1@3', 'redraw bench-1@1']);
    expect(h.notices.join(' ')).toMatch(/changed/i);
    expect(h.acted).toContainEqual(expect.objectContaining({ name: 'placements.edit', op: 'move', result: 'refused', reason: 'changed' }));
    expect(h.snapshots()).toBe(before + 1);
  });

  it('a 403 undoes a place or a move and tells the script "not-allowed"; a 401 says sign in', async () => {
    const h = harness({ answer: () => ({ status: 403, body: { code: 'FORBIDDEN' } }) });
    await h.editor.ready();
    const id = await h.editor.place('assets/bench.glb', T(5));
    expect(h.drawn).toEqual([`draw ${id}@5`, `undraw ${id}`]);
    expect(h.acted).toContainEqual(expect.objectContaining({ op: 'place', result: 'refused', reason: 'not-allowed' }));
    // A refused move is put back where it was, by the editor itself: no snapshot is read for a 403.
    const before = h.snapshots();
    await h.editor.move('bench-1', T(3));
    expect(h.drawn.slice(2)).toEqual(['redraw bench-1@3', 'redraw bench-1@1']);
    expect(h.editor.current().placements.find((p) => p.id === 'bench-1')?.transform).toEqual(T(1));
    expect(h.snapshots()).toBe(before);
    const g = harness({ answer: () => ({ status: 401, body: { code: 'UNAUTHENTICATED' } }) });
    await g.editor.ready();
    await g.editor.remove('bench-1');
    expect(g.notices.join(' ')).toMatch(/sign in/i);
    expect(g.acted).toContainEqual(expect.objectContaining({ op: 'delete', result: 'refused', reason: 'sign-in' }));
  });

  it('a full world and too many writes say so to the visitor; a script still hears the profile reason "unavailable"', async () => {
    const full = harness({ answer: () => ({ status: 507, body: { code: 'QUOTA_EXCEEDED' } }) });
    await full.editor.ready();
    await full.editor.place('assets/bench.glb', T(5));
    expect(full.notices.join(' ')).toMatch(/full/i);
    expect(full.notices.join(' ')).toMatch(/delete/i);
    expect(full.acted).toContainEqual(expect.objectContaining({ op: 'place', result: 'refused', reason: 'unavailable' }));
    const busy = harness({ answer: () => ({ status: 429, body: { code: 'RATE_LIMITED' } }) });
    await busy.editor.ready();
    await busy.editor.move('bench-1', T(3));
    expect(busy.notices.join(' ')).toMatch(/too many/i);
    expect(busy.acted).toContainEqual(expect.objectContaining({ op: 'move', result: 'refused', reason: 'unavailable' }));
  });

  it('a change notice reads the snapshot again once per newer sequence, not once per notice', async () => {
    const h = harness();
    await h.editor.ready();
    const before = h.snapshots();
    h.editor.onNotice(50);
    h.editor.onNotice(51);
    h.editor.onNotice(52);
    await settled();
    expect(h.snapshots()).toBe(before + 2);
    h.editor.onNotice(30);
    await settled();
    expect(h.snapshots()).toBe(before + 2);
  });
});

describe('the edit keys', () => {
  it('default to the left button to place, the right to grab, and Delete', () => {
    expect(editKeys('auto')).toEqual({ place: 'mouse-left', grab: 'mouse-right', delete: 'delete' });
  });

  it('follow the hint when it names three inputs, and are auto otherwise', () => {
    expect(editKeys('e mouse-middle x')).toEqual({ place: 'e', grab: 'mouse-middle', delete: 'x' });
    expect(editKeys('e')).toEqual(editKeys('auto'));
    expect(editKeys('e mouse-up x')).toEqual(editKeys('auto'));
  });

  it('the visitor’s own setting wins over the hint', () => {
    expect(editKeys('e mouse-middle x', 'q mouse-left backspace')).toEqual({ place: 'q', grab: 'mouse-left', delete: 'backspace' });
  });
});

describe('the placement editor under the WebVerse app, whose pass comes from the page around the frame', () => {
  // The store vouches for the app's frame only when the frame asks with an edit pass, and the pass is asked for by
  // the button that says "sign in to edit". So before there is a pass, an unvouched store is a sign-in, not a refusal.
  it('with no pass and a store that has not vouched, asks the visitor to sign in to edit, and writes nothing', async () => {
    const h = harness({ passFromHost: true, pass: () => null, vouched: false });
    await h.editor.ready();
    expect(h.editor.reason()).toBe('sign-in');
    expect(h.editor.offered()).toBe(false);
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent).toEqual([]);
  });

  it('with a pass and a store that still has not vouched, refuses, and writes nothing', async () => {
    const h = harness({ passFromHost: true, vouched: false });
    await h.editor.ready();
    expect(h.editor.reason()).toBe('not-vouched');
    expect(h.editor.offered()).toBe(false);
    await h.editor.place('assets/bench.glb', T(5));
    await h.editor.move('bench-1', T(6));
    await h.editor.remove('bench-1');
    expect(h.sent).toEqual([]);
  });

  it('with a pass and a store that vouches, edits as anywhere else', async () => {
    const h = harness({ passFromHost: true });
    await h.editor.ready();
    expect(h.editor.reason()).toBe(null);
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent.map((s) => s.method)).toEqual(['PUT']);
  });

  it('elsewhere, where the visitor signs in from the world itself, an unvouched store is still a refusal', async () => {
    const h = harness({ pass: () => null, vouched: false });
    await h.editor.ready();
    expect(h.editor.reason()).toBe('not-vouched');
  });
});
