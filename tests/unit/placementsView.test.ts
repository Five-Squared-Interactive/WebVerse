// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// The placements view: what the session mounts for a world that
// names a placements store. Against a fake store, a fake pass flow and a
// fake room: the snapshot's placements are built as entities; the bar shows
// the palette and a number key chooses; the place key sends a PUT for the
// chosen item where the visitor points; a change notice from the room reads
// the snapshot again; signed out, the notice to sign in shows instead.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Meshes/Builders/groundBuilder';
import { encodeFrame, PROTOCOL_VERSION } from '@fivesqd/worldsync';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import { Animation } from '@babylonjs/core/Animations/animation';
import { createPlacementsView, type ChangesSocket, type StyleOffer } from '../../src/scene/placements/placementsView';
import { menuSectionsOf } from '../../src/settings/menuTabs';
import type { VemlMeshEntity } from '../../src/veml/documentModel';

/**
 * The Build menu: its own panel, opened from the button at the end of the
 * bar, not a section of WebVerse's menu. `shown` is whether the bar (and so
 * its button) is offered; `opened` opens the panel as a visitor would.
 */
const buildOf = () => {
  const body = document.querySelector<HTMLElement>('[data-build-panel]');
  const open = document.querySelector<HTMLElement>('[data-placements-open-build]');
  const bar = document.querySelector<HTMLElement>('[data-placements-bar]');
  if (!body || !open || !bar) return undefined;
  return {
    body,
    shown: () => bar.style.display === 'flex',
    opened: () => {
      if (body.hidden) open.click();
    },
  };
};
import type { PlacementEntity } from '../../src/scene/placements/placements';
import { castNearest } from '../../src/scene/rayCast';

const DOC = 'https://worlds.example/w/garden/index.veml';
const DESC = 'https://worlds.example/w/garden/placements.json';
const STORE = 'https://wos.example/garden';
const described = {
  format: 'placements/1',
  entities: `${STORE}/entities`,
  palette: `${STORE}/palette`,
  edit: { policy: 'owner', issuer: 'https://id.example/auth/v1', signIn: { clientId: 'shell-client' } },
  changes: { type: 'worldsync', address: 'wss://sync.example/', session: 'garden-changes' },
};
const T = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
const snapshot = { world_seq: 41, placements: [{ id: 'bench-1', prefab_ref: 'assets/bench.glb', transform: T(1), overrides: {}, seq: 40, wid: 'w1' }], tombstones: [], tombstone_floor: 12, retention_floor: 12 };
const palette = { world_seq: 41, prefabs: [{ ref: 'assets/bench.glb', label: 'Bench' }, { ref: 'assets/lamp.glb', label: 'Lamp' }] };

class FakeSocket implements ChangesSocket {
  listeners: Record<string, ((e: { data?: unknown }) => void)[]> = {};
  sent: string[] = [];
  send(d: string) {
    this.sent.push(d);
  }
  close() {}
  addEventListener(type: 'open' | 'message' | 'close', fn: (e: { data?: unknown }) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  fire(type: 'open' | 'message' | 'close', e: { data?: unknown } = {}) {
    for (const fn of this.listeners[type] ?? []) fn(e);
  }
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
  document.body.innerHTML = '';
});

type Rig = { plugins?: boolean; pluginDocuments?: string[]; told?: () => unknown; editHint?: string; documents?: string[] | 'absent'; topic?: string; token?: string | null | (() => string | null); vouched?: boolean; snapshot?: unknown; palette?: () => unknown; building?: { snap: boolean; grid: number; rotateStep: number }; scopes?: string[]; picture?: boolean; shapes?: 'auto' | 'none'; arriving?: string | null; worldStyle?: string; ghostOrigin?: 'centre' | 'corner'; touch?: boolean; upstream?: string; fromHost?: boolean; pluginStatus?: number; trusted?: boolean; ownerPort?: boolean };
function rig(o: Rig = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('eye', new Vector3(0, 1.6, -5), scene);
  camera.setTarget(new Vector3(0, 0, 0));
  // Something to point at: a floor the ray from the eye hits.
  const floor = MeshBuilder.CreateGround('floor', { width: 50, height: 50 }, scene);
  floor.isPickable = true;
  cleanup.push(() => engine.dispose());

  const sent: { method: string; url: string; body?: unknown }[] = [];
  /** Every request that carried a pass. */
  const withPass: string[] = [];
  const warned: string[] = [];
  /** What the view sent under the store's plugins address. */
  const asked: { method: string; url: string; authorization?: string; body?: unknown }[] = [];
  let snapshots = 0;
  let palettes = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === DESC) {
      const base = o.topic ? { ...described, changes: { ...described.changes, topic: o.topic } } : described;
      const d = o.scopes ? { ...base, edit: { ...base.edit, policy: 'grants', grants: `${STORE}/grants` } } : base;
      const p = o.plugins ? { ...d, plugins: `${STORE}/plugins` } : d;
      return new Response(JSON.stringify(o.picture ? { ...p, picture: `${STORE}/picture` } : p));
    }
    if (url === `${STORE}/grants`) return new Response(JSON.stringify({ scopes: o.scopes ?? [] }));
    if (url === `${STORE}/entities` && method === 'GET') {
      snapshots += 1;
      return new Response(JSON.stringify({ ...((o.snapshot as object) ?? snapshot), world_seq: 41 + snapshots - 1 }));
    }
    if (url === `${STORE}/palette`) {
      palettes += 1;
      return new Response(JSON.stringify(o.palette ? o.palette() : palette));
    }
    if (url === 'https://wos.example/.well-known/placement-writes.json') {
      const documents = o.documents === 'absent' ? {} : { documents: { [DESC]: o.documents ?? [DOC] } };
      const plugins = o.plugins ? { plugins: { [DESC]: { address: `${STORE}/plugins`, documents: o.pluginDocuments ?? [DOC] } } } : {};
      return new Response(JSON.stringify({ descriptions: o.vouched === false ? [] : [DESC], ...documents, ...plugins }));
    }
    if (new Headers(init?.headers).has('authorization')) withPass.push(url);
    if (url.startsWith(`${STORE}/plugins/`)) {
      asked.push({ method, url, authorization: (init?.headers as Record<string, string> | undefined)?.authorization, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      return new Response(JSON.stringify(url.includes('/topics/') ? (o.told ? o.told() : { n: 0, body: null }) : { said: 'hello' }), { status: url.includes('/topics/') ? 200 : (o.pluginStatus ?? 200) });
    }
    sent.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return new Response(JSON.stringify({ seq: 42, wid: 'w9', precondition: null }), { status: 200 });
  }) as typeof fetch;

  const built: PlacementEntity[] = [];
  const entities = new Map<string, { rootNode: TransformNode; meshes: AbstractMesh[] }>();
  const build = async (list: PlacementEntity[]) => {
    for (const e of list) {
      built.push(e);
      const node = new TransformNode(`mesh:${e.tag}`, scene);
      const t = e.transform;
      if (t && 'position' in t) node.position.set(t.position.x, t.position.y, t.position.z);
      const box = MeshBuilder.CreateBox(`box:${e.tag}`, { size: 1 }, scene);
      box.parent = node;
      entities.set(e.id!, { rootNode: node, meshes: [box] });
      // Each copy loads its own model, and with it its own clips; a glb's first clip starts playing as it loads.
      const open = new AnimationGroup('Open', scene);
      const swing = new Animation('swing', 'rotation.y', 30, Animation.ANIMATIONTYPE_FLOAT);
      swing.setKeys([{ frame: 0, value: 0 }, { frame: 30, value: 1 }]);
      open.addTargetedAnimation(swing, box);
      open.play(true);
      groups.set(e.tag!, open);
    }
  };
  const groups = new Map<string, AnimationGroup>();
  const ghosts: { root: TransformNode; meshes: AbstractMesh[]; url: string; disposed: boolean }[] = [];
  const preview = async (url: string) => {
    const root = new TransformNode('ghost', scene);
    const box = MeshBuilder.CreateBox('ghost-box', { size: 1 }, scene);
    box.parent = root;
    // A model built from its corner, as modular pieces often are, rather than about its centre.
    if (o.ghostOrigin === 'corner') box.position.set(0.5, 0.5, 0.5);
    const g = { root, meshes: [box as AbstractMesh], url, disposed: false };
    ghosts.push(g);
    return { root, meshes: g.meshes, dispose: () => void ((g.disposed = true), root.dispose()) };
  };
  const acted: unknown[] = [];
  const said: string[] = [];
  const offers: StyleOffer[] = [];
  let socket: FakeSocket | undefined;
  let flowChanged: (() => void) | undefined;
  /** What the view tells its pass flow about the store's vouching: no pass is sought or exchanged before it is true. */
  let flowVouched: (() => boolean) | undefined;
  /** The visitor's sign-in with the shell's own issuer, as the pass flow holds it; and each one the view reported. */
  let upstream: string | null = o.upstream ?? null;
  const signIns: string[] = [];
  /** What the view posted on the port its frame was started on, and what the page around it says back. */
  const posted: Array<Record<string, unknown>> = [];
  let tellFrame: ((e: { data: unknown }) => void) | undefined;
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const view = createPlacementsView({
    scene,
    camera,
    cast: (origin, dir, reach, pick) => castNearest(scene, origin, dir, reach, pick),
    canvas,
    documentUrl: DOC,
    hint: (name) => ({ 'placements.src': 'placements.json', 'placements.edit': o.editHint ?? 'auto', 'placements.edit-bar': 'auto', 'placements.edit-keys': 'auto', 'placements.shapes': o.shapes ?? 'auto', 'placements.style': o.worldStyle ?? 'auto' })[name] ?? null,
    fetchImpl,
    build,
    entity: (id) => {
      const e = entities.get(id);
      return e ? { rootNode: e.rootNode, ownedMeshes: () => e.meshes, dispose: () => void (e.rootNode.dispose(), entities.delete(id)) } : undefined;
    },
    act: (name, data) => acted.push({ name, ...(data as object) }),
    say: (t) => said.push(t),
    warn: (name) => void warned.push(name),
    passFlow: (f) => {
      flowVouched = f.vouched;
      flowChanged = f.changed;
      return {
        token: () => (o.token === undefined ? 'pass' : typeof o.token === 'function' ? o.token() : o.token),
        trusted: () => o.trusted ?? true,
        upstream: () => upstream,
        begin: () => said.push('begin'),
        beginHere: (here: string) => said.push(`begin here ${here}`),
        resume: () => said.push('resume'),
        idle: async () => {},
        dispose: () => {},
        ...(o.fromHost ? { fromHost: true } : {}),
      };
    },
    signInOnArrival: () => o.arriving ?? null,
    onSignedIn: (token) => void signIns.push(token),
    offerStyles: (offer) => void offers.push(offer),
    touchControls: o.touch ?? false,
    ...(o.ownerPort ? { ownerPort: { postMessage: (m: unknown) => void posted.push(m as Record<string, unknown>), addEventListener: (_t: 'message', l: (e: { data: unknown }) => void) => void (tellFrame = l) } } : {}),
    openSocket: () => (socket = new FakeSocket()),
    preview,
    ...(o.building ? { building: () => o.building! } : {}),
  });
  cleanup.push(() => view.dispose());
  return { posted, pageSays: (data: unknown) => tellFrame?.({ data }), asked, withPass, warned, flowVouched: () => flowVouched?.() ?? false, view, scene, sent, built, acted, said, offers, canvas, groups, ghosts, snapshots: () => snapshots, palettes: () => palettes, socket: () => socket!, signedIn: () => flowChanged?.(), signIns, setUpstream: (t: string | null) => void (upstream = t) };
}

