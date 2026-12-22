// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Editing under the `grants` policy (client-hints profile, Who may write):
// the description names where to ask, a signed-in visitor's pass asks it,
// and placing is offered only to a visitor whose scopes include
// `placement`. A 401 there is a sign-in again; any other answer offers
// nothing. A new pass is asked again, and the view is told.

import { describe, expect, it } from 'vitest';
import { createPlacementEditor, type PlacementEditorOptions } from '../../src/scene/placements/placementEditor';
import { readPlacementsDescription } from '../../src/scene/placements/placements';

const DESCRIPTION_URL = 'https://worlds.example/w/garden/placements.json';
const ENTITIES = 'https://wos.example/garden/entities';
const GRANTS = 'https://wos.example/garden/acl/self';

describe('a grants description', () => {
  const read = (edit: unknown) =>
    readPlacementsDescription({ format: 'placements/1', entities: ENTITIES, edit }, DESCRIPTION_URL);

  it('is read with where to ask', () => {
    const { description } = read({ policy: 'grants', issuer: 'https://passes.example', signIn: { clientId: 'c' }, grants: GRANTS });
    expect(description?.edit).toEqual({ policy: 'grants', issuer: 'https://passes.example', clientId: 'c', grants: GRANTS });
  });

  it('with nowhere to ask, offers no editing and still draws', () => {
    const { description, warnings } = read({ policy: 'grants', issuer: 'https://passes.example' });
    expect(description?.edit).toBeUndefined();
    expect(description?.entities).toBe(ENTITIES);
    expect(warnings).toEqual([]);
  });

  it('asking another origin is refused as the store on two origins is', () => {
    const { description, warnings } = read({ policy: 'grants', issuer: 'https://passes.example', grants: 'https://elsewhere.example/acl/self' });
    expect(description).toBeNull();
    expect(warnings.map((w) => w.name)).toEqual(['veml:placements:other-origin']);
  });
});

const T = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };

function harness(o: { scopes?: (pass: string) => { status: number; body?: unknown }; policy?: 'grants' | 'owner'; pass?: () => string | null; changed?: () => void } = {}) {
  const asked: Array<{ url: string; auth: string | null }> = [];
  const notices: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://wos.example/.well-known/placement-writes.json') return new Response(JSON.stringify({ descriptions: [DESCRIPTION_URL], documents: { [DESCRIPTION_URL]: ['https://worlds.example/w/garden/index.veml'] } }));
    if (url === GRANTS) {
      const auth = new Headers(init?.headers).get('authorization');
      asked.push({ url, auth });
      const a = (o.scopes ?? (() => ({ status: 200, body: { scopes: ['placement'] } })))(auth?.replace(/^Bearer /, '') ?? '');
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
    }
    return new Response(JSON.stringify({ seq: 2, wid: 'w', precondition: null }));
  }) as typeof fetch;
  const opts: PlacementEditorOptions = {
    description: {
      entities: ENTITIES,
      writeOrigin: 'https://wos.example',
      edit: o.policy === 'owner'
        ? { policy: 'owner', issuer: 'https://passes.example', clientId: 'c' }
        : { policy: 'grants', issuer: 'https://passes.example', clientId: 'c', grants: GRANTS },
    },
    descriptionUrl: DESCRIPTION_URL,
    documentUrl: 'https://worlds.example/w/garden/index.veml',
    snapshot: { world_seq: 1, placements: [], tombstones: [], tombstone_floor: 0, retention_floor: 1 },
    hint: () => 'auto',
    pass: o.pass ?? (() => 'pass-1'),
    fetchImpl,
    draw: () => {},
    redraw: () => {},
    undraw: () => {},
    notify: (m) => notices.push(m),
    act: () => {},
    ...(o.changed ? { changed: o.changed } : {}),
  };
  return { editor: createPlacementEditor(opts), asked, notices };
}

const settled = () => new Promise((r) => setTimeout(r, 20));

describe('the editor under grants', () => {
  it('offers editing to a visitor granted placement, asking with their pass', async () => {
    const h = harness();
    await h.editor.ready();
    expect(h.asked).toEqual([{ url: GRANTS, auth: 'Bearer pass-1' }]);
    expect(h.editor.offered()).toBe(true);
    expect(h.editor.reason()).toBeNull();
  });

  it('offers nothing to a visitor without placement, and says why once', async () => {
    const h = harness({ scopes: () => ({ status: 200, body: { scopes: ['palette-viewer'] } }) });
    await h.editor.ready();
    expect(h.editor.offered()).toBe(false);
    expect(h.editor.reason()).toBe('not-granted');
    await h.editor.place('assets/bench.glb', T);
    expect(h.asked).toHaveLength(1);
  });

  it('a 401 asks the visitor to sign in again; any other failure offers nothing', async () => {
    const stale = harness({ scopes: () => ({ status: 401, body: { code: 'UNAUTHENTICATED' } }) });
    await stale.editor.ready();
    expect(stale.editor.reason()).toBe('sign-in');
    const down = harness({ scopes: () => ({ status: 503 }) });
    await down.editor.ready();
    expect(down.editor.reason()).toBe('not-granted');
    expect(down.editor.offered()).toBe(false);
  });

  it('signed out, asks nothing; a new pass is asked again, and the view told', async () => {
    let pass: string | null = null;
    let told = 0;
    const h = harness({ pass: () => pass, scopes: (p) => ({ status: 200, body: { scopes: p === 'pass-2' ? ['placement'] : [] } }), changed: () => (told += 1) });
    await h.editor.ready();
    expect(h.asked).toEqual([]);
    expect(h.editor.reason()).toBe('sign-in');
    pass = 'pass-2';
    h.editor.reason();
    await settled();
    expect(h.asked).toEqual([{ url: GRANTS, auth: 'Bearer pass-2' }]);
    expect(h.editor.offered()).toBe(true);
    expect(told).toBeGreaterThanOrEqual(1);
    h.editor.reason();
    await settled();
    expect(h.asked).toHaveLength(1);
  });

  it('under owner, asks nothing', async () => {
    const h = harness({ policy: 'owner' });
    await h.editor.ready();
    expect(h.asked).toEqual([]);
    expect(h.editor.offered()).toBe(true);
  });
});

// What else the visitor may do: the scopes the store answered, read by the
// menu to offer Add a template only to a visitor with `palette`.
describe('the scopes the store gave', () => {
  it('are the grants answer, and none before it or under owner', async () => {
    const h = harness({ scopes: () => ({ status: 200, body: { scopes: ['placement', 'palette'] } }) });
    expect(h.editor.scopes()).toEqual([]);
    await h.editor.ready();
    expect(h.editor.scopes()).toEqual(['placement', 'palette']);
    const owner = harness({ policy: 'owner' });
    await owner.editor.ready();
    expect(owner.editor.scopes()).toEqual([]);
  });

  it('are dropped with the pass that earned them', async () => {
    let pass: string | null = 'pass-1';
    const h = harness({ pass: () => pass, scopes: (p) => ({ status: 200, body: { scopes: p === 'pass-1' ? ['placement', 'palette'] : ['placement'] } }) });
    await h.editor.ready();
    expect(h.editor.scopes()).toContain('palette');
    pass = null;
    expect(h.editor.scopes()).toEqual([]);
  });
});
