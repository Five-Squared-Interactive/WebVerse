// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The placement editor: with the hint off, nothing is offered and
// nothing is sent; signed out, a notice to sign in; a place is drawn at once
// and sent as PUT with ?if_absent, a move as PUT with If-Match, a delete as
// DELETE with If-Match; a refusal undoes the prediction and says why; a
// change notice refetches the snapshot once per newer sequence; the keys
// follow the hint, and the visitor's own setting wins.

import { describe, expect, it } from 'vitest';
import { createPlacementEditor, editKeys, type PlacementEditorOptions } from '../../src/scene/placements/placementEditor';

const ENTITIES = 'https://wos.example/garden/entities';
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

function harness(over: Partial<PlacementEditorOptions> & { answer?: (s: Sent) => { status: number; body?: unknown }; vouched?: boolean } = {}) {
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
      return new Response(JSON.stringify({ descriptions: over.vouched === false ? [] : ['https://worlds.example/w/garden/placements.json'] }), { status: 200 });
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const s: Sent = { method: init?.method ?? 'GET', url, headers, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) };
    sent.push(s);
    const a = answer(s);
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
  }) as typeof fetch;
  const editor = createPlacementEditor({
    description,
    descriptionUrl: 'https://worlds.example/w/garden/placements.json',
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
  return { editor, sent, drawn, notices, acted, snapshots: () => snapshots };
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

  it('sends nothing for a description the store does not vouch for', async () => {
    const h = harness({ vouched: false });
    await h.editor.ready();
    expect(h.editor.offered()).toBe(false);
    await h.editor.place('assets/bench.glb', T(5));
    expect(h.sent).toEqual([]);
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