describe('the placements view', () => {
  it('builds one entity per placement from the store, and draws the palette as a bar once editing is offered', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    expect(r.built.map((e) => e.tag)).toEqual(['bench-1']);
    expect((r.built[0] as VemlMeshEntity).meshResources[0]!.resolved).toBe(`${STORE}/assets/bench.glb`);
    expect(r.view.state()).toMatchObject({ drawn: 1, worldSeq: 41, offered: true, chosen: 'assets/bench.glb' });
    const tiles = document.querySelectorAll('[data-placements-bar] button');
    expect([...tiles].map((t) => (t as HTMLElement).dataset.prefab)).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
    expect((document.querySelector('[data-placements-bar]') as HTMLElement).style.display).toBe('flex');
  });

  it('a number key chooses a palette item, and the place key puts it where the visitor points', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
    expect(r.view.state().chosen).toBe('assets/lamp.glb');
    r.scene.render();
    r.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    await r.view.idle();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ method: 'PUT' });
    expect(r.sent[0]!.url).toMatch(new RegExp(`^${STORE}/entities/[^/?]+\\?if_absent=12$`));
    const body = r.sent[0]!.body as { prefab_ref: string; transform: { position: { y: number } } };
    expect(body.prefab_ref).toBe('assets/lamp.glb');
    expect(body.transform.position.y).toBeCloseTo(0, 3);
    expect(r.built.map((e) => e.tag)).toHaveLength(2);
    expect(r.acted).toContainEqual(expect.objectContaining({ name: 'placements.edit', op: 'place', result: 'applied' }));
  });

  it('the delete key takes away the placement pointed at', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    // Look at the bench, placed at x=1 on the floor.
    const cam = r.scene.activeCamera as FreeCamera;
    cam.position.set(1, 0.2, -4);
    cam.setTarget(new Vector3(1, 0, 0));
    r.scene.render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    await r.view.idle();
    expect(r.sent[0]).toMatchObject({ method: 'DELETE', url: `${STORE}/entities/bench-1` });
    expect(r.view.state().drawn).toBe(0);
  });

  it('joining the room reads the snapshot again, so a write made before the visitor joined is not missed', async () => {
    const store = { ...snapshot, placements: [...snapshot.placements] };
    const r = rig({ snapshot: store });
    await r.view.ready();
    await r.view.idle();
    const drawn = r.view.state().drawn;
    // Written after this tab's first read and before it is in the room: no notice will reach it.
    store.placements = [...store.placements, { id: 'lamp-late', prefab_ref: 'assets/lamp.glb', transform: T(4), overrides: {}, seq: 41, wid: 'w2' }];
    const s = r.socket();
    s.fire('open');
    const before = r.snapshots();
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'garden-changes', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }) });
    await r.view.idle();
    expect(r.snapshots()).toBe(before + 1);
    expect(r.view.state().drawn).toBe(drawn + 1);
  });

  it('a change notice in the room reads the snapshot again', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const s = r.socket();
    s.fire('open');
    expect(s.sent).toHaveLength(1);
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'garden-changes', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }) });
    await r.view.idle();
    // Counted from after the join's own read.
    const before = r.snapshots();
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 1, path: 'placements', intent: { description: DESC, world_seq: 60 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.snapshots()).toBe(before + 1);
    // Another world's notice in the same room is not ours.
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 2, path: 'placements', intent: { description: 'https://worlds.example/w/other/placements.json', world_seq: 99 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.snapshots()).toBe(before + 1);
  });

  // A description served only to some visitors names its notices by a topic,
  // so a shared room never says which world was written.
  it('a description with a topic acts on notices carrying that topic, and on no other', async () => {
    const TOPIC = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
    const r = rig({ topic: TOPIC });
    await r.view.ready();
    await r.view.idle();
    const s = r.socket();
    s.fire('open');
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'garden-changes', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }) });
    await r.view.idle();
    const before = r.snapshots();
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 1, path: 'placements', intent: { topic: TOPIC, world_seq: 60 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.snapshots()).toBe(before + 1);
    // Another topic, or a notice naming the description itself, is not this world's.
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 2, path: 'placements', intent: { topic: 'ffffffffffffffffffffffffffffffff', world_seq: 70 }, wid: 'w' } }) });
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 3, path: 'placements', intent: { description: DESC, world_seq: 80 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.snapshots()).toBe(before + 1);
    const palettesBefore = r.palettes();
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 4, path: 'palette', intent: { topic: TOPIC, kind: 'prefab-changed', ref: 'assets/bench.glb', world_seq: 60 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.palettes()).toBe(palettesBefore + 1);
  });

  it('signed out, shows the notice to sign in and no bar; the notice starts the sign-in', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'sign-in' });
    const notice = document.querySelector<HTMLButtonElement>('[data-placements-sign-in]')!;
    expect(notice.style.display).toBe('block');
    expect((document.querySelector('[data-placements-bar]') as HTMLElement).style.display).toBe('none');
    notice.click();
    expect(r.said).toContain('begin');
  });

  it('under the WebVerse app, with no pass yet and a store that vouches only for a pass, still shows the notice that asks for one', async () => {
    const r = rig({ token: null, vouched: false, fromHost: true });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'sign-in' });
    const notice = document.querySelector<HTMLButtonElement>('[data-placements-sign-in]')!;
    expect(notice.style.display).toBe('block');
    expect((document.querySelector('[data-placements-bar]') as HTMLElement).style.display).toBe('none');
    notice.click();
    expect(r.said).toContain('begin');
  });

  it('under the app, a pass that comes back to a store that still does not vouch is said, not left to vanish', async () => {
    const r = rig({ token: 'pass', vouched: false, fromHost: true });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'not-vouched' });
    expect(r.said).toContain('This world’s store didn’t accept the edit pass.');
  });

  it('under the app with no pass yet, nothing is said about the store', async () => {
    const r = rig({ token: null, vouched: false, fromHost: true });
    await r.view.ready();
    await r.view.idle();
    expect(r.said).not.toContain('This world’s store didn’t accept the edit pass.');
  });

  it('elsewhere, a store that does not vouch shows no notice', async () => {
    const r = rig({ token: null, vouched: false });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'not-vouched' });
    expect(document.querySelector<HTMLButtonElement>('[data-placements-sign-in]')!.style.display).toBe('none');
  });
});

