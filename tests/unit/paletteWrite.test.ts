// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// Adding a template to a world's palette from the in-world menu: a model,
// a name, an optional picture and optional triggers, written to the store
// with the visitor's pass as three files (picture, model, then the sidecar
// that names both), and every refusal said in plain words.

import { describe, expect, it } from 'vitest';
import { glbAnimationNames, sidecarText, templateName, uploadTemplate } from '../../src/scene/placements/paletteWrite';

const BASE = 'https://wos.example/garden/palette';

/** A glb holding only its JSON chunk: enough to read the animation names from. */
function glb(json: unknown): ArrayBuffer {
  let text = JSON.stringify(json);
  while (text.length % 4 !== 0) text += ' ';
  const body = new TextEncoder().encode(text);
  const out = new ArrayBuffer(12 + 8 + body.length);
  const v = new DataView(out);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.byteLength, true);
  v.setUint32(12, body.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20).set(body);
  return out;
}

function store(answer: (url: string) => number = () => 200) {
  const sent: { method: string; url: string; auth: string | null; type: string | null; body: unknown }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const h = new Headers(init?.headers);
    sent.push({ method: init?.method ?? 'GET', url, auth: h.get('authorization'), type: h.get('content-type'), body: init?.body });
    const status = answer(url);
    return new Response(JSON.stringify(status === 200 ? { ref: url.slice(BASE.length - 'palette'.length) } : {}), { status });
  }) as typeof fetch;
  return { sent, fetchImpl };
}

const model = new Blob([glb({ asset: { version: '2.0' }, animations: [{ name: 'Open' }] })], { type: 'model/gltf-binary' });
const picture = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });

describe('adding a template', () => {
  it('reads the animation names from a glb, and nothing from bytes that are not one', () => {
    expect(glbAnimationNames(glb({ animations: [{ name: 'Open' }, { name: 'Close' }, {}] }))).toEqual(['Open', 'Close']);
    expect(glbAnimationNames(glb({ asset: {} }))).toEqual([]);
    expect(glbAnimationNames(new TextEncoder().encode('not a model at all').buffer)).toEqual([]);
  });

  it('takes a safe file name and nothing else', () => {
    expect(templateName('door')).toBe('door');
    expect(templateName('  Garden_Door-2 ')).toBe('Garden_Door-2');
    expect(templateName('../door')).toBeNull();
    expect(templateName('a/b')).toBeNull();
    expect(templateName('')).toBeNull();
    expect(templateName('-door')).toBeNull();
  });

  it('writes a sidecar naming the model, its picture and its triggers', () => {
    const text = sidecarText('door', { picture: 'door.png', bindings: [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }] });
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    expect(xml.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(xml.documentElement.localName).toBe('veml');
    expect(xml.documentElement.getAttribute('version')).toBe('4.0');
    expect(xml.querySelector('metadata > title')!.textContent).toBe('door');
    expect(xml.querySelector('metadata > preview')!.getAttribute('src')).toBe('door.png');
    expect([...xml.querySelectorAll('metadata > profile')].map((p) => p.textContent)).toEqual(['client-hints']);
    // Profile vocabulary sits directly among the environment's content, in the client-hints namespace; no entity.
    expect(xml.querySelectorAll('environment > entity')).toHaveLength(0);
    const bindings = xml.getElementsByTagNameNS('http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints', 'binding');
    expect(bindings).toHaveLength(1);
    expect(bindings[0]!.parentElement!.localName).toBe('environment');
    expect(['on', 'animate', 'clip', 'loop'].map((a) => bindings[0]!.getAttribute(a))).toEqual(['click', 'toggle', 'Open', 'false']);
  });

  it('writes one binding per trigger', () => {
    const text = sidecarText('door', { bindings: [{ on: 'click', animate: 'toggle', clip: 'Open' }, { on: 'place', action: 'door-placed' }] });
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    expect([...xml.getElementsByTagNameNS('*', 'binding')].map((b) => b.getAttribute('on'))).toEqual(['click', 'place']);
  });

  it('a sidecar without a picture names none, and a name or an action with markup in it is escaped', () => {
    const text = sidecarText('a&b', { bindings: [{ on: 'click', action: 'a<b"c' }] });
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    expect(xml.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(xml.querySelector('preview')).toBeNull();
    expect(xml.querySelector('title')!.textContent).toBe('a&b');
    expect(xml.getElementsByTagNameNS('*', 'binding')[0]!.getAttribute('action')).toBe('a<b"c');
  });

  it('writes the agreed text exactly', () => {
    expect(sidecarText('door', { picture: 'door.png', bindings: [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }] })).toBe(
      '<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0"><metadata><title>door</title><preview src="door.png"/><profile>client-hints</profile></metadata><environment><hints:binding on="click" animate="toggle" clip="Open" loop="false"/></environment></veml>',
    );
  });

  it('uploads the picture, then the model, then the sidecar, each with the pass', async () => {
    const s = store();
    const r = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'pass-1', name: 'door', model, picture, bindings: [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }] });
    expect(r).toEqual({ ok: true, ref: 'assets/door.glb' });
    expect(s.sent.map((x) => `${x.method} ${x.url}`)).toEqual([
      'PUT https://wos.example/garden/assets/door.png',
      'PUT https://wos.example/garden/assets/door.glb',
      'PUT https://wos.example/garden/assets/door.glb.veml',
    ]);
    expect(s.sent.every((x) => x.auth === 'Bearer pass-1')).toBe(true);
    expect(s.sent[1]!.type).toBe('model/gltf-binary');
    expect(String(s.sent[2]!.body)).toContain('<preview src="door.png"/>');
  });

  it('without a picture, writes two files', async () => {
    const s = store();
    await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'p', name: 'door', model, bindings: [] });
    expect(s.sent.map((x) => x.url)).toEqual(['https://wos.example/garden/assets/door.glb', 'https://wos.example/garden/assets/door.glb.veml']);
  });

  it('says what went wrong in plain words, and stops at the first refusal', async () => {
    const cases: [number, RegExp][] = [
      [403, /permission/i],
      [401, /sign in/i],
      [413, /too big/i],
      [415, /not a glb|kind of file/i],
    ];
    for (const [status, words] of cases) {
      const s = store((url) => (url.endsWith('.glb') ? status : 200));
      const r = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'p', name: 'door', model, picture, bindings: [] });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error).toMatch(words);
      expect(s.sent.map((x) => x.url.split('/').pop())).toEqual(['door.png', 'door.glb']);
    }
  });

  it('refuses before sending: no pass, a bad name, a picture of the wrong kind, a model too big', async () => {
    const s = store();
    const none = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: null, name: 'door', model, bindings: [] });
    expect(!none.ok && none.error).toMatch(/sign in/i);
    const bad = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'p', name: '../x', model, bindings: [] });
    expect(!bad.ok && bad.error).toMatch(/name/i);
    const gif = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'p', name: 'door', model, picture: new Blob(['x'], { type: 'image/gif' }), bindings: [] });
    expect(!gif.ok && gif.error).toMatch(/png|jpeg|webp/i);
    const big = { size: 26 * 1024 * 1024, type: 'model/gltf-binary' } as Blob;
    const huge = await uploadTemplate({ fetchImpl: s.fetchImpl, base: BASE, pass: 'p', name: 'door', model: big, bindings: [] });
    expect(!huge.ok && huge.error).toMatch(/too big|25/i);
    expect(s.sent).toEqual([]);
  });
});
