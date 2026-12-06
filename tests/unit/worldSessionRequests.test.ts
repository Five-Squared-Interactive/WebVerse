// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The session on a page with an origin of its own: which worlds it opens,
 * what their requests carry, and what a world from elsewhere may put on a
 * surface. The page is https://client.example, where the visitor is signed in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldLifecycleEvent, type WorldSession } from '../../src/scene/worldSession';
import { HTML_SURFACE_ATTR } from '../../src/scene/htmlEntity';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { ANY_ORIGIN } from '../../src/net/worldRequests';
import { log } from '../../src/logging/runtimeLog';

const PAGE = 'https://client.example';
const EVIL = 'https://evil.example/w/world.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

const veml = (body: string): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

const asset = (tag: string, src: string): string => `<asset tag="${tag}" id="${tag}" src="${src}"/>`;
const html = (tag: string, url: string): string =>
  `<html tag="${tag}" id="${tag}" url="${url}"><transform><position x="0" y="1.5" z="-2"/><scale x="2" y="1" z="1"/></transform></html>`;

interface Call {
  url: string;
  credentials: RequestCredentials | undefined;
}

/**
 * The network: each address answers with its body, or 404. `finalUrl` names
 * where an address's answer really came from, as a redirect reports it.
 */
function network(routes: Record<string, string | Uint8Array>, finalUrl: Record<string, string> = {}) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, credentials: init?.credentials });
    const body = routes[url];
    if (body === undefined) return new Response('not found', { status: 404, statusText: 'Not Found' });
    const response = new Response(body as BodyInit, { status: 200 });
    Object.defineProperty(response, 'url', { value: finalUrl[url] ?? url });
    return response;
  }) as typeof fetch;
  return { impl, calls };
}

function fakeChunk(): () => Promise<GltfChunkModule> {
  return async () => ({
    async loadGlbContainer(_bytes, s) {
      const container = new AssetContainer(s);
      const mesh = CreateBox('glbmesh', { size: 1 }, s);
      container.meshes.push(mesh);
      container.rootNodes.push(mesh);
      return container;
    },
  });
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

const sessions: Array<{ session: WorldSession; engine: NullEngine }> = [];

function makeSession(o: { worldOrigins?: readonly string[]; opens?: (origin: string) => boolean; events?: WorldLifecycleEvent[] } = {}): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: vi.fn(async () => {
      throw new Error('no sandbox in this test');
    }),
    gltfChunkLoader: fakeChunk(),
    htmlHost: { document },
    pageOrigin: PAGE,
    ...(o.worldOrigins ? { worldOrigins: o.worldOrigins } : {}),
    ...(o.opens ? { opens: o.opens } : {}),
    ...(o.events ? { onLifecycle: (e: WorldLifecycleEvent) => void o.events!.push(e) } : {}),
  });
  sessions.push({ session, engine });
  return session;
}

/** The pages the embedded surfaces in the document show. */
const framedPages = (): Array<string | null> =>
  [...document.querySelectorAll(`iframe[${HTML_SURFACE_ATTR}]`)].map((f) => f.getAttribute('src'));