// A palette item's triggers, on the copies placed from it: each copy plays
// its own clips; a click on a copy (while not placing or holding) runs its
// click bindings, the pointer coming onto it its touch bindings, and placing
// it its place bindings, once.
const doors = (bindings: unknown[]) => ({
  snapshot: {
    world_seq: 41,
    placements: [
      { id: 'door-1', prefab_ref: 'assets/door.glb', transform: T(1), overrides: {}, seq: 40 },
      { id: 'door-2', prefab_ref: 'assets/door.glb', transform: T(-1), overrides: {}, seq: 40 },
    ],
    tombstones: [],
    tombstone_floor: 12,
    retention_floor: 12,
  },
  palette: () => ({ world_seq: 41, prefabs: [{ ref: 'assets/door.glb', label: 'Door', bindings }, { ref: 'assets/lamp.glb', label: 'Lamp' }] }),
});
const lookAt = (r: ReturnType<typeof rig>, x: number) => {
  const cam = r.scene.activeCamera as FreeCamera;
  cam.position.set(x, 0.2, -4);
  cam.setTarget(new Vector3(x, 0, 0));
  r.scene.render();
};
const click = (r: ReturnType<typeof rig>, button = 0) => r.canvas.dispatchEvent(new MouseEvent('mousedown', { button }));
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k }));

describe('triggers on placed copies', () => {
  it('a copy with animate bindings starts still; a click toggles only its own clip', async () => {
    const r = rig(doors([{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }]));
    await r.view.ready();
    await r.view.idle();
    expect(r.groups.get('door-1')!.isPlaying).toBe(false);
    expect(r.groups.get('door-2')!.isPlaying).toBe(false);
    lookAt(r, 1);
    click(r);
    expect(r.groups.get('door-1')!.isPlaying).toBe(true);
    expect(r.groups.get('door-2')!.isPlaying).toBe(false);
    click(r);
    expect(r.groups.get('door-1')!.isPlaying).toBe(false);
    lookAt(r, -1);
    click(r);
    expect(r.groups.get('door-2')!.isPlaying).toBe(true);
    expect(r.groups.get('door-1')!.isPlaying).toBe(false);
    expect(r.sent).toEqual([]);
  });

  it('a visitor who may not edit still clicks a copy', async () => {
    const r = rig({ ...doors([{ on: 'click', animate: 'play', clip: 'Open' }]), token: null });
    await r.view.ready();
    await r.view.idle();
    lookAt(r, 1);
    click(r);
    expect(r.groups.get('door-1')!.isPlaying).toBe(true);
  });

  it('a click while placing places, and runs no trigger', async () => {
    const r = rig(doors([{ on: 'click', animate: 'play', clip: 'Open' }]));
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 1);
    click(r);
    await r.view.idle();
    expect(r.sent.filter((s) => s.method === 'PUT')).toHaveLength(1);
    expect(r.groups.get('door-1')!.isPlaying).toBe(false);
  });

  it('the pointer coming onto a copy runs its touch bindings, once per arrival', async () => {
    const r = rig(doors([{ on: 'touch', animate: 'play', clip: 'Open', loop: true, action: 'door-touched' }]));
    await r.view.ready();
    await r.view.idle();
    lookAt(r, 1);
    r.scene.render();
    expect(r.groups.get('door-1')!.isPlaying).toBe(true);
    expect(r.groups.get('door-1')!.loopAnimation).toBe(true);
    expect(r.groups.get('door-2')!.isPlaying).toBe(false);
    expect(r.acted.filter((a) => (a as { name: string }).name === 'door-touched')).toEqual([{ name: 'door-touched', id: 'door-1', prefab_ref: 'assets/door.glb', on: 'touch' }]);
  });

  it('placing a copy runs its place bindings on that copy alone', async () => {
    const r = rig(doors([{ on: 'place', animate: 'play', clip: 'Open' }]));
    await r.view.ready();
    await r.view.idle();
    key('1');
    await r.view.idle();
    r.scene.render();
    click(r);
    await r.view.idle();
    const placed = r.built.at(-1)!.tag!;
    expect(['door-1', 'door-2']).not.toContain(placed);
    expect(r.groups.get(placed)!.isPlaying).toBe(true);
    expect(r.groups.get('door-1')!.isPlaying).toBe(false);
    expect(r.groups.get('door-2')!.isPlaying).toBe(false);
  });

  it('action fires the named world action once per click, with the placement', async () => {
    const r = rig(doors([{ on: 'click', action: 'door-opened' }, { on: 'wave', action: 'never' }]));
    await r.view.ready();
    await r.view.idle();
    lookAt(r, 1);
    click(r);
    click(r);
    const named = r.acted.filter((a) => ['door-opened', 'never'].includes((a as { name: string }).name));
    expect(named).toEqual([
      { name: 'door-opened', id: 'door-1', prefab_ref: 'assets/door.glb', on: 'click' },
      { name: 'door-opened', id: 'door-1', prefab_ref: 'assets/door.glb', on: 'click' },
    ]);
  });
});

