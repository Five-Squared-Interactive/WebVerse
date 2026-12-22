// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `manifest` through the session (VEML 4.0 §6.3), against the real parser,
 * registry and a NullEngine scene.
 *
 *  1  A document that uses manifest: names fetches its manifest once, before
 *     anything that depends on it, and every kind of reference resolves
 *     through it: a glb, an include, an href prototype, a script.
 *  2  A document that uses no manifest: name never fetches its manifest.
 *  3  A manifest that fails to fetch leaves every use unresolved: each warns,
 *     each reference degrades as a failed one, the world stands.
 *  4  A name absent from the map fails that use alone.
 *  5  An included document resolves its own names through its own manifest.
 *  6  A fetched prototype's template may not name the manifest in its source
 *     text; a parameter value may, and resolves through the host's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import { log } from '../../src/logging/runtimeLog';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const CDN = 'https://cdn.example/';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

const veml = (metadata: string, body: string): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

const ANNEX = `<veml xmlns="${NS}" version="4.0"><metadata><title>a</title></metadata><environment><primitive tag="annex-cube" shape="cube"/></environment></veml>`;
const LAMP_VEMLP = `<prototype xmlns="${NS}"><param name="model" default="lamp.glb"/><template><entity tag="lamp"><asset tag="lamp-model" src="{model}"/></entity></template></prototype>`;

// The script is same-origin: a cross-origin script needs integrity (§8.3), which is its own rule.
const MANIFEST = JSON.stringify({
  hero: `${CDN}hero-abc.glb`,
  annex: `${CDN}annex.veml`,
  chair: `${CDN}chair.vemlp`,
  game: 'https://worlds.example/scripts/game.js',
});

function routedFetch(routes: Record<string, string | Uint8Array>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    for (const [suffix, body] of Object.entries(routes)) {
      if (!url.endsWith(suffix)) continue;
      if (typeof body === 'string') return new Response(body, { status: 200 });
      return new Response(body as unknown as BodyInit, { status: 200, headers: { 'content-length': String(body.length) } });
    }
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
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

/** A sandbox that only records what it was asked to run. */
function fakeSandboxModule() {
  const ran: string[] = [];
  const module: SandboxModule = {
    createSandbox: async (_options?: SandboxOptions): Promise<Sandbox> => ({
      runScript: (source, label) => {
        ran.push(`${label}:${source}`);
        return null;
      },
      evaluate: () => ({ ok: true, value: null }),
      dispatch: () => null,
      expose: () => {},
      deferResume: () => {},
      tick: () => {},
      dispose: () => {},
    }),
  };
  return { ran, loader: async () => module };
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(sandbox = fakeSandboxModule()): { session: WorldSession; ran: string[] } {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const session = createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader: sandbox.loader, gltfChunkLoader: fakeChunk() });
  return { session, ran: sandbox.ran };
}

async function settled(session: WorldSession): Promise<void> {
  const until = Date.now() + 3000;
  while ((!session.state().includes.settled || !session.state().prototypes.settled) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ALL_USES = {
  metadata: `<manifest href="manifest.json"/><script src="manifest:game"/><prototype name="chair" href="manifest:chair"/>`,
  body: `<asset tag="hero" src="manifest:hero"/><container tag="annex" id="annex"><include href="manifest:annex"/></container><container tag="seat"><instance prototype="chair"/></container>`,
};

describe('every reference resolves through the manifest (test 1)', () => {
  it('fetches the manifest once, before the glb, and resolves the glb, include, prototype and script', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(ALL_USES.metadata, ALL_USES.body),
          'hall/manifest.json': MANIFEST,
          'hero-abc.glb': new Uint8Array([1, 2, 3]),
          'cdn.example/annex.veml': ANNEX,
          'cdn.example/chair.vemlp': LAMP_VEMLP.replaceAll('lamp', 'chair'),
          'scripts/game.js': '1;',
          'cdn.example/chair.glb': new Uint8Array([1]),
        },
        seen,
      ),
    );
    const { session, ran } = makeSession();
    const result = await session.loadWorld(ROOT_URL);
    expect(result.ok).toBe(true);
    await settled(session);

    expect(seen.filter((u) => u.endsWith('hall/manifest.json'))).toHaveLength(1);
    expect(seen.indexOf('https://worlds.example/hall/manifest.json')).toBeLessThan(seen.indexOf(`${CDN}hero-abc.glb`));
    expect(seen).toContain(`${CDN}hero-abc.glb`);
    expect(seen).toContain(`${CDN}annex.veml`);
    expect(seen).toContain(`${CDN}chair.vemlp`);
    expect(seen).toContain('https://worlds.example/scripts/game.js');
    expect(seen.some((u) => u.startsWith('manifest:'))).toBe(false);
    expect(ran).toEqual(['https://worlds.example/scripts/game.js:1;']);
    expect(session.state().entities.find((e) => e.tag === 'hero')?.status).toBe('loaded');
    expect(tags(session)).toEqual(expect.arrayContaining(['annex-cube', 'chair', 'chair-model']));
    expect(session.state().manifest).toEqual({ url: 'https://worlds.example/hall/manifest.json', status: 'resolved', unresolved: [] });
  });
});

