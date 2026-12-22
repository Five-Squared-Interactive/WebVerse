// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The frame's side of signing in for a world whose store names its own pass issuer: what it asks the page around it
// on its port, and when; what it takes back; and that StraightFour hands the view that port only under a host.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withOwnerSignIn, type OwnerPort } from '../../src/scene/placements/ownerSignIn';
import type { PassFlow } from '../../src/scene/placements/passFlow';

const ASK = { passIssuer: 'https://passes.example', audience: 'bosun', resource: 'https://wos.example', description: 'https://worlds.example/a/placements.json' };

function rig(o: { vouched?: boolean; baseToken?: string | null; keepsListeners?: boolean } = {}) {
  const posted: Array<Record<string, unknown>> = [];
  const listeners = new Set<(event: { data: unknown }) => void>();
  const port: OwnerPort = {
    postMessage: (m) => void posted.push(m as Record<string, unknown>),
    addEventListener: (_type, l) => void listeners.add(l),
    ...(o.keepsListeners ? {} : { removeEventListener: (_type: 'message', l: (event: { data: unknown }) => void) => void listeners.delete(l) }),
  };
  const begun: string[] = [];
  let changed = 0;
  const base: PassFlow = {
    token: () => o.baseToken ?? null,
    trusted: () => false,
    upstream: () => null,
    begin: () => void begun.push('base'),
    beginHere: () => undefined,
    resume: () => undefined,
    idle: () => Promise.resolve(),
    dispose: () => void begun.push('disposed'),
  };
  let vouched = o.vouched ?? true;
  const flow = withOwnerSignIn(base, port, { ...ASK, vouched: () => vouched, changed: () => void changed++ });
  const tell = (data: unknown): void => {
    for (const l of [...listeners]) l({ data });
  };
  return { flow, posted, begun, tell, changed: () => changed, listeners, vouch: (v: boolean) => void (vouched = v) };
}

describe('the frame asks the page around it to sign the visitor in', () => {
  it('asks nothing when it is made: nothing leaves before the store refuses a request', () => {
    const r = rig();
    expect(r.posted).toEqual([]);
    expect([r.flow.trusted(), r.flow.token()]).toEqual([false, null]);
  });

  it('asks once on a refusal, with the pass issuer, the client, the store and the description, and nothing else', () => {
    const r = rig();
    r.flow.refused?.();
    r.flow.refused?.();
    expect(r.posted).toHaveLength(1);
    const { id, ...rest } = r.posted[0]!;
    expect(typeof id).toBe('number');
    expect(rest).toEqual({ type: 'sign-in', issuer: ASK.passIssuer, audience: ASK.audience, resource: ASK.resource, description: ASK.description });
  });

  it('asks nothing while the store does not vouch for this world, or while a pass is held already', () => {
    const unvouched = rig({ vouched: false });
    unvouched.flow.refused?.();
    expect(unvouched.posted).toEqual([]);
    const held = rig({ baseToken: 'pay.sig' });
    held.flow.refused?.();
    expect(held.posted).toEqual([]);
  });

  it('offers nothing of its own, whatever the page says: the page asks the visitor, and a press here goes where it went before', () => {
    const r = rig();
    r.flow.refused?.();
    const id = r.posted[0]!.id;
    r.tell({ type: 'sign-in', id, at: 'identity.example' });
    expect([r.flow.trusted(), r.changed()]).toEqual([false, 0]);
    expect((r.flow as { signInAt?: unknown }).signInAt).toBeUndefined();
    r.flow.begin();
    expect(r.begun).toEqual(['base']);
    // The one ask is all it ever sends: nothing it posts can stand for a press.
    expect(r.posted).toHaveLength(1);
  });

  it('holds the pass the page hands back, and says so', () => {
    const r = rig();
    r.flow.refused?.();
    r.tell({ type: 'sign-in', id: r.posted[0]!.id, pass: 'pay.sig' });
    expect([r.flow.token(), r.changed()]).toEqual(['pay.sig', 1]);
  });

  it('takes no answer meant for another view, nor one that is not an answer', () => {
    const r = rig();
    r.flow.refused?.();
    const id = r.posted[0]!.id as number;
    for (const data of [{ type: 'sign-in', id: id + 1, pass: 'pay.sig' }, { type: 'pass', id, pass: 'pay.sig' }, { type: 'sign-in', id, pass: '' }, { type: 'sign-in', id, pass: 7 }, { type: 'sign-in', id }, null, 'sign-in']) r.tell(data);
    expect([r.flow.token(), r.changed()]).toEqual([null, 0]);
  });

  it('lets the pass go with the view, and hears nothing afterwards', () => {
    const r = rig();
    r.flow.refused?.();
    const id = r.posted[0]!.id;
    r.tell({ type: 'sign-in', id, pass: 'pay.sig' });
    r.flow.dispose();
    expect(r.flow.token()).toBeNull();
    expect(r.listeners.size).toBe(0);
    expect(r.begun).toEqual(['disposed']);
    r.tell({ type: 'sign-in', id, pass: 'pay.two' });
    expect(r.flow.token()).toBeNull();
  });

  it('hears nothing after its view closes, on a port it cannot stop listening to either', () => {
    const r = rig({ keepsListeners: true });
    r.flow.refused?.();
    const id = r.posted[0]!.id;
    r.flow.dispose();
    r.tell({ type: 'sign-in', id, pass: 'pay.sig' });
    expect([r.flow.token(), r.changed()]).toEqual([null, 0]);
  });

  it('two views in one frame never share an id', () => {
    const a = rig();
    const b = rig();
    a.flow.refused?.();
    b.flow.refused?.();
    expect(a.posted[0]!.id).not.toBe(b.posted[0]!.id);
  });

  it('its code has no word for a press, a site to name, or a second message', () => {
    const own = readFileSync(join(__dirname, '../../src/scene/placements/ownerSignIn.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(own).not.toMatch(/\bgo\b|signInAt|\bat\b|RegExp|\/\^/);
    expect(own.match(/port\.postMessage\(/g)).toHaveLength(1);
  });
});

describe('StraightFour, wired', () => {
  const strip = (file: string): string => readFileSync(join(__dirname, '../../src', file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  it('hands the view the port it was started on only under a host, and loads the asking with the view, not with first paint', () => {
    const main = strip('main.ts');
    expect(main).toMatch(/\.\.\.\(hostedPort \? \{ ownerPort: hostedPort \} : \{\}\)/);
    expect(main).not.toMatch(/placements\/ownerSignIn/);
    expect(strip('scene/worldSession.ts')).not.toMatch(/import (?!type)[^;]*placements\/ownerSignIn/);
    expect(strip('scene/placements/placementsView.ts')).toMatch(/from '\.\/ownerSignIn'/);
  });
});
