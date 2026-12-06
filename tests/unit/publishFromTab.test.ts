// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Publishing the world in the tab: the import card's other way out. The
 * host is the shell's deployment's, beside its sign-in; the visitor's
 * sign-in with the shell's own issuer is the credential; the world's files
 * go up the publish protocol the command line speaks, and the address comes
 * back. Nothing here touches a window: the popup, the return message and
 * the session are handed in.
 */
import { describe, expect, it } from 'vitest';
import { createTabPublisher, readShellPublish, type TabPublisher } from '../../src/import/publishFromTab';
import { PENDING_SIGN_IN, upstreamTokenKey, type KeyStore } from '../../src/scene/planet/signIn';

const ISSUER = 'https://identity.example/auth/v1';
const CLIENT = 'shell-client';
const ENDPOINT = 'https://worlds.example';
const SHELL_BASE = 'https://shell.example/app/';
const CONFIG = { signIn: { issuer: ISSUER, clientId: CLIENT, passIssuers: [] }, publish: { endpoint: `${ENDPOINT}/` } };

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const WORLD = [
  { path: 'index.veml', bytes: bytes('<veml/>') },
  { path: 'assets/model.ab12.glb', bytes: bytes('glTF') },
];

/** A token whose expiry is far off, shaped like one the issuer signs: a fixed expiry, so two calls agree whatever the clock does between them. */
const FAR_OFF = 4102444800; // 2100-01-01T00:00:00Z
const jwt = (sub: string): string => `h.${btoa(JSON.stringify({ sub, exp: FAR_OFF })).replace(/=+$/, '')}.s`;