// The placement preview: choosing an item shows a see-through copy that
// follows the pointer, snapped to the visitor's grid when snapping is on,
// turned by Q and E; a click places it where the copy is, and Esc or a
// right click takes it away and places nothing.
describe('the placement preview', () => {
  it('choosing an item creates a see-through ghost that never blocks the pointer, and follows it', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    expect(r.ghosts).toHaveLength(1);
    expect(r.ghosts[0]!.url).toBe(`${STORE}/assets/lamp.glb`);
    const ghost = r.ghosts[0]!;
    expect(ghost.meshes.every((m) => !m.isPickable && m.visibility < 1)).toBe(true);
    expect(r.view.state().placing).toBe('assets/lamp.glb');
    lookAt(r, 3);
    expect(ghost.root.position.x).toBeCloseTo(3, 3);
    // Standing on the floor: the 1 m box's bottom at the hit, so its centre half a metre up.
    expect(ghost.root.position.y).toBeCloseTo(0.5, 1);
    lookAt(r, -2);
    expect(ghost.root.position.x).toBeCloseTo(-2, 3);
    expect(r.sent).toEqual([]);
  });

  it('snap rounds x and z to the grid and keeps the height of the hit', async () => {
    const r = rig({ building: { snap: true, grid: 0.5, rotateStep: 15 } });
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 3.3);
    const p = r.ghosts[0]!.root.position;
    expect(p.x).toBeCloseTo(3.5, 5);
    expect(Math.abs(Math.round(p.z / 0.5) * 0.5 - p.z)).toBeLessThan(1e-9);
    // Snapping moves only x and z: the box stands on the hit (near the floor here), never rounded to the grid.
    const bottom = p.y - 0.5;
    expect(Math.abs(bottom)).toBeLessThan(0.1);
    expect(Math.abs(Math.round(bottom / 0.5) * 0.5 - bottom)).toBeGreaterThan(1e-6);
  });

  it('a copy stands on what it is placed on, its lowest point at the hit, whether its model is centred or built from its base', async () => {
    const centred = rig();
    await centred.view.ready();
    await centred.view.idle();
    key('2');
    await centred.view.idle();
    lookAt(centred, 3);
    // Where the box's bottom is; the same look in a world with a base-built model puts its origin there.
    const hit = centred.ghosts[0]!.root.position.y - 0.5;
    expect(Math.abs(hit)).toBeLessThan(0.1);
    click(centred);
    await centred.view.idle();
    const body = centred.sent[0]!.body as { transform: { position: { y: number } } };
    expect(body.transform.position.y).toBeCloseTo(hit + 0.5, 5);
    centred.view.dispose();

    const based = rig({ ghostOrigin: 'corner' });
    await based.view.ready();
    await based.view.idle();
    key('2');
    await based.view.idle();
    lookAt(based, 3);
    expect(based.ghosts[0]!.root.position.y).toBeCloseTo(hit, 5);
  });

  it('snap puts the item’s own corner on the grid, so a 1 m box centred on its origin fills one square, turned a quarter or not', async () => {
    const r = rig({ building: { snap: true, grid: 1, rotateStep: 90 } });
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 3.3);
    const p = r.ghosts[0]!.root.position;
    expect(p.x).toBeCloseTo(3.5, 5);
    expect(Math.abs(p.z - Math.floor(p.z) - 0.5)).toBeLessThan(1e-6);
    key('q');
    r.scene.render();
    expect(p.x).toBeCloseTo(3.5, 5);
    expect(Math.abs(p.z - Math.floor(p.z) - 0.5)).toBeLessThan(1e-6);
  });

  it('a model whose origin is its corner keeps its origin on the grid', async () => {
    const r = rig({ building: { snap: true, grid: 1, rotateStep: 90 }, ghostOrigin: 'corner' });
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 3.3);
    const p = r.ghosts[0]!.root.position;
    expect(p.x).toBeCloseTo(3, 5);
    expect(Math.abs(Math.round(p.z) - p.z)).toBeLessThan(1e-6);
  });

  it('Q and E turn the ghost by the step; a click places it at the ghost, not where the pointer is now', async () => {
    const r = rig({ building: { snap: true, grid: 1, rotateStep: 30 } });
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 2.2);
    key('q');
    key('q');
    key('e');
    r.scene.render();
    const ghost = r.ghosts[0]!.root;
    const want = Quaternion.RotationAxis(Vector3.Up(), (30 * Math.PI) / 180);
    expect(ghost.rotationQuaternion!.equalsWithEpsilon(want, 1e-6)).toBe(true);
    // The pointer moves on before the click, with no frame between: the ghost is where it was.
    const cam = r.scene.activeCamera as FreeCamera;
    cam.position.set(-3, 0.2, -4);
    cam.setTarget(new Vector3(-3, 0, 0));
    click(r);
    await r.view.idle();
    const body = r.sent[0]!.body as { transform: { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } } };
    // The box's own corner, turned with it, is on a whole metre.
    const corner = new Vector3(-0.5, 0, -0.5).applyRotationQuaternion(want);
    expect(body.transform.position.x + corner.x).toBeCloseTo(Math.round(2.2 + corner.x), 5);
    expect(body.transform.position.x).toBeCloseTo(ghost.position.x, 5);
    expect(body.transform.position.z).toBeCloseTo(ghost.position.z, 5);
    expect(body.transform.rotation.y).toBeCloseTo(want.y, 5);
    expect(body.transform.rotation.w).toBeCloseTo(want.w, 5);
  });

  it('Esc removes the ghost and places nothing', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    r.scene.render();
    key('Escape');
    expect(r.ghosts[0]!.disposed).toBe(true);
    expect(r.view.state().placing).toBeNull();
    click(r);
    await r.view.idle();
    expect(r.sent).toEqual([]);
  });

  it('a right click cancels too, instead of taking hold', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    key('2');
    await r.view.idle();
    lookAt(r, 1);
    click(r, 2);
    expect(r.ghosts[0]!.disposed).toBe(true);
    expect(r.view.state()).toMatchObject({ placing: null, holding: null });
  });

  it('a placement taken hold of and moved stands on what it is moved to, as a new one does', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    lookAt(r, 1);
    click(r, 2);
    expect(r.view.state().holding).toBe('bench-1');
    lookAt(r, 3);
    const node = r.scene.getTransformNodeByName('mesh:bench-1')!;
    expect(node.position.x).toBeCloseTo(3, 3);
    // Its 1 m box's bottom on the floor (just under y=0 here), so its centre about half a metre up.
    expect(node.position.y).toBeGreaterThan(0.4);
    expect(node.position.y).toBeLessThan(0.6);
    click(r, 2);
    await r.view.idle();
    const moved = r.sent.at(-1)!.body as { transform: { position: { y: number } } };
    expect(moved.transform.position.y).toBeCloseTo(node.position.y, 5);
  });

  it('a ghost that arrives after the choice was cancelled is let go of', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    key('2');
    key('Escape');
    await r.view.idle();
    expect(r.ghosts.every((g) => g.disposed)).toBe(true);
  });
});

// The palette, live: a change notice naming the palette reads it again, and
// the bar and the catalog follow.
describe('the palette, live', () => {
  it('a prefab-changed notice reads the palette again', async () => {
    let prefabs = [{ ref: 'assets/bench.glb', label: 'Bench' }];
    const r = rig({ palette: () => ({ world_seq: 41, prefabs }) });
    await r.view.ready();
    await r.view.idle();
    const s = r.socket();
    s.fire('open');
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'garden-changes', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }) });
    const before = r.palettes();
    prefabs = [...prefabs, { ref: 'assets/door.glb', label: 'Door' }];
    // One notice per file the store took: picture, model, description. World_seq does not move on a palette write.
    for (const seq of [1, 2, 3]) s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq, path: 'palette', intent: { description: DESC, kind: 'prefab-changed', ref: 'assets/door.glb', world_seq: 41 }, wid: 'w' } }) });
    // Another world's palette in the same room is not ours.
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 4, path: 'palette', intent: { description: 'https://worlds.example/w/other/placements.json', kind: 'prefab-changed', ref: 'assets/x.glb', world_seq: 9 }, wid: 'w' } }) });
    await r.view.idle();
    // A burst is read at most twice: the read under way, and one after it for whatever came during it.
    expect(r.palettes()).toBeGreaterThanOrEqual(before + 1);
    expect(r.palettes()).toBeLessThanOrEqual(before + 2);
    // The same world_seq again is still a change: palette notices are never deduped by it.
    const after = r.palettes();
    s.fire('message', { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 5, path: 'palette', intent: { description: DESC, kind: 'prefab-changed', ref: 'assets/door.png', world_seq: 41 }, wid: 'w' } }) });
    await r.view.idle();
    expect(r.palettes()).toBe(after + 1);
    expect([...document.querySelectorAll('[data-placements-bar] button')].map((t) => (t as HTMLElement).dataset.prefab)).toEqual(['assets/bench.glb', 'assets/door.glb']);
  });
});

// Opened by a link that asks to sign in (`?sign-in=now`), the
// world signs the visitor in to build at once, in the page, with no click.
// A sign-in to edit is also who the visitor is: the view tells the shell of it once, so the visitor can be named
// by it there and then, whether it was made in the world just now or held by the tab on arrival.
describe('a sign-in to edit is told to the shell', () => {
  it('once, when the visitor signs in in the world', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(r.signIns).toEqual([]);
    r.setUpstream('upstream-token');
    r.signedIn();
    r.signedIn();
    expect(r.signIns).toEqual(['upstream-token']);
  });

  it('on arrival, when the tab already holds one', async () => {
    const r = rig({ upstream: 'held-before' });
    await r.view.ready();
    await r.view.idle();
    expect(r.signIns).toEqual(['held-before']);
  });
});

describe('signing in on arrival', () => {
  it('signed out and asked to, signs in in place and comes back to the page without the request', async () => {
    const r = rig({ token: null, arriving: 'https://worlds.example/w/garden' });
    await r.view.ready();
    await r.view.idle();
    expect(r.said).toContain('begin here https://worlds.example/w/garden');
    expect(r.said).not.toContain('begin');
  });

  it('not asked to, waits for the visitor to press Sign in', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(r.said.some((s) => s.startsWith('begin'))).toBe(false);
  });

  it('already able to build, goes nowhere; and a sign-in that came back is finished once the store vouches', async () => {
    const r = rig({ arriving: 'https://worlds.example/w/garden' });
    await r.view.ready();
    await r.view.idle();
    expect(r.said.some((s) => s.startsWith('begin'))).toBe(false);
    expect(r.said).toContain('resume');
  });
});