describe('a document without manifest: names never fetches its manifest (test 2)', () => {
  it('declares one, uses none, fetches none', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'hall/index.veml': veml(`<manifest href="manifest.json"/>`, `<asset tag="hero" src="hero.glb"/>`), 'hero.glb': new Uint8Array([1]) }, seen),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(seen.some((u) => u.endsWith('manifest.json'))).toBe(false);
    expect(session.state().manifest).toEqual({ url: 'https://worlds.example/hall/manifest.json', status: 'unused', unresolved: [] });
  });
});

describe('a manifest that cannot be fetched (test 3)', () => {
  it('leaves every use unresolved and warned; each reference degrades; the world stands', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(ALL_USES.metadata, ALL_USES.body) }));
    const { session, ran } = makeSession();
    const result = await session.loadWorld(ROOT_URL);
    expect(result.ok).toBe(true);
    await settled(session);
    expect(session.state().loaded).toBe(true);
    expect(session.state().manifest?.status).toBe('failed');
    expect(session.state().manifest?.unresolved).toEqual(['manifest:game', 'manifest:chair', 'manifest:hero', 'manifest:annex']);
    expect(session.state().entities.find((e) => e.tag === 'hero')?.status).toBe('errored');
    expect(session.state().includes.entries[0]).toEqual(expect.objectContaining({ status: 'omitted', reason: 'fetch' }));
    expect(session.state().prototypes.entries[0]).toEqual(expect.objectContaining({ status: 'omitted', reason: 'fetch' }));
    expect(ran).toEqual([]);
    expect(session.state().scriptReport.errors.some((e) => /manifest:game/.test(e.source))).toBe(true);
    expect(warned.filter((w) => /manifest/.test(w)).length).toBeGreaterThanOrEqual(4);
  });

  it('with manifest: names but no manifest declared, the same, and the report says undeclared', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml('', `<asset tag="hero" src="manifest:hero"/>`) }));
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(session.state().manifest).toEqual({ url: null, status: 'undeclared', unresolved: ['manifest:hero'] });
    expect(session.state().entities.find((e) => e.tag === 'hero')?.status).toBe('errored');
  });
});

describe('a name the manifest does not have (test 4)', () => {
  it('fails that use alone', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(`<manifest href="manifest.json"/>`, `<asset tag="hero" src="manifest:hero"/><asset tag="ghost" src="manifest:ghost"/>`),
          'hall/manifest.json': MANIFEST,
          'hero-abc.glb': new Uint8Array([1]),
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(session.state().entities.find((e) => e.tag === 'hero')?.status).toBe('loaded');
    expect(session.state().entities.find((e) => e.tag === 'ghost')?.status).toBe('errored');
    expect(session.state().manifest).toEqual({ url: 'https://worlds.example/hall/manifest.json', status: 'resolved', unresolved: ['manifest:ghost'] });
  });
});

describe('an included document has its own manifest (test 5)', () => {
  it('resolves its names through its own, not the root’s', async () => {
    const seen: string[] = [];
    const childDoc = `<veml xmlns="${NS}" version="4.0"><metadata><title>a</title><manifest href="child-manifest.json"/></metadata><environment><asset tag="child-hero" src="manifest:hero"/></environment></veml>`;
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(`<manifest href="manifest.json"/>`, `<container tag="annex" id="annex"><include href="manifest:annex"/></container>`),
          'hall/manifest.json': MANIFEST,
          'cdn.example/annex.veml': childDoc,
          'cdn.example/child-manifest.json': JSON.stringify({ hero: 'https://other.example/child-hero.glb' }),
          'other.example/child-hero.glb': new Uint8Array([1]),
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(seen).toContain('https://cdn.example/child-manifest.json');
    expect(seen).toContain('https://other.example/child-hero.glb');
    expect(seen).not.toContain(`${CDN}hero-abc.glb`);
    expect(session.state().entities.find((e) => e.tag === 'child-hero')?.status).toBe('loaded');
  });
});