/** Real time, briefly: the sign-in reaches the issuer's metadata before the popup opens. */
async function until(ok: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`condition never held within ${ms}ms`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

function memoryStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** The world the fake service has made, and what it saw. */
function fakeService(o: { token: string; refuse?: number } = { token: jwt('u1') }) {
  const seen: Seen[] = [];
  let made = 0;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    seen.push({ url, method: init?.method ?? 'GET', headers, body: init?.body });
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token` });
    }
    if (url === `${ISSUER}/token`) return Response.json({ access_token: o.token, expires_in: 3600 });
    if (url.startsWith(ENDPOINT)) {
      if (o.refuse) return new Response('refused', { status: o.refuse });
      if (headers.authorization !== `Bearer ${o.token}`) return new Response('a publish token is required', { status: 401 });
      if (url.endsWith('/v1/publish/begin')) {
        const body = JSON.parse(String(init?.body)) as { worldId?: string; files: Array<{ path: string }> };
        const worldId = body.worldId ?? `w_${++made}`;
        return Response.json({ publishId: `p_${worldId}`, worldId, need: body.files.map((f) => f.path) });
      }
      if (url.includes('/file?path=')) return new Response(null, { status: 204 });
      if (url.endsWith('/commit')) {
        const worldId = /\/v1\/publish\/p_([^/]+)\/commit/.exec(url)![1]!;
        return Response.json({ worldId, url: `${ENDPOINT}/w/${worldId}/index.veml` });
      }
    }
    return new Response('not found', { status: 404 });
  };
  return { fetchImpl, seen };
}

function publisher(o: { service: ReturnType<typeof fakeService>; pending: KeyStore; config?: unknown; popup?: string[] }): TabPublisher {
  return createTabPublisher({
    shellBase: SHELL_BASE,
    fetchImpl: o.service.fetchImpl,
    pending: o.pending,
    config: async () => o.config ?? CONFIG,
    openWindow: (url) => {
      o.popup?.push(url);
      return o.popup ? ({} as Window) : null;
    },
  });
}

describe('readShellPublish: where this shell publishes, from its deployment', () => {
  it('takes an https endpoint and names its host', () => {
    expect(readShellPublish(CONFIG)).toEqual({ endpoint: ENDPOINT, host: 'worlds.example' });
    expect(readShellPublish({ publish: { endpoint: 'http://127.0.0.1:8787' } })).toEqual({ endpoint: 'http://127.0.0.1:8787', host: '127.0.0.1:8787' });
  });

  it('is null without one, or with one it would not trust', () => {
    expect(readShellPublish({})).toBeNull();
    expect(readShellPublish({ publish: {} })).toBeNull();
    expect(readShellPublish({ publish: { endpoint: 'http://worlds.example' } })).toBeNull();
    expect(readShellPublish(null)).toBeNull();
  });
});

describe('a signed-in tab publishes with its sign-in', () => {
  it('sends the world up the protocol with the bearer and gives back the address', async () => {
    const service = fakeService();
    const pending = memoryStore();
    pending.setItem(upstreamTokenKey(ISSUER, CLIENT), jwt('u1'));
    const p = publisher({ service, pending, popup: [] });
    expect(await p.target()).toEqual({ endpoint: ENDPOINT, host: 'worlds.example' });
    expect(await p.signedIn()).toBe(true);
    const out = await p.publish(WORLD);
    expect(out.url).toBe(`${ENDPOINT}/w/w_1/index.veml`);
    expect(out.worldId).toBe('w_1');
    const calls = service.seen.filter((s) => s.url.startsWith(ENDPOINT));
    expect(calls.map((s) => s.method)).toEqual(['POST', 'PUT', 'PUT', 'POST']);
    for (const c of calls) expect(c.headers.authorization).toBe(`Bearer ${jwt('u1')}`);
    expect(service.seen.some((s) => s.url.includes('authorize'))).toBe(false);
  });

  it('publishes again to the same world when told which', async () => {
    const service = fakeService();
    const pending = memoryStore();
    pending.setItem(upstreamTokenKey(ISSUER, CLIENT), jwt('u1'));
    const p = publisher({ service, pending, popup: [] });
    const first = await p.publish(WORLD);
    const second = await p.publish(WORLD, first.worldId);
    expect(second.worldId).toBe(first.worldId);
    const begins = service.seen.filter((s) => s.url.endsWith('/v1/publish/begin'));
    expect(JSON.parse(String(begins[1]!.body)).worldId).toBe(first.worldId);
  });

  it('says so when the host does not take this sign-in', async () => {
    const service = fakeService({ token: jwt('u1'), refuse: 401 });
    const pending = memoryStore();
    pending.setItem(upstreamTokenKey(ISSUER, CLIENT), jwt('u1'));
    const p = publisher({ service, pending, popup: [] });
    await expect(p.publish(WORLD)).rejects.toThrow(/worlds\.example does not take your sign-in/);
  });
});

describe('a tab not signed in signs in first, in a popup, then publishes', () => {
  it('opens the issuer’s sign-in as the shell’s client, takes the return, and publishes with what came back', async () => {
    const service = fakeService({ token: jwt('u2') });
    const pending = memoryStore();
    const popup: string[] = [];
    const p = publisher({ service, pending, popup });
    expect(await p.signedIn()).toBe(false);
    const publishing = p.publish(WORLD);
    // The popup is open at the issuer, for this shell's client, coming back to the shell's own return page.
    await until(() => popup.length === 1);
    const authorize = new URL(popup[0]!);
    expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT);
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${SHELL_BASE}signin-done.html`);
    const held = JSON.parse(pending.getItem(PENDING_SIGN_IN)!) as { state: string };
    // The return page hands back the code and the state, on the shell's origin.
    p.returned('https://shell.example', { type: 'sign-in:return', code: 'the-code', state: held.state, error: null });
    const out = await publishing;
    expect(out.url).toBe(`${ENDPOINT}/w/w_1/index.veml`);
    expect(pending.getItem(upstreamTokenKey(ISSUER, CLIENT))).toBe(jwt('u2'));
    const begin = service.seen.find((s) => s.url.endsWith('/v1/publish/begin'))!;
    expect(begin.headers.authorization).toBe(`Bearer ${jwt('u2')}`);
  });

  it('ignores a return from another origin or with another state, and keeps waiting', async () => {
    const service = fakeService({ token: jwt('u2') });
    const pending = memoryStore();
    const popup: string[] = [];
    const p = publisher({ service, pending, popup });
    const publishing = p.publish(WORLD);
    await until(() => popup.length === 1);
    const held = JSON.parse(pending.getItem(PENDING_SIGN_IN)!) as { state: string };
    p.returned('https://evil.example', { type: 'sign-in:return', code: 'x', state: held.state, error: null });
    p.returned('https://shell.example', { type: 'sign-in:return', code: 'x', state: 'another', error: null });
    let settled = false;
    void publishing.then(() => (settled = true), () => (settled = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    p.returned('https://shell.example', { type: 'sign-in:return', code: 'the-code', state: held.state, error: null });
    expect((await publishing).worldId).toBe('w_1');
  });

  it('a cancelled sign-in is said plainly, and nothing is sent', async () => {
    const service = fakeService({ token: jwt('u2') });
    const pending = memoryStore();
    const popup: string[] = [];
    const p = publisher({ service, pending, popup });
    const publishing = p.publish(WORLD);
    await until(() => popup.length === 1);
    const held = JSON.parse(pending.getItem(PENDING_SIGN_IN)!) as { state: string };
    p.returned('https://shell.example', { type: 'sign-in:return', code: null, state: held.state, error: 'access_denied' });
    await expect(publishing).rejects.toThrow(/cancelled/);
    expect(service.seen.some((s) => s.url.startsWith(ENDPOINT))).toBe(false);
  });

  it('says when the browser blocked the window', async () => {
    const service = fakeService({ token: jwt('u2') });
    const p = publisher({ service, pending: memoryStore() });
    await expect(p.publish(WORLD)).rejects.toThrow(/blocked the sign-in window/);
  });
});