// Styles: placements and the placing copy are drawn in the visitor's style,
// or the world's; the visitor is offered the styles the palette's items name.
describe('styles', () => {
  const styles = { basic: 'assets/bench.basic.glb', mid: 'assets/bench.glb', ultra: 'assets/bench.ultra.glb' };
  const styled = () => ({ world_seq: 41, prefabs: [{ ref: 'assets/bench.glb', label: 'Bench', styles }, { ref: 'assets/lamp.glb', label: 'Lamp', styles: { 'hand-made': 'assets/lamp.hand.glb', basic: 'assets/lamp.basic.glb' } }] });

  const modelOfBuilt = (e: unknown): string => (e as VemlMeshEntity).meshResources[0]!.resolved;

  it('choosing a style redraws what is placed, and the copy being placed, in it', async () => {
    const r = rig({ palette: styled });
    await r.view.ready();
    await r.view.idle();
    expect(modelOfBuilt(r.built.at(-1))).toMatch(/assets\/bench\.glb$/);
    r.offers.at(-1)!.choose('basic');
    await r.view.idle();
    expect(r.offers.at(-1)!.current()).toBe('basic');
    expect(modelOfBuilt(r.built.at(-1))).toMatch(/assets\/bench\.basic\.glb$/);
    expect((r.built.at(-1) as VemlMeshEntity).meshResources[0]!.raw).toBe('assets/bench.glb');
    // One copy of the placement, not the old one beside the new.
    expect(r.view.state().drawn).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
    await r.view.idle();
    expect(r.ghosts.at(-1)?.url).toMatch(/assets\/bench\.basic\.glb$/);
    // Choosing again while placing redraws the copy in hand too.
    r.offers.at(-1)!.choose('ultra');
    await r.view.idle();
    expect(r.ghosts.at(-1)?.url).toMatch(/assets\/bench\.ultra\.glb$/);
    expect(modelOfBuilt(r.built.at(-1))).toMatch(/assets\/bench\.ultra\.glb$/);
    // Back to the world's choice.
    r.offers.at(-1)!.choose(undefined);
    await r.view.idle();
    expect(r.offers.at(-1)!.current()).toBeUndefined();
    expect(modelOfBuilt(r.built.at(-1))).toMatch(/assets\/bench\.glb$/);
    // `auto`, as the menu says it, is the world's choice too.
    r.offers.at(-1)!.choose('basic');
    r.offers.at(-1)!.choose('auto');
    await r.view.idle();
    expect(r.offers.at(-1)!.current()).toBeUndefined();
    expect(modelOfBuilt(r.built.at(-1))).toMatch(/assets\/bench\.glb$/);
  });

  it('only a style this world’s items name can be chosen', async () => {
    const r = rig({ palette: styled });
    await r.view.ready();
    await r.view.idle();
    const before = r.built.length;
    r.offers.at(-1)!.choose('neon');
    r.offers.at(-1)!.choose('constructor');
    await r.view.idle();
    expect(r.offers.at(-1)!.current()).toBeUndefined();
    expect(r.built.length).toBe(before);
  });

  it('without a choice of the visitor’s, draws the world’s style', async () => {
    const world = rig({ worldStyle: 'ultra', palette: styled });
    await world.view.ready();
    await world.view.idle();
    expect(modelOfBuilt(world.built[0])).toMatch(/assets\/bench\.ultra\.glb$/);
  });

  it('with neither a choice nor the world’s style, draws each item’s own ref', async () => {
    const plain = rig({ palette: styled });
    await plain.view.ready();
    await plain.view.idle();
    expect(modelOfBuilt(plain.built[0])).toMatch(/assets\/bench\.glb$/);
  });

  it('offers the styles the palette’s items name, sorted, once each; a choice lasts only while in the world', async () => {
    const r = rig({ palette: styled });
    await r.view.ready();
    await r.view.idle();
    expect(r.offers.at(-1)!.names).toEqual(['basic', 'hand-made', 'mid', 'ultra']);
    r.offers.at(-1)!.choose('basic');
    // Leaving the world, its styles are offered no more.
    r.view.dispose();
    expect(r.offers.at(-1)!.names).toEqual([]);
    // Coming to a world again starts from the world's choice: nothing was kept.
    const again = rig({ palette: styled });
    await again.view.ready();
    await again.view.idle();
    expect(again.offers.at(-1)!.current()).toBeUndefined();
    expect(modelOfBuilt(again.built[0])).toMatch(/assets\/bench\.glb$/);
  });
});

// Each item's picture in the bar, with its name as the picture's alt text.
describe('pictures in the bar', () => {
  it('shows an item’s picture, named by its alt text', async () => {
    const r = rig({ palette: () => ({ world_seq: 41, prefabs: [{ ref: 'assets/bench.glb', label: 'Bench', thumbnail: 'assets/bench.png' }] }) });
    await r.view.ready();
    await r.view.idle();
    const img = document.querySelector<HTMLImageElement>('[data-placements-bar] button[data-prefab="assets/bench.glb"] img')!;
    expect(img.getAttribute('src')).toMatch(/assets\/bench\.png$/);
    expect(img.getAttribute('alt')).toBe('Bench');
  });
});