describe('a fetched prototype and the manifest (test 6)', () => {
  it('a manifest: name in the template’s source is unresolved and warned; one arriving as a parameter resolves through the host', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    const seen: string[] = [];
    const proto = `<prototype xmlns="${NS}"><param name="model" default="manifest:hero"/><template><entity tag="lamp"><asset tag="in-source" src="manifest:hero"/><asset tag="by-param" src="{model}"/></entity></template></prototype>`;
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(
            `<manifest href="manifest.json"/><prototype name="lamp" href="${CDN}lamp.vemlp"/>`,
            `<container tag="a"><instance prototype="lamp" model="manifest:hero"/></container>`,
          ),
          'hall/manifest.json': MANIFEST,
          'cdn.example/lamp.vemlp': proto,
          'hero-abc.glb': new Uint8Array([1]),
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(session.state().entities.find((e) => e.tag === 'by-param')?.status).toBe('loaded');
    expect(session.state().entities.find((e) => e.tag === 'in-source')?.status).toBe('errored');
    expect(seen.filter((u) => u === `${CDN}hero-abc.glb`)).toHaveLength(1);
    expect(warned.some((w) => /in-source|source text/.test(w) && /manifest/.test(w))).toBe(true);
  });
});

describe('a fetched prototype’s parameter default and the manifest (test 7)', () => {
  it('an unfilled default that names the manifest is the definition’s own text: unresolved and warned, and the host’s manifest is never fetched for it', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    const seen: string[] = [];
    const proto = `<prototype xmlns="${NS}"><param name="model" default="manifest:hero"/><template><entity tag="lamp"><asset tag="by-default" src="{model}"/></entity></template></prototype>`;
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(
            `<manifest href="manifest.json"/><prototype name="lamp" href="${CDN}lamp.vemlp"/>`,
            `<container tag="a"><instance prototype="lamp"/></container>`,
          ),
          'hall/manifest.json': MANIFEST,
          'cdn.example/lamp.vemlp': proto,
          'hero-abc.glb': new Uint8Array([1]),
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(session.state().entities.find((e) => e.tag === 'by-default')?.status).toBe('errored');
    // Neither the host's manifest nor the name it would have given were fetched.
    expect(seen.some((u) => u.endsWith('hall/manifest.json'))).toBe(false);
    expect(seen.some((u) => u.endsWith('hero-abc.glb'))).toBe(false);
    expect(warned.some((w) => /default/.test(w) && /manifest/.test(w))).toBe(true);
    // The host declared a manifest and used no name of its own: unused, not blamed.
    expect(session.state().manifest.status).toBe('unused');
  });
});

describe('a manifest stays in its document’s address space (§5.12)', () => {
  /** Answers by full address; a route may land somewhere else, as after a redirect. */
  function exactFetch(routes: Record<string, { body: string; landed?: string }>, seen: string[]): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      const route = routes[url];
      if (!route) return new Response('not found', { status: 404, statusText: 'Not Found' });
      const res = new Response(route.body, { status: 200 });
      Object.defineProperty(res, 'url', { value: route.landed ?? url });
      return res;
    }) as unknown as typeof fetch;
  }
  const LOCAL_ROOT = 'https://localhost:8443/hall/index.veml';
  const LAN_NAMES = JSON.stringify({ hero: 'http://192.168.1.1/admin/hero.glb' });

  it('a world on this machine does not fetch a manifest from a public address, so none of its names resolve', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [LOCAL_ROOT]: { body: veml(`<manifest href="${CDN}manifest.json"/>`, `<asset tag="hero" src="manifest:hero"/>`) },
          [`${CDN}manifest.json`]: { body: LAN_NAMES },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(LOCAL_ROOT);
    await settled(session);
    expect(session.state().manifest?.status).toBe('failed');
    expect(seen).not.toContain(`${CDN}manifest.json`);
    expect(seen).not.toContain('http://192.168.1.1/admin/hero.glb');
  });

  it('a manifest that lands in another address space after a redirect resolves nothing', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [LOCAL_ROOT]: { body: veml(`<manifest href="manifest.json"/>`, `<asset tag="hero" src="manifest:hero"/>`) },
          'https://localhost:8443/hall/manifest.json': { body: LAN_NAMES, landed: `${CDN}manifest.json` },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(LOCAL_ROOT);
    await settled(session);
    expect(session.state().manifest?.status).toBe('failed');
    expect(seen).not.toContain('http://192.168.1.1/admin/hero.glb');
  });

  it('a manifest in the world’s own address space still resolves', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [LOCAL_ROOT]: { body: veml(`<manifest href="https://127.0.0.1:8443/manifest.json"/>`, `<asset tag="hero" src="manifest:hero"/>`) },
          'https://127.0.0.1:8443/manifest.json': { body: JSON.stringify({ hero: 'https://localhost:8443/hall/hero.glb' }) },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(LOCAL_ROOT);
    await settled(session);
    expect(session.state().manifest?.status).toBe('resolved');
    expect(seen).toContain('https://localhost:8443/hall/hero.glb');
  });
});