describe('a sign-in window closed before it handed anything back', () => {
  /** A publisher whose popups can be closed, and whose clock the test turns by hand. */
  function closable(service: ReturnType<typeof fakeService>, pending: KeyStore) {
    const popups: Array<{ closed: boolean }> = [];
    const ticks: Array<() => void> = [];
    let stopped = 0;
    const p = createTabPublisher({
      shellBase: SHELL_BASE,
      fetchImpl: service.fetchImpl,
      pending,
      config: async () => CONFIG,
      openWindow: () => {
        const w = { closed: false };
        popups.push(w);
        return w as Window;
      },
      every: (fn) => {
        ticks.push(fn);
        return () => {
          stopped += 1;
          ticks.splice(ticks.indexOf(fn), 1);
        };
      },
    });
    return { p, popups, tick: () => [...ticks].forEach((fn) => fn()), stopped: () => stopped };
  }
  const stateOf = (pending: KeyStore): string => (JSON.parse(pending.getItem(PENDING_SIGN_IN)!) as { state: string }).state;

  it('stops waiting and says so, with nothing sent', async () => {
    const service = fakeService({ token: jwt('u3') });
    const pending = memoryStore();
    const { p, popups, tick, stopped } = closable(service, pending);
    const publishing = p.publish(WORLD);
    let failure: unknown;
    publishing.catch((e: unknown) => (failure = e));
    await until(() => popups.length === 1);
    tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(failure).toBeUndefined();
    popups[0]!.closed = true;
    tick();
    tick();
    await expect(publishing).rejects.toThrow(/sign-in window was closed/);
    expect(service.seen.some((s) => s.url.startsWith(ENDPOINT))).toBe(false);
    expect(stopped()).toBe(1);
  }, 5000);

  it('a window that closes as it hands the code back still publishes', async () => {
    const service = fakeService({ token: jwt('u3') });
    const pending = memoryStore();
    const { p, popups, tick, stopped } = closable(service, pending);
    const publishing = p.publish(WORLD);
    await until(() => popups.length === 1);
    // The return page posts its message and closes at once: the clock may see the window gone before the message is read.
    popups[0]!.closed = true;
    tick();
    p.returned('https://shell.example', { type: 'sign-in:return', code: 'the-code', state: stateOf(pending), error: null });
    tick();
    expect((await publishing).worldId).toBe('w_1');
    expect(stopped()).toBe(1);
  });

  it('pressing publish again after that opens a new window and finishes', async () => {
    const service = fakeService({ token: jwt('u3') });
    const pending = memoryStore();
    const { p, popups, tick } = closable(service, pending);
    const first = p.publish(WORLD);
    first.catch(() => undefined);
    await until(() => popups.length === 1);
    popups[0]!.closed = true;
    tick();
    tick();
    await expect(first).rejects.toThrow(/sign-in window was closed/);
    const second = p.publish(WORLD);
    await until(() => popups.length === 2);
    p.returned('https://shell.example', { type: 'sign-in:return', code: 'the-code', state: stateOf(pending), error: null });
    expect((await second).url).toBe(`${ENDPOINT}/w/w_1/index.veml`);
  }, 5000);
});

describe('a shell deployed without a publish host offers none', () => {
  it('has no target, and says so if asked to publish', async () => {
    const service = fakeService();
    const p = publisher({ service, pending: memoryStore(), config: { signIn: CONFIG.signIn }, popup: [] });
    expect(await p.target()).toBeNull();
    await expect(p.publish(WORLD)).rejects.toThrow(/publishes nowhere/);
  });

  it('has no target either when it cannot sign anyone in', async () => {
    const service = fakeService();
    const p = publisher({ service, pending: memoryStore(), config: { publish: CONFIG.publish }, popup: [] });
    expect(await p.target()).toBeNull();
  });
});