// The Build menu: its own panel beside the bar, as the old MyWorlds had it.
describe('the build menu', () => {
  it('is its own menu, not a section of WebVerse’s: the button at the end of the bar opens it, B toggles it, Esc closes it', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    expect(menuSectionsOf(document).find((s) => s.id === 'build')).toBeUndefined();
    const panel = document.querySelector<HTMLElement>('[data-build-panel]')!;
    const open = document.querySelector<HTMLElement>('[data-placements-open-build]')!;
    // Beside the bar's slots, shown with them.
    expect(open.style.display).not.toBe('none');
    expect(panel.hidden).toBe(true);
    open.click();
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('[data-build-item][data-prefab="assets/lamp.glb"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel.hidden).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    expect(panel.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    expect(panel.hidden).toBe(true);
    // Choosing an item closes it, so the visitor goes straight to placing.
    open.click();
    panel.querySelector<HTMLElement>('[data-build-item][data-prefab="assets/lamp.glb"]')!.click();
    expect(panel.hidden).toBe(true);
    expect(r.view.state().placing).toBe('assets/lamp.glb');
  });

  it('B does nothing while the visitor is typing', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    expect(document.querySelector<HTMLElement>('[data-build-panel]')!.hidden).toBe(true);
  });

  it('is added once editing is offered; choosing from it fills the current slot and starts placing', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const build = buildOf()!;
    expect(build.shown()).toBe(true);
    document.body.appendChild(build.body);
    build.opened?.();
    const lamp = build.body.querySelector<HTMLElement>('[data-build-item][data-prefab="assets/lamp.glb"]')!;
    lamp.click();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ chosen: 'assets/lamp.glb', placing: 'assets/lamp.glb' });
    expect((document.querySelector('[data-placements-bar] button') as HTMLElement).dataset.prefab).toBe('assets/lamp.glb');
    expect(r.ghosts).toHaveLength(1);
    // Add a template is for a visitor with the palette scope; under owner there are no scopes to read.
    expect(build.body.querySelector<HTMLElement>('[data-build-add]')!.hidden).toBe(true);
  });

  it('is not shown to a visitor who may not edit, and is gone with the view', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(buildOf()?.shown() ?? false).toBe(false);
    r.view.dispose();
    expect(buildOf()).toBeUndefined();
  });

  it('its Placement rows keep the visitor’s tools in this browser, and placing uses them', async () => {
    globalThis.localStorage.removeItem('webverse:placements-building');
    const r = rig();
    cleanup.push(() => globalThis.localStorage.removeItem('webverse:placements-building'));
    await r.view.ready();
    await r.view.idle();
    const build = buildOf()!;
    document.body.appendChild(build.body);
    build.opened?.();
    const snap = build.body.querySelector<HTMLInputElement>('[data-build-field="snap"]')!;
    expect(snap.checked).toBe(false);
    snap.checked = true;
    snap.dispatchEvent(new Event('change'));
    const grid = build.body.querySelector<HTMLSelectElement>('[data-build-field="grid"]')!;
    grid.value = '2';
    grid.dispatchEvent(new Event('change'));
    expect(JSON.parse(globalThis.localStorage.getItem('webverse:placements-building')!)).toEqual({ snap: true, grid: 2, rotateStep: 15 });
    key('2');
    await r.view.idle();
    lookAt(r, 3.3);
    // On the 2 m grid: the 1 m box's corner at 2, so its centre at 2.5.
    expect(r.ghosts[0]!.root.position.x).toBeCloseTo(2.5, 5);
  });

  it('offers Add a template to a visitor granted palette, and not to one granted only placement', async () => {
    const withPalette = rig({ scopes: ['placement', 'palette'] });
    await withPalette.view.ready();
    await withPalette.view.idle();
    const build = buildOf()!;
    build.opened?.();
    expect(build.body.querySelector<HTMLElement>('[data-build-add]')!.hidden).toBe(false);
    withPalette.view.dispose();
    const placementOnly = rig({ scopes: ['placement'] });
    await placementOnly.view.ready();
    await placementOnly.view.idle();
    const again = buildOf()!;
    expect(again.shown()).toBe(true);
    again.opened?.();
    expect(again.body.querySelector<HTMLElement>('[data-build-add]')!.hidden).toBe(true);
  });

  it('offers the world picture to its owner, and not to a visitor granted only placement', async () => {
    const owner = rig({ scopes: ['owner', 'palette', 'placement'], picture: true });
    await owner.view.ready();
    await owner.view.idle();
    const build = buildOf()!;
    build.opened?.();
    expect(build.body.querySelector<HTMLElement>('[data-build-picture]')!.hidden).toBe(false);
    owner.view.dispose();
    const editor = rig({ scopes: ['placement', 'palette'], picture: true });
    await editor.view.ready();
    await editor.view.idle();
    const again = buildOf()!;
    expect(again.shown()).toBe(true);
    again.opened?.();
    expect(again.body.querySelector<HTMLElement>('[data-build-picture]')!.hidden).toBe(true);
  });


  it('signing in, with no click or key after it, asks the grants and offers the bar and its Build button', async () => {
    let pass: string | null = null;
    const r = rig({ scopes: ['owner', 'palette', 'placement'], token: () => pass });
    await r.view.ready();
    await r.view.idle();
    const notice = document.querySelector<HTMLElement>('[data-placements-sign-in]')!;
    const bar = document.querySelector<HTMLElement>('[data-placements-bar]')!;
    const open = () => document.querySelector<HTMLElement>('[data-placements-open-build]')!;
    expect(notice.style.display).toBe('block');
    expect(bar.style.display).toBe('none');
    // The popup closes and the pass is kept; the flow says so, and nothing else happens on the page.
    pass = 'pass';
    r.signedIn();
    // Watched without asking the view anything: asking would itself start the grants request.
    await vi.waitFor(() => expect(bar.style.display).toBe('flex'));
    expect(r.view.state()).toMatchObject({ offered: true, reason: null });
    expect(notice.style.display).toBe('none');
    expect(bar.style.display).toBe('flex');
    expect(open().style.display).not.toBe('none');
  });
});

// The language's shapes in the Build menu: every VEML primitive, placed in a
// chosen colour as a `primitive:<shape>` placement whose overrides carry the
// colour; and a world may say `placements.shapes="none"`.
describe('shapes in the build section', () => {
  it('offers every shape with a colour; choosing one places it in that colour, as a primitive', async () => {
    const r = rig({ scopes: ['owner', 'palette', 'placement'] });
    await r.view.ready();
    await r.view.idle();
    const build = buildOf()!;
    build.opened?.();
    const shapes = [...build.body.querySelectorAll<HTMLElement>('[data-build-shape]')].map((b) => b.dataset.buildShape);
    expect(shapes).toEqual(['cube', 'sphere', 'capsule', 'cylinder', 'plane', 'torus', 'cone', 'rectangular-pyramid', 'tetrahedron', 'prism', 'arch']);
    const color = build.body.querySelector<HTMLInputElement>('[data-build-color]')!;
    color.value = '#ff8800';
    color.dispatchEvent(new Event('change'));
    build.body.querySelector<HTMLElement>('[data-build-shape="sphere"]')!.click();
    expect(r.view.state().placing).toBe('primitive:sphere');
    await r.view.idle();
    // The see-through copy is the shape itself, in the chosen colour, built as the world builds it, not a model from the store.
    expect(r.built.find((e) => e.id === 'placement-preview:sphere')).toMatchObject({ type: 'spheremesh', color: '#ff8800' });
    expect(r.ghosts).toHaveLength(0);
    r.scene.render();
    r.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    await r.view.idle();
    expect(r.sent[0]).toMatchObject({ method: 'PUT', body: { prefab_ref: 'primitive:sphere', overrides: { color: '#ff8800' } } });
    // Drawn as the language's sphere, in that colour; and it took a slot in the bar, named for what it is.
    expect(r.built.at(-1)).toMatchObject({ type: 'spheremesh', color: '#ff8800', tag: expect.not.stringMatching(/^placement-preview/) });
    const cells = [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')];
    expect(cells.map((c) => c.dataset.prefab)).toContain('primitive:sphere');
    expect(cells.find((c) => c.dataset.prefab === 'primitive:sphere')?.textContent).toContain('Sphere');
  });

  it('a world that says shapes="none" offers no shapes, and its bar holds only the palette', async () => {
    const r = rig({ scopes: ['owner', 'palette', 'placement'], shapes: 'none' });
    await r.view.ready();
    await r.view.idle();
    const build = buildOf()!;
    build.opened?.();
    expect(build.body.querySelectorAll('[data-build-shape]')).toHaveLength(0);
    expect([...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')].map((c) => c.dataset.prefab)).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
  });
});

// A world's script adds buttons to the bar and the Build menu, as the old
// dock took tools: a name, a picture and what a press does; nine slots in
// the bar, shared with the items; a tool goes when removed.
describe('tools a script adds to the dock', () => {
  it('a tool takes a bar slot and a Build entry; a press, a click or its number key runs it; removing it takes it away', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const pressed: string[] = [];
    const id = r.view.addTool('Lights', 'https://worlds.example/w/garden/lights.png', () => pressed.push('lights'));
    expect(id).toMatch(/^tool:/);
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')];
    expect(cells().map((c) => c.dataset.prefab)).toEqual(['assets/bench.glb', 'assets/lamp.glb', id]);
    const cell = cells()[2]!;
    expect(cell.title).toBe('Lights');
    expect(cell.querySelector('img')?.getAttribute('src')).toBe('https://worlds.example/w/garden/lights.png');
    cell.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }));
    expect(pressed).toEqual(['lights', 'lights']);
    // A tool is not an item: pressing it placed nothing.
    expect(r.view.state().placing).toBeNull();
    expect(r.sent).toHaveLength(0);
    const build = buildOf()!;
    build.opened?.();
    const entry = build.body.querySelector<HTMLElement>(`[data-build-tool="${id}"]`)!;
    expect(entry.textContent).toContain('Lights');
    entry.click();
    expect(pressed).toEqual(['lights', 'lights', 'lights']);
    expect(r.view.removeTool(id!)).toBe(true);
    expect(cells().map((c) => c.dataset.prefab)).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
    expect(r.view.removeTool(id!)).toBe(false);
  });

  it('nine is the bar: a tenth tool is refused, and ClearTools empties the tools and keeps the items', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const ids = Array.from({ length: 7 }, (_, i) => r.view.addTool(`Tool ${i + 1}`, null, () => {}));
    expect(ids.every((x) => typeof x === 'string')).toBe(true);
    expect(r.view.addTool('One too many', null, () => {})).toBeNull();
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')];
    expect(cells()).toHaveLength(9);
    r.view.clearTools();
    expect(cells().map((c) => c.dataset.prefab)).toEqual(['assets/bench.glb', 'assets/lamp.glb']);
  });

  it('on a narrow screen the dock shows only the slots that fit beside the Build button, and all nine again when it widens', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    for (let i = 0; i < 7; i++) r.view.addTool(`Tool ${i + 1}`, null, () => {});
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')];
    const wide = window.innerWidth;
    const all = cells().map((c) => c.dataset.prefab);
    expect(all).toHaveLength(9);
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
      window.dispatchEvent(new Event('resize'));
      // 375 px, 16 px each side: five 56 px buttons with their gaps, one of them Build. The first four slots show.
      expect(cells().map((c) => c.dataset.prefab)).toEqual(all.slice(0, 4));
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide });
      window.dispatchEvent(new Event('resize'));
      expect(cells()).toHaveLength(9);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide });
    }
  });

  it('with the touch sticks showing, the dock sits between them, and above the touch buttons where too few slots fit between', async () => {
    const r = rig({ touch: true });
    await r.view.ready();
    await r.view.idle();
    for (let i = 0; i < 7; i++) r.view.addTool(`Tool ${i + 1}`, null, () => {});
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')];
    const dock = () => document.querySelector<HTMLElement>('[data-placements-bar]')!.parentElement!;
    const wide = window.innerWidth;
    try {
      // A phone on its side, 800 px: two 144 px stick corners and a 12 px gap each, so six slots and Build between them.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
      window.dispatchEvent(new Event('resize'));
      expect(cells()).toHaveLength(6);
      expect(dock().style.bottom).toBe('16px');
      // Upright, 375 px: nothing fits between the sticks, so the dock rises over the jump and fly buttons, full width.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
      window.dispatchEvent(new Event('resize'));
      expect(cells()).toHaveLength(4);
      expect(parseInt(dock().style.bottom, 10)).toBeGreaterThanOrEqual(24 + 120 + 16 + 64 + 12 + 64);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide });
    }
  });

  it('the dock is one rounded panel of round buttons; the chosen slot is marked, and the mark follows the choice', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const dock = document.querySelector<HTMLElement>('[data-placements-dock]');
    expect(dock).not.toBeNull();
    expect(dock!.contains(document.querySelector('[data-placements-bar]'))).toBe(true);
    expect(dock!.contains(document.querySelector('[data-placements-open-build]'))).toBe(true);
    const marked = () => [...document.querySelectorAll<HTMLElement>('[data-placements-bar] button')].filter((c) => c.dataset.chosen !== undefined).map((c) => c.dataset.prefab);
    expect(marked()).toEqual(['assets/bench.glb']);
    key('2');
    await r.view.idle();
    expect(marked()).toEqual(['assets/lamp.glb']);
  });

  it('pointing at a slot names it above the dock, and the name goes when the pointer leaves; choosing one names it too', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const name = () => document.querySelector<HTMLElement>('[data-placements-dock-name]')!;
    expect(name().hidden).toBe(true);
    const lamp = document.querySelector<HTMLElement>('[data-placements-bar] button[data-prefab="assets/lamp.glb"]')!;
    lamp.dispatchEvent(new Event('pointerenter'));
    expect(name().hidden).toBe(false);
    expect(name().textContent).toBe('Lamp');
    lamp.dispatchEvent(new Event('pointerleave'));
    expect(name().hidden).toBe(true);
    key('1');
    await r.view.idle();
    expect(name().hidden).toBe(false);
    expect(name().textContent).toBe('Bench');
  });

  it('the dock is hidden whole where editing is not offered', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(document.querySelector<HTMLElement>('[data-placements-dock]')!.style.display).toBe('none');
  });

  it('without the touch sticks, the dock stays at the bottom', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    const dock = document.querySelector<HTMLElement>('[data-placements-bar]')!.parentElement!;
    expect(dock.style.bottom).toBe('16px');
  });

  it('a tool is refused where the world offers no editing bar', async () => {
    const r = rig({ token: null });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state().offered).toBe(false);
    expect(r.view.addTool('Lights', null, () => {})).toBeNull();
  });
});