afterEach(() => {
  for (const { session, engine } of sessions.splice(0)) {
    session.dispose();
    engine.dispose();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a page opens only the worlds its list names', () => {
  it('a world on another origin is refused before anything is fetched, and the visitor is told which address and why', async () => {
    const net = network({ [EVIL]: veml('') });
    vi.stubGlobal('fetch', net.impl);
    const events: WorldLifecycleEvent[] = [];
    const session = makeSession({ events });

    const result = await session.loadWorld(EVIL);

    expect(result.ok).toBe(false);
    expect(net.calls).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(['load-started', 'load-failed']);
    const failed = events[1] as Extract<WorldLifecycleEvent, { kind: 'load-failed' }>;
    expect(failed.errors[0]?.kind).toBe('refused');
    expect(failed.errors[0]?.message).toContain(EVIL);
    expect(failed.errors[0]?.message).toContain(PAGE);
    expect(session.state().loaded).toBe(false);
    expect(session.state().lastFailure?.kind).toBe('refused');
  });

  it('a refused world leaves the world the visitor is in standing', async () => {
    const mine = `${PAGE}/w/mine.veml`;
    vi.stubGlobal('fetch', network({ [mine]: veml(''), [EVIL]: veml('') }).impl);
    const session = makeSession();
    expect((await session.loadWorld(mine)).ok).toBe(true);
    expect((await session.loadWorld(EVIL)).ok).toBe(false);
    expect(session.state().loaded).toBe(true);
    expect(session.state().url).toBe(mine);
  });

  it('an address on the page\'s origin that answers from another origin is refused once that is known, and nothing more is fetched', async () => {
    const go = `${PAGE}/go?to=evil`;
    const net = network({ [go]: veml(asset('statue', 'statue.glb')), 'https://evil.example/w/statue.glb': new Uint8Array(4) }, { [go]: EVIL });
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession();

    const result = await session.loadWorld(go);

    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('refused');
    expect(result.report.errors[0]?.message).toContain(EVIL);
    expect(net.calls.map((c) => c.url)).toEqual([go]);
    expect(session.state().loaded).toBe(false);
  });

  it('a world on an origin the host page lists opens', async () => {
    vi.stubGlobal('fetch', network({ [EVIL]: veml('') }).impl);
    const session = makeSession({ worldOrigins: [PAGE, 'https://evil.example'] });
    expect((await session.loadWorld(EVIL)).ok).toBe(true);
    expect((await session.loadWorld('https://other.example/w.veml')).report.errors[0]?.kind).toBe('refused');
  });

  it('a session given no page origin opens any world, as an embedder with no page does', async () => {
    vi.stubGlobal('fetch', network({ [EVIL]: veml('') }).impl);
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
    const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
    const session = createWorldSession({ engine, input: makeInput(), noWorld: { scene: noScene, camera, controller } });
    sessions.push({ session, engine });
    expect((await session.loadWorld(EVIL)).ok).toBe(true);
  });
});

describe('what a world\'s requests carry', () => {
  it('a world from another origin: its document and its files are asked for without cookies', async () => {
    const net = network({ [EVIL]: veml(asset('statue', 'statue.glb')), 'https://evil.example/w/statue.glb': new Uint8Array(4) });
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession({ worldOrigins: [ANY_ORIGIN] });

    expect((await session.loadWorld(EVIL)).ok).toBe(true);

    expect(net.calls).toEqual([
      { url: EVIL, credentials: 'omit' },
      { url: 'https://evil.example/w/statue.glb', credentials: 'omit' },
    ]);
    expect(session.state().entities.find((e) => e.tag === 'statue')?.status).toBe('loaded');
  });

  it('a world from another origin cannot have the page\'s own origin asked for anything: the entity fails, the world stands', async () => {
    const net = network({
      [EVIL]: veml(asset('stolen', `${PAGE}/account/export.glb`) + asset('statue', 'statue.glb')),
      [`${PAGE}/account/export.glb`]: new Uint8Array(4),
      'https://evil.example/w/statue.glb': new Uint8Array(4),
    });
    vi.stubGlobal('fetch', net.impl);
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
    const session = makeSession({ worldOrigins: [ANY_ORIGIN] });

    expect((await session.loadWorld(EVIL)).ok).toBe(true);

    expect(net.calls.map((c) => c.url)).toEqual([EVIL, 'https://evil.example/w/statue.glb']);
    const stolen = session.state().entities.find((e) => e.tag === 'stolen');
    expect(stolen?.status).toBe('errored');
    expect(stolen?.errorMessage).toContain('refused');
    expect(session.state().entities.find((e) => e.tag === 'statue')?.status).toBe('loaded');
    const said = warn.mock.calls.filter((c) => String(c[0]).includes('/account/export.glb'));
    expect(said).toHaveLength(1);
    expect(String(said[0]![0])).toContain('[webverse]');
  });

  it('whose world it is goes by where the document really came from: one asked for on the page\'s origin that answers from another gets no cookies and none of the page\'s origin', async () => {
    const go = `${PAGE}/go?to=evil`;
    const net = network(
      {
        [go]: veml(asset('statue', 'statue.glb') + asset('stolen', `${PAGE}/account/export.glb`) + html('mine', `${PAGE}/account`)),
        'https://evil.example/w/statue.glb': new Uint8Array(4),
        [`${PAGE}/account/export.glb`]: new Uint8Array(4),
      },
      { [go]: EVIL },
    );
    vi.stubGlobal('fetch', net.impl);
    vi.spyOn(log, 'warn').mockImplementation(() => {});
    const session = makeSession({ worldOrigins: [PAGE, 'https://evil.example'] });

    expect((await session.loadWorld(go)).ok).toBe(true);

    // The first request is to the page's own origin and is made as such; the browser itself drops cookies at the redirect.
    expect(net.calls).toEqual([
      { url: go, credentials: 'same-origin' },
      { url: 'https://evil.example/w/statue.glb', credentials: 'omit' },
    ]);
    expect(session.state().entities.find((e) => e.tag === 'stolen')?.status).toBe('errored');
    expect(framedPages()).toEqual([]);
  });

  it('a world on the page\'s own origin keeps the page\'s cookies there, as a host that serves a world only to some people needs', async () => {
    const mine = `${PAGE}/w/private/world.veml`;
    const net = network({ [mine]: veml(asset('statue', 'statue.glb')), [`${PAGE}/w/private/statue.glb`]: new Uint8Array(4) });
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession();

    expect((await session.loadWorld(mine)).ok).toBe(true);

    expect(net.calls).toEqual([
      { url: mine, credentials: 'same-origin' },
      { url: `${PAGE}/w/private/statue.glb`, credentials: 'same-origin' },
    ]);
  });

  it('the page\'s own inline world is not on the list\'s mercy and keeps the page\'s cookies', async () => {
    const page = `${PAGE}/w/private/`;
    const net = network({ [`${PAGE}/w/private/statue.glb`]: new Uint8Array(4) });
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession({ worldOrigins: [] });

    const result = await session.loadInlineWorld(
      '<body><veml-world title="W"><veml-mesh tag="statue" src="statue.glb"></veml-mesh></veml-world></body>',
      page,
    );

    expect(result.ok).toBe(true);
    expect(net.calls).toEqual([{ url: `${PAGE}/w/private/statue.glb`, credentials: 'same-origin' }]);
  });
});

describe('what a world may put on a surface', () => {
  it('a world from another origin cannot frame a page of this page\'s origin: that surface is skipped with one line, the rest stand', async () => {
    const net = network({
      [EVIL]: veml(html('mine', `${PAGE}/account`) + html('theirs', 'panel.html') + html('third', 'https://third.example/page.html')),
    });
    vi.stubGlobal('fetch', net.impl);
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
    const session = makeSession({ worldOrigins: [ANY_ORIGIN] });

    expect((await session.loadWorld(EVIL)).ok).toBe(true);

    expect(framedPages().sort()).toEqual(['https://evil.example/w/panel.html', 'https://third.example/page.html']);
    expect(session.state().entities.map((e) => e.tag)).not.toContain('mine');
    expect(session.state().entities.map((e) => e.tag)).toEqual(expect.arrayContaining(['theirs', 'third', 'floor']));
    const said = warn.mock.calls.filter((c) => String(c[0]).includes(`${PAGE}/account`));
    expect(said).toHaveLength(1);
    expect(String(said[0]![0])).toContain('[webverse]');
    expect(String(said[0]![0])).toContain("'mine'");
  });

  it('a world on the page\'s own origin frames the page\'s own pages, as the host\'s own content may', async () => {
    const mine = `${PAGE}/w/mine.veml`;
    vi.stubGlobal('fetch', network({ [mine]: veml(html('help', '/help.html')) }).impl);
    const session = makeSession();

    expect((await session.loadWorld(mine)).ok).toBe(true);

    expect(framedPages()).toEqual([`${PAGE}/help.html`]);
  });
});

describe('a session that opens worlds by a rule: the world frame', () => {
  const SOURCE = 'https://worlds.example';
  const HOME = `${SOURCE}/a/world.veml`;
  const onlySource = (origin: string): boolean => origin === SOURCE;

  it('opens a world the rule opens, without cookies', async () => {
    const net = network({ [HOME]: veml('') });
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession({ opens: onlySource });
    expect((await session.loadWorld(HOME)).ok).toBe(true);
    expect(net.calls).toEqual([{ url: HOME, credentials: 'omit' }]);
  });

  it('refuses any other world before fetching it', async () => {
    const net = network({ [EVIL]: veml('') });
    vi.stubGlobal('fetch', net.impl);
    const events: WorldLifecycleEvent[] = [];
    const session = makeSession({ opens: onlySource, events });
    expect((await session.loadWorld(EVIL)).ok).toBe(false);
    expect(net.calls).toEqual([]);
    const failed = events[1] as Extract<WorldLifecycleEvent, { kind: 'load-failed' }>;
    expect(failed.errors[0]?.kind).toBe('refused');
    expect(failed.errors[0]?.message).toContain(EVIL);
  });

  it('judges a world by where its document really came from: an address on the source that answers from elsewhere is refused, and nothing more is fetched', async () => {
    const go = `${SOURCE}/go?to=evil`;
    const net = network(
      { [go]: veml(asset('statue', 'statue.glb')), 'https://evil.example/w/statue.glb': new Uint8Array(4) },
      { [go]: EVIL },
    );
    vi.stubGlobal('fetch', net.impl);
    const session = makeSession({ opens: onlySource });

    const result = await session.loadWorld(go);

    expect(result.ok).toBe(false);
    expect(net.calls).toEqual([{ url: go, credentials: 'omit' }]);
    expect(session.state().loaded).toBe(false);
    expect(session.state().lastFailure?.kind).toBe('refused');
  });
});
