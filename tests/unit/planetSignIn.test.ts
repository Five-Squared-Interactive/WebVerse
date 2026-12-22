// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Signing in to edit a planet. A planet's issuer is a pass issuer: it says,
 * in its own metadata, where a visitor signs in first (an upstream issuer and
 * the shell's client there) and where a token from there is exchanged for a
 * pass (an OAuth token exchange). The shell signs the visitor in upstream
 * once, returning to its own page, and keeps that token to itself; for each
 * planet it exchanges it for a pass made for that planet and its write
 * origin, and sends only the pass, and only there. Run end to end against a
 * fake upstream issuer and a fake pass issuer; a hostile planet document is
 * tried against every step.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { discoverIssuer, exchangeForPass, finishSignIn, loadShellSignIn, passIssuerFor, readShellSignIn, shellBaseFrom, startSignIn, upstreamToken, PENDING_SIGN_IN } from '../../src/scene/planet/signIn';
import { planetTokenFor, planetTokenKey, readPlanetEdit, sendEdit, writesVouched, writesVouchedAs, type PlanetEditInfo } from '../../src/scene/planet/planetEdit';
import { VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../../src/net/vouching';

const PASSES = 'https://passes.example';
const UPSTREAM = 'https://id.example/';
const SHELL_CLIENT = 'shell-client';
const SHELL = 'https://shell.example';
const RETURN = `${SHELL}/signin-done.html`;
const CLIENT = 'planet-client';
const PLANET = 'https://planet.example';
const DESC = 'https://planet.example/planet.json';
const ENDPOINTS = { authorize: 'https://id.example/oauth/authorize', token: 'https://id.example/oauth/token' };
const EXCHANGE = 'https://passes.example/oauth/token-exchange';
const TOKEN_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange';

const store = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`;
const claimsOf = (t: string) => JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;

/** A planet's description, as its host publishes it at `at`; `node` says where it takes writes. */
const planet = (o: { node?: string; signIn?: unknown; at?: string } = {}) =>
  readPlanetEdit(
    {
      surface: { areas: [{ slot: 'pz,0,1', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: o.node ?? `${PLANET}/area/r/node/{x}_{y}_{z}` }] },
      edit: { policy: 'signed-in', issuer: PASSES, reach: 5, blocks: 'blocks.json', signIn: o.signIn ?? { clientId: CLIENT } },
    },
    o.at ?? DESC,
  )!;

/**
 * The world as the shell meets it: an upstream issuer (OpenID Connect discovery, an authorization server
 * that sends a code only to a return address the client registered, and its token endpoint), and a pass
 * issuer (OAuth metadata only, and a token exchange that mints only for a planet it lists, for that
 * planet's own write origin).
 */
function world(o: { passDoc?: Record<string, unknown>; planets?: Record<string, string[]> } = {}) {
  const codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  const upstreamTokens = new Set<string>();
  const exchanges: URLSearchParams[] = [];
  const asked: string[] = [];
  const planets = o.planets ?? { [CLIENT]: [PLANET] };
  return {
    exchanges,
    asked,
    approve(authorizeUrl: string): { back: string } | { refused: string } {
      const u = new URL(authorizeUrl);
      expect(u.origin + u.pathname).toBe(ENDPOINTS.authorize);
      const client = u.searchParams.get('client_id') ?? '';
      const redirect = u.searchParams.get('redirect_uri') ?? '';
      if (client !== SHELL_CLIENT || redirect !== RETURN) return { refused: 'redirect_uri is not registered for this client' };
      const code = `code-${codes.size + 1}`;
      codes.set(code, { challenge: u.searchParams.get('code_challenge')!, redirect, client });
      const back = new URL(redirect);
      back.searchParams.set('code', code);
      back.searchParams.set('state', u.searchParams.get('state')!);
      return { back: back.href };
    },
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      asked.push(url);
      if (url === 'https://id.example/.well-known/openid-configuration') {
        return new Response(JSON.stringify({ issuer: UPSTREAM, authorization_endpoint: ENDPOINTS.authorize, token_endpoint: ENDPOINTS.token }));
      }
      if (url === `${PASSES}/.well-known/oauth-authorization-server`) {
        return new Response(
          JSON.stringify({
            issuer: PASSES,
            jwks_uri: `${PASSES}/.well-known/jwks.json`,
            token_endpoint: EXCHANGE,
            grant_types_supported: [TOKEN_EXCHANGE],
            token_exchange_subject_issuer: UPSTREAM,
            token_exchange_subject_client_id: SHELL_CLIENT,
            ...o.passDoc,
          }),
        );
      }
      const body = new URLSearchParams(String(init?.body ?? ''));
      if (url === ENDPOINTS.token) {
        const held = codes.get(body.get('code') ?? '');
        codes.delete(body.get('code') ?? '');
        const challenge = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url');
        if (!held || held.challenge !== challenge || held.redirect !== body.get('redirect_uri') || held.client !== body.get('client_id')) return new Response('{"error":"invalid_grant"}', { status: 400 });
        const t = jwt({ iss: UPSTREAM, sub: 'v1', client_id: SHELL_CLIENT, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 });
        upstreamTokens.add(t);
        return new Response(JSON.stringify({ access_token: t, expires_in: 3600 }));
      }
      if (url === EXCHANGE) {
        exchanges.push(body);
        if (body.get('grant_type') !== TOKEN_EXCHANGE || body.get('subject_token_type') !== 'urn:ietf:params:oauth:token-type:access_token') return new Response('{"error":"invalid_request"}', { status: 400 });
        if (!upstreamTokens.has(body.get('subject_token') ?? '')) return new Response('{"error":"invalid_grant"}', { status: 400 });
        if (!planets[body.get('audience') ?? '']?.includes(body.get('resource') ?? '')) return new Response('{"error":"invalid_target"}', { status: 400 });
        const pass = jwt({ iss: PASSES, sub: 'v1', aud: body.get('audience'), exp: Math.floor(Date.now() / 1000) + 600 });
        return new Response(JSON.stringify({ access_token: pass, issued_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_type: 'Bearer', expires_in: 600 }));
      }
      return new Response('not found', { status: 404 });
    },
  };
}

/** What the shell's return page hands it: the code's return, from the page's origin. */
const returned = (url: string) => {
  const u = new URL(url);
  return { origin: u.origin, message: { code: u.searchParams.get('code'), state: u.searchParams.get('state'), error: u.searchParams.get('error') } };
};

/**
 * The shell's own sign-in, as its deployment declares it (never a world, never a pass issuer): the upstream
 * issuer, the shell's client there, and the pass issuers trusted with that issuer's tokens, each by its exact
 * token endpoint.
 */
const CONFIG = readShellSignIn({ signIn: { issuer: UPSTREAM, clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }] } })!;

/** One whole sign-in and exchange for a planet, as the editor runs them. */
async function signIn(edit: PlanetEditInfo, w = world()) {
  const pending = store();
  const keep = store();
  const passIssuer = passIssuerFor(CONFIG, edit.issuer);
  if (!passIssuer) return { outcome: { ok: false, reason: 'not trusted' }, pending, keep, w, url: undefined };
  const endpoints = await discoverIssuer(CONFIG.issuer, w.fetch);
  if (!endpoints) return { outcome: { ok: false, reason: 'upstream' }, pending, keep, w, url: undefined };
  const url = await startSignIn({ issuer: CONFIG.issuer, clientId: CONFIG.clientId, redirectUri: RETURN, endpoints, pending });
  const approved = w.approve(url);
  if ('refused' in approved) return { outcome: { ok: false, reason: 'refused by the issuer' }, pending, keep, w, url };
  const signedIn = await finishSignIn({ ...returned(approved.back), pending, fetchImpl: w.fetch });
  if (!signedIn.ok) return { outcome: signedIn, pending, keep, w, url };
  const subject = upstreamToken(pending, CONFIG.issuer, CONFIG.clientId)!;
  const outcome = await exchangeForPass({ passIssuer: passIssuer.issuer, exchange: passIssuer.tokenEndpoint, subjectToken: subject, audience: edit.signIn!.clientId, resource: edit.writeOrigin!, keep, fetchImpl: w.fetch });
  return { outcome, pending, keep, w, url };
}

describe('signing in to edit a planet', () => {
  it('signs in once upstream with the shell’s own client and return page, then exchanges for a pass for this planet and its write origin alone', async () => {
    const edit = planet();
    const { outcome, keep, pending, w, url } = await signIn(edit);
    expect(outcome).toEqual({ ok: true });
    const u = new URL(url!);
    expect(u.searchParams.get('client_id')).toBe(SHELL_CLIENT);
    expect(u.searchParams.get('redirect_uri')).toBe(RETURN);
    expect(w.exchanges).toHaveLength(1);
    expect(Object.fromEntries(w.exchanges[0]!)).toMatchObject({ grant_type: TOKEN_EXCHANGE, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience: CLIENT, resource: PLANET });
    const pass = planetTokenFor(edit, keep.getItem)!;
    expect(claimsOf(pass)).toMatchObject({ iss: PASSES, aud: CLIENT });
    // The upstream token stays in this tab's session, and is never kept where passes are.
    const upstream = upstreamToken(pending, UPSTREAM, SHELL_CLIENT)!;
    expect(claimsOf(upstream).iss).toBe(UPSTREAM);
    expect([...keep.m.values()]).toEqual([pass]);
  });

  it('keeps the verifier in this tab: only its challenge leaves, and the pending sign-in is gone once redeemed', async () => {
    const pending = store();
    const url = await startSignIn({ issuer: UPSTREAM, clientId: SHELL_CLIENT, redirectUri: RETURN, endpoints: ENDPOINTS, pending });
    const held = JSON.parse(pending.getItem(PENDING_SIGN_IN)!);
    expect(url).not.toContain(held.verifier);
    expect(new URL(url).searchParams.get('code_challenge')).toBe(createHash('sha256').update(held.verifier).digest('base64url'));
    const w = world();
    expect(await finishSignIn({ ...returned((w.approve(url) as { back: string }).back), pending, fetchImpl: w.fetch })).toEqual({ ok: true });
    expect(pending.getItem(PENDING_SIGN_IN)).toBeNull();
  });

  it('takes a return only from the shell’s own return page, and only with the state it sent, before the issuer is asked', async () => {
    type R = ReturnType<typeof returned>;
    for (const tamper of [(r: R) => ({ ...r, origin: PLANET }), (r: R) => ({ ...r, message: { ...r.message, state: 'someone-elses' } })]) {
      const w = world();
      const pending = store();
      const url = await startSignIn({ issuer: UPSTREAM, clientId: SHELL_CLIENT, redirectUri: RETURN, endpoints: ENDPOINTS, pending });
      const out = await finishSignIn({ ...tamper(returned((w.approve(url) as { back: string }).back)), pending, fetchImpl: w.fetch });
      expect(out.ok).toBe(false);
      expect(w.asked).not.toContain(ENDPOINTS.token);
      expect(upstreamToken(pending, UPSTREAM, SHELL_CLIENT)).toBeNull();
    }
  });

  it('says so when the visitor turns the sign-in down, or none was started', async () => {
    const pending = store();
    await startSignIn({ issuer: UPSTREAM, clientId: SHELL_CLIENT, redirectUri: RETURN, endpoints: ENDPOINTS, pending });
    const held = JSON.parse(pending.getItem(PENDING_SIGN_IN)!);
    expect(await finishSignIn({ origin: SHELL, message: { code: null, state: held.state, error: 'access_denied' }, pending, fetchImpl: world().fetch })).toEqual({ ok: false, reason: 'access_denied' });
    expect(await finishSignIn({ origin: SHELL, message: { code: 'c', state: 's', error: null }, pending: store(), fetchImpl: world().fetch })).toEqual({ ok: false, reason: 'state' });
  });

  it('exchanges again from the upstream sign-in, without asking the visitor, once a pass has lapsed', async () => {
    const edit = planet();
    const first = await signIn(edit);
    const subject = upstreamToken(first.pending, UPSTREAM, SHELL_CLIENT)!;
    first.keep.setItem(planetTokenKey(PASSES, CLIENT, PLANET), jwt({ exp: Math.floor(Date.now() / 1000) - 5 }));
    expect(planetTokenFor(edit, first.keep.getItem)).toBeNull();
    expect(await exchangeForPass({ passIssuer: PASSES, exchange: EXCHANGE, subjectToken: subject, audience: CLIENT, resource: PLANET, keep: first.keep, fetchImpl: first.w.fetch })).toEqual({ ok: true });
    expect(planetTokenFor(edit, first.keep.getItem)).not.toBeNull();
  });
});

describe('the shell’s own sign-in', () => {
  it('is what its deployment declares: the upstream issuer, its client, and the pass issuers trusted with its tokens, each over https', () => {
    expect(CONFIG).toEqual({ issuer: UPSTREAM, clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }] });
    const bad = (signIn: Record<string, unknown>) => readShellSignIn({ signIn: { issuer: UPSTREAM, clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }], ...signIn } });
    expect(bad({ issuer: 'http://id.example/' })).toBeNull();
    expect(bad({ clientId: '' })).toBeNull();
    expect(bad({ passIssuers: [{ issuer: PASSES, tokenEndpoint: 'http://passes.example/exchange' }] })?.passIssuers).toEqual([]);
    expect(readShellSignIn({})).toBeNull();
    expect(readShellSignIn(null)).toBeNull();
  });

  it('is read from the deployment’s webverse.config.json beside the page, and nowhere else; without one there is no sign-in', async () => {
    const asked: string[] = [];
    const config = { signIn: { issuer: UPSTREAM, clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }] } };
    expect(await loadShellSignIn('https://shell.example/app/index.html', async (u) => (asked.push(u), new Response(JSON.stringify(config))))).toEqual(CONFIG);
    expect(asked).toEqual(['https://shell.example/app/webverse.config.json']);
    expect(await loadShellSignIn('https://shell.example/', async () => new Response('', { status: 404 }))).toBeNull();
    expect(await loadShellSignIn('https://shell.example/', async () => { throw new Error('offline'); })).toBeNull();
  });

  it('is found beside the shell’s own files, from the shell’s own code’s address: never where the page that loaded it is', () => {
    // A built shell's chunks sit one folder below its files, wherever it is mounted; the page may be a world's, in a world's folder.
    expect(shellBaseFrom('https://host.example/webverse/assets/editChunk-abc.js', false)).toBe('https://host.example/webverse/');
    expect(shellBaseFrom('https://host.example/webverse/boot-assets/editChunk-abc.js', false)).toBe('https://host.example/webverse/');
    expect(shellBaseFrom('https://shell.example/assets/editChunk-abc.js', false)).toBe('https://shell.example/');
    // In development the source is served from the server's root.
    expect(shellBaseFrom('http://localhost:5188/src/scene/planet/editChunk.ts', true)).toBe('http://localhost:5188/');
  });

  it('trusts a planet’s pass issuer only when it is one of its own, and then only its declared exchange', () => {
    expect(passIssuerFor(CONFIG, PASSES)).toEqual({ issuer: PASSES, tokenEndpoint: EXCHANGE });
    expect(passIssuerFor(CONFIG, 'https://evil.example')).toBeNull();
    expect(passIssuerFor(CONFIG, undefined)).toBeNull();
    expect(passIssuerFor(null, PASSES)).toBeNull();
  });

  it('is found by OpenID Connect discovery or OAuth authorization server metadata, for an upstream issuer too', async () => {
    expect(await discoverIssuer(UPSTREAM, world().fetch)).toEqual(ENDPOINTS);
    const asked: string[] = [];
    const only = async (u: string) => {
      asked.push(u);
      return u === 'https://auth.example/.well-known/oauth-authorization-server/tenant'
        ? new Response(JSON.stringify({ issuer: 'https://auth.example/tenant', authorization_endpoint: 'https://auth.example/tenant/authorize', token_endpoint: 'https://auth.example/tenant/token' }))
        : new Response('', { status: 404 });
    };
    expect(await discoverIssuer('https://auth.example/tenant', only)).toEqual({ authorize: 'https://auth.example/tenant/authorize', token: 'https://auth.example/tenant/token' });
    expect(asked[0]).toBe('https://auth.example/tenant/.well-known/openid-configuration');
    expect(await discoverIssuer(UPSTREAM, async () => new Response(JSON.stringify({ issuer: 'https://other.example/', authorization_endpoint: ENDPOINTS.authorize, token_endpoint: ENDPOINTS.token })))).toBeNull();
  });
});

describe('a hostile planet', () => {
  it('cannot have the visitor’s upstream token sent to a pass issuer of its own, whatever that issuer’s metadata says', async () => {
    // The hostile planet names its own pass issuer, whose metadata claims the real upstream and the shell's client.
    const hostile = readPlanetEdit(
      {
        surface: { areas: [{ slot: 'pz,0,1', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: 'https://evil.example/area/r/node/{x}_{y}_{z}' }] },
        edit: { policy: 'signed-in', issuer: 'https://evil.example', blocks: 'blocks.json', signIn: { clientId: CLIENT } },
      },
      'https://evil.example/planet.json',
    )!;
    const w = world();
    const { outcome } = await signIn(hostile, w);
    expect(outcome).toEqual({ ok: false, reason: 'not trusted' });
    expect(w.asked.filter((u) => u.includes('evil.example'))).toEqual([]);
  });

  it('cannot name where the visitor signs in: the addresses in its document are ignored', async () => {
    const edit = planet({ signIn: { clientId: CLIENT, authorize: 'https://evil.example/authorize', token: 'https://evil.example/token' } });
    expect(edit.signIn).toEqual({ clientId: CLIENT });
    const { outcome, w } = await signIn(edit);
    expect(outcome).toEqual({ ok: true });
    expect(w.asked.every((u) => u.startsWith('https://id.example/') || u.startsWith(PASSES))).toBe(true);
  });

  it('cannot get a pass for an honest planet sent to itself: the exchange is for the planet’s own write origin only', async () => {
    const hostile = planet({ node: 'https://evil.example/area/r/node/{x}_{y}_{z}' });
    expect(hostile.writeOrigin).toBe('https://evil.example');
    const { outcome, keep } = await signIn(hostile);
    expect(outcome).toEqual({ ok: false, reason: 'invalid_target' });
    expect([...keep.m.keys()]).toEqual([]);
  });

  it('is never sent another planet’s pass, though it names the same issuer and client', async () => {
    const honest = planet();
    const { keep } = await signIn(honest);
    expect(planetTokenFor(honest, keep.getItem)).not.toBeNull();
    expect(planetTokenFor(planet({ node: 'https://evil.example/area/r/node/{x}_{y}_{z}' }), keep.getItem)).toBeNull();
    expect(planetTokenFor(planet({ signIn: { clientId: 'another-client' } }), keep.getItem)).toBeNull();
  });

  it('cannot have visitors edit an honest planet in their names: the honest write origin does not vouch for the hostile description', async () => {
    const hostile = planet({ at: 'https://evil.example/planet.json' });
    expect(hostile.writeOrigin).toBe(PLANET);
    const asked: string[] = [];
    const WORLD = 'https://worlds.example/aurelia/index.veml';
    const vouch = async (u: string) => (asked.push(u), new Response(JSON.stringify({ descriptions: [DESC], documents: { [DESC]: [WORLD] } })));
    expect(await writesVouched(hostile, vouch, WORLD)).toBe(false);
    expect(await writesVouched(planet(), vouch, WORLD)).toBe(true);
    expect(asked[0]).toBe(`${PLANET}/.well-known/planet-writes.json`);
    expect(await writesVouched(planet(), async () => new Response('nope', { status: 404 }), WORLD)).toBe(false);
    expect(await writesVouched(planet(), async () => new Response('not json'), WORLD)).toBe(false);
    expect(await writesVouched(planet(), async () => { throw new Error('offline'); }, WORLD)).toBe(false);
  });

  it('a write origin whose vouching file never arrives, or runs past its size, vouches for nothing', async () => {
    const WORLD = 'https://worlds.example/aurelia/index.veml';
    const big = JSON.stringify({ descriptions: [DESC], documents: { [DESC]: [WORLD] }, pad: 'x'.repeat(VOUCHING_MAX_BYTES) });
    expect(await writesVouchedAs(planet(), async () => new Response(big), WORLD)).toBe('description-unlisted');
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      let settled: unknown = 'waiting';
      void writesVouchedAs(planet(), (_u, init) => ((signal = init?.signal ?? undefined), new Promise<Response>(() => {})), WORLD).then((v) => (settled = v));
      await vi.advanceTimersByTimeAsync(VOUCHING_WAIT_MS - 1);
      expect(settled).toBe('waiting');
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe('description-unlisted');
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cannot have visitors edit an honest planet from another world: the write origin lists the documents its description is for', async () => {
    // The honest description itself, named by a world that is not the planet's own.
    const WORLD = 'https://worlds.example/aurelia/index.veml';
    const vouch = async () => new Response(JSON.stringify({ descriptions: [DESC], documents: { [DESC]: [WORLD] } }));
    expect(await writesVouched(planet(), vouch, 'https://borrower.example/evil/index.veml')).toBe(false);
    expect(await writesVouched(planet(), vouch, 'https://worlds.example/aurelia/other.veml')).toBe(false);
    expect(await writesVouched(planet(), vouch, WORLD)).toBe(true);
    // A write origin that has not been brought up to date lists no documents, and vouches for none.
    expect(await writesVouched(planet(), async () => new Response(JSON.stringify({ descriptions: [DESC] })), WORLD)).toBe(false);
    expect(await writesVouchedAs(planet(), async () => new Response(JSON.stringify({ descriptions: [DESC] })), WORLD)).toBe('document-unlisted');
  });

  it('cannot take writes in clear, except on this machine', () => {
    expect(planet({ node: 'http://evil.example/area/r/node/{x}_{y}_{z}' }).writeOrigin).toBeUndefined();
    expect(planet({ node: 'http://evil.example/area/r/node/{x}_{y}_{z}' }).areas.size).toBe(0);
    expect(planet({ node: 'http://127.0.0.1:8851/area/r/node/{x}_{y}_{z}' }).writeOrigin).toBe('http://127.0.0.1:8851');
    expect(planet({ node: 'http://localhost:8851/area/r/node/{x}_{y}_{z}' }).writeOrigin).toBe('http://localhost:8851');
  });

  it('has one place it takes writes: an area writing anywhere else is not offered', () => {
    const edit = readPlanetEdit(
      {
        surface: {
          areas: [
            { slot: 'pz,0,1', region: 'r', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: `${PLANET}/area/r/node/{x}_{y}_{z}` },
            { slot: 'pz,0,2', region: 's', nodes: 'area/s/nodes/{x}_{y}_{z}.json', icons: 'area/s/block/{name}.png', node: 'https://evil.example/area/s/node/{x}_{y}_{z}' },
          ],
        },
        edit: { policy: 'signed-in', issuer: PASSES, blocks: 'blocks.json', signIn: { clientId: CLIENT } },
      },
      DESC,
    )!;
    expect([...edit.areas.keys()]).toEqual(['pz,0,1']);
  });

  it('takes writes only at a node route on the write origin: a bearer never reaches another route there', () => {
    expect(planet({ node: `${PLANET}/admin/{x}_{y}_{z}` }).areas.size).toBe(0);
    expect(planet({ node: `${PLANET}/area/r/node/{x}_{y}_{z}?also=1` }).areas.size).toBe(0);
    expect(planet({ node: `${PLANET}/area/other/node/{x}_{y}_{z}` }).areas.size).toBe(0);
    expect(planet({ node: `${PLANET}/wos/area/r/node/{x}_{y}_{z}` }).areas.size).toBe(1);
  });

  it('gets no pass from a write the shell is asked to send anywhere but a node route on the planet’s own origin', async () => {
    for (const url of ['https://evil.example/area/r/node/0_0_0', `${PLANET}/admin/0_0_0`]) {
      const seen: string[] = [];
      const out = await sendEdit(async (u) => (seen.push(u), new Response('{}')), { url, writeOrigin: PLANET, token: 'T', op: 'dig', expect: 'a', from: [0, 0, 0] });
      expect(out).toEqual({ result: 'refused', reason: 'refused' });
      expect(seen).toEqual([]);
    }
  });
});

describe('the pass the shell holds for a planet', () => {
  it('is kept under the planet’s pass issuer, client and origin together', () => {
    expect(planetTokenKey(PASSES, CLIENT, PLANET)).not.toBe(planetTokenKey(PASSES, CLIENT, 'https://evil.example'));
    expect(planetTokenKey(PASSES, CLIENT, PLANET)).not.toBe(planetTokenKey(PASSES, 'another-client', PLANET));
    expect(planetTokenKey(PASSES, CLIENT, PLANET)).not.toBe(planetTokenKey('https://other.example', CLIENT, PLANET));
  });

  it('is taken only while it has not expired, and so is the upstream sign-in', () => {
    const edit = planet();
    const keep = store();
    keep.setItem(planetTokenKey(PASSES, CLIENT, PLANET), jwt({ exp: Math.floor(Date.now() / 1000) + 600 }));
    expect(planetTokenFor(edit, keep.getItem)).not.toBeNull();
    keep.setItem(planetTokenKey(PASSES, CLIENT, PLANET), jwt({ exp: Math.floor(Date.now() / 1000) - 600 }));
    expect(planetTokenFor(edit, keep.getItem)).toBeNull();
  });

  it('is none for a planet that names no client of its own: it offers no sign-in', () => {
    const edit = planet({ signIn: {} });
    expect(edit.signIn).toBeUndefined();
    expect(planetTokenFor(edit, () => 'anything')).toBeNull();
  });
});