// A world that names another world's description (a public file) must not edit that world in the visitor's name.
describe('a world that borrows another world’s description', () => {
  it('draws the placements, offers no editing, seeks no pass and sends none, and says why', async () => {
    const r = rig({ documents: ['https://worlds.example/w/another/index.veml'] });
    await r.view.ready();
    await r.view.idle();
    // Reading is sessionless: what is there is drawn.
    expect(r.built.map((e) => e.tag)).toEqual(['bench-1']);
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'not-vouched' });
    // The pass flow is told the store does not vouch, so it neither starts a sign-in nor trades one for a pass.
    expect(r.flowVouched()).toBe(false);
    expect(r.said).not.toContain('resume');
    // Clicking, the default place key, sends nothing.
    r.scene.render();
    r.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    await r.view.idle();
    expect(r.sent).toEqual([]);
    expect(r.withPass).toEqual([]);
    expect(r.warned).toContain('veml:placements:document-not-vouched');
  });

  it('a store that lists no documents at all is treated the same, and said the same', async () => {
    const r = rig({ documents: 'absent' });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'not-vouched' });
    expect(r.flowVouched()).toBe(false);
    expect(r.withPass).toEqual([]);
    expect(r.warned).toContain('veml:placements:document-not-vouched');
  });

  it('under the WebVerse app, a borrowing world is not offered the host’s sign-in either', async () => {
    const r = rig({ documents: ['https://worlds.example/w/another/index.veml'], fromHost: true, token: null });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'not-vouched' });
    expect(r.flowVouched()).toBe(false);
    expect(r.said.filter((x) => x.startsWith('begin'))).toEqual([]);
  });

  it('a borrowing world that turns editing off gets no pass either: a sign-in that came back is not traded for one', async () => {
    // With editing off the editor's reason is the hint, not the store. The pass flow must still be told the store
    // does not vouch, or a sign-in waiting in the tab would be exchanged for the honest world's pass.
    const lists: Rig['documents'][] = [['https://worlds.example/w/another/index.veml'], 'absent'];
    for (const documents of lists) {
      const r = rig({ documents, editHint: 'none' });
      await r.view.ready();
      await r.view.idle();
      expect(r.view.state()).toMatchObject({ offered: false, reason: 'hint-off' });
      expect(r.flowVouched()).toBe(false);
      expect(r.said).not.toContain('resume');
      expect(r.withPass).toEqual([]);
    }
    // The same under the WebVerse app, and where the store does not list the description at all.
    const others: Rig[] = [{ documents: ['https://worlds.example/w/another/index.veml'], fromHost: true, token: null }, { vouched: false }];
    for (const o of others) {
      const r = rig({ ...o, editHint: 'none' });
      await r.view.ready();
      await r.view.idle();
      expect(r.flowVouched()).toBe(false);
      expect(r.said).not.toContain('resume');
      expect(r.withPass).toEqual([]);
    }
  });

  it('the world’s own document with editing off keeps its pass, as before: only the offer is hidden', async () => {
    const r = rig({ editHint: 'none' });
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: false, reason: 'hint-off' });
    expect(r.flowVouched()).toBe(true);
    expect(r.said).toContain('resume');
  });

  it('the world’s own document edits as before', async () => {
    const r = rig();
    await r.view.ready();
    await r.view.idle();
    expect(r.view.state()).toMatchObject({ offered: true });
    expect(r.flowVouched()).toBe(true);
    expect(r.warned).toEqual([]);
  });
});

// The world's scripts reach the programs its store runs through the view (script interface §11): the view
// owns the description, the pass and the room, so it is where a request is built and a notice is heard.
describe('the store’s plugins, through the view', () => {
  const welcome = { data: encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'garden-changes', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }) };
  const notice = (intent: object, seq = 1) => ({ data: encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq, path: 'plugins', intent, wid: 'w' } }) });
  const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };

  it('has no client until the store was read, and one afterwards', async () => {
    const r = rig({ plugins: true });
    expect(r.view.worldos).toBeUndefined();
    await r.view.ready();
    expect(r.view.worldos).toBeDefined();
  });

  it('asks <plugins>/<name>/<verb> with the visitor’s pass', async () => {
    const r = rig({ plugins: true });
    await r.view.ready();
    await r.view.idle();
    expect(await r.view.worldos!.request('desk', 'echo', { a: 1 })).toEqual({ status: 200, body: { said: 'hello' } });
    expect(r.asked).toEqual([{ method: 'POST', url: `${STORE}/plugins/desk/echo`, authorization: 'Bearer pass', body: { a: 1 } }]);
  });

  it('asks with no pass when the visitor holds none', async () => {
    const r = rig({ plugins: true, token: null });
    await r.view.ready();
    await r.view.idle();
    expect(await r.view.worldos!.request('desk', 'echo', 1)).toEqual({ status: 200, body: { said: 'hello' } });
    expect(r.asked[0]!.authorization).toBeUndefined();
  });

  it('answers null, and sends nothing, for a description with no plugins, or one the store does not vouch for', async () => {
    const none = rig();
    await none.view.ready();
    expect(await none.view.worldos!.request('desk', 'echo', 1)).toBeNull();
    expect(none.asked).toEqual([]);
    const unvouched = rig({ plugins: true, vouched: false });
    await unvouched.view.ready();
    expect(await unvouched.view.worldos!.request('desk', 'echo', 1)).toBeNull();
    expect(unvouched.asked).toEqual([]);
  });

  it('sends nothing, pass or no pass, when the store does not list this world’s own document', async () => {
    // The description is vouched for, and editing is offered as before; its plugins are for another document.
    const r = rig({ plugins: true, pluginDocuments: ['https://worlds.example/w/another/index.veml'] });
    await r.view.ready();
    await r.view.idle();
    expect(await r.view.worldos!.request('desk', 'echo', 1)).toBeNull();
    r.view.worldos!.subscribe('desk', 'progress', () => {});
    await settle();
    expect(r.asked).toEqual([]);
  });

  it('a notice at the path plugins naming this world reads the topic, and hands on the store’s body', async () => {
    let latest = { n: 0, body: null as unknown };
    const r = rig({ plugins: true, told: () => latest });
    await r.view.ready();
    await r.view.idle();
    const heard: unknown[] = [];
    r.view.worldos!.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await settle();
    const s = r.socket();
    s.fire('open');
    s.fire('message', welcome);
    await r.view.idle();
    const reads = () => r.asked.filter((a) => a.url === `${STORE}/plugins/desk/topics/progress`).length;
    expect(reads()).toBe(1);
    // Read spacing is the client's own; wait it out with real time, which is short.
    await new Promise((ok) => setTimeout(ok, 550));
    latest = { n: 9, body: { done: 1 } };
    // Another world's notice in the same room is not ours.
    s.fire('message', notice({ description: 'https://worlds.example/w/other/placements.json', plugin: 'desk', plugin_topic: 'progress', n: 9 }, 1));
    await settle();
    expect(reads()).toBe(1);
    s.fire('message', notice({ description: DESC, plugin: 'desk', plugin_topic: 'progress', n: 9, body: 'forged' }, 2));
    await settle();
    expect(reads()).toBe(2);
    expect(heard).toEqual([[{ done: 1 }, 9]]);
    expect(r.asked.filter((a) => a.url.includes('/topics/')).every((a) => a.authorization === undefined)).toBe(true);
  });

  it('a world whose notices carry a topic acts on that topic and not on its description', async () => {
    let latest = { n: 0, body: null as unknown };
    const r = rig({ plugins: true, topic: 't-5f1c9a', told: () => latest });
    await r.view.ready();
    await r.view.idle();
    const heard: unknown[] = [];
    r.view.worldos!.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await settle();
    const s = r.socket();
    s.fire('open');
    s.fire('message', welcome);
    await new Promise((ok) => setTimeout(ok, 550));
    latest = { n: 3, body: 'three' };
    s.fire('message', notice({ description: DESC, plugin: 'desk', plugin_topic: 'progress', n: 3 }, 1));
    await settle();
    expect(heard).toEqual([]);
    s.fire('message', notice({ topic: 't-5f1c9a', plugin: 'desk', plugin_topic: 'progress', n: 3 }, 2));
    await settle();
    expect(heard).toEqual([['three', 3]]);
  });

  it('closing the world lets go of the client', async () => {
    const r = rig({ plugins: true });
    await r.view.ready();
    const client = r.view.worldos!;
    r.view.dispose();
    expect(await client.request('desk', 'echo', 1)).toBeNull();
    expect(client.subscribe('desk', 'progress', () => {})).toBeNull();
  });
});

describe('a store refuses a request for want of standing', () => {
  const offer = (): HTMLElement => document.querySelector<HTMLElement>('[data-placements-sign-in]')!;
  const open = async (o: Rig) => {
    const r = rig({ plugins: true, ...o });
    await r.view.ready();
    await r.view.idle();
    return r;
  };

  it('offers Sign in, with no word of editing, in a world that turns editing off, and a press begins it', async () => {
    for (const pluginStatus of [401, 403]) {
      const r = await open({ editHint: 'none', token: null, pluginStatus });
      expect(offer().style.display).toBe('none');
      expect(await r.view.worldos!.request('desk', 'arm', 1)).toEqual({ status: pluginStatus, body: { said: 'hello' } });
      expect([offer().style.display, offer().textContent]).toEqual(['block', 'Sign in']);
      expect(r.said).not.toContain('begin');
      offer().click();
      expect(r.said).toContain('begin');
      r.view.dispose();
      document.body.innerHTML = '';
    }
  });

  it('never offers it for a pass issuer this WebVerse does not list', async () => {
    const r = await open({ editHint: 'none', token: null, pluginStatus: 401, trusted: false });
    await r.view.worldos!.request('desk', 'arm', 1);
    expect(offer().style.display).toBe('none');
  });

  it('offers nothing for a request the store took, nor to a visitor who is signed in and still refused', async () => {
    const taken = await open({ editHint: 'none', token: null });
    await taken.view.worldos!.request('desk', 'arm', 1);
    expect(offer().style.display).toBe('none');
    taken.view.dispose();
    document.body.innerHTML = '';
    const signedIn = await open({ editHint: 'none', pluginStatus: 403 });
    await signedIn.view.worldos!.request('desk', 'arm', 1);
    expect(offer().style.display).toBe('none');
  });

  it('still says "to edit" where the world offers editing', async () => {
    const r = await open({ token: null, pluginStatus: 401 });
    await r.view.worldos!.request('desk', 'arm', 1);
    expect([offer().style.display, offer().textContent]).toEqual(['block', 'Sign in to edit this world']);
  });

  it('does not ask again once the visitor has signed in: the next request the script makes carries the pass', async () => {
    let pass: string | null = null;
    const r = await open({ editHint: 'none', token: () => pass, pluginStatus: 401 });
    await r.view.worldos!.request('desk', 'arm', 1);
    expect(r.asked).toHaveLength(1);
    pass = 'pay.sig';
    r.signedIn();
    await r.view.idle();
    expect(offer().style.display).toBe('none');
    expect(r.asked).toHaveLength(1);
    await r.view.worldos!.request('desk', 'arm', 2);
    expect(r.asked.map((a) => a.authorization)).toEqual([undefined, 'Bearer pay.sig']);
  });

  it('under the WebVerse app, asks the page around the frame once on a refusal, and offers nothing itself: the page asks the visitor', async () => {
    const r = await open({ editHint: 'none', token: null, pluginStatus: 401, trusted: false, ownerPort: true });
    expect(r.posted).toEqual([]);
    await r.view.worldos!.request('desk', 'arm', 1);
    await r.view.worldos!.request('desk', 'arm', 1);
    expect(r.posted).toHaveLength(1);
    const { id, ...rest } = r.posted[0]!;
    expect(rest).toEqual({ type: 'sign-in', issuer: 'https://id.example/auth/v1', audience: 'shell-client', resource: 'https://wos.example', description: DESC });
    // Whatever the page says back short of a pass, the frame draws no offer and sends nothing more.
    r.pageSays({ type: 'sign-in', id, at: 'identity.example' });
    expect(offer().style.display).toBe('none');
    offer().click();
    expect(r.posted).toHaveLength(1);
    // The pass the page hands back is the one the script's next request carries, to the store's plugins alone.
    r.pageSays({ type: 'sign-in', id, pass: 'pay.sig' });
    expect(offer().style.display).toBe('none');
    await r.view.worldos!.request('desk', 'arm', 2);
    expect(r.asked.map((a) => [a.url, a.authorization])).toEqual([[`${STORE}/plugins/desk/arm`, undefined], [`${STORE}/plugins/desk/arm`, undefined], [`${STORE}/plugins/desk/arm`, 'Bearer pay.sig']]);
    expect(r.withPass.every((url) => url.startsWith('https://wos.example/'))).toBe(true);
  });

  it('under the app, a flow whose pass comes from the world’s host is left as it is', async () => {
    const r = await open({ editHint: 'none', token: null, pluginStatus: 401, trusted: false, ownerPort: true, fromHost: true });
    await r.view.worldos!.request('desk', 'arm', 1);
    expect(r.posted).toEqual([]);
  });
});
