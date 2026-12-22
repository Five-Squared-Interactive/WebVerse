// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `include` through the session (VEML 4.0 §6.2), against the real parser,
 * registry and a NullEngine scene.
 *
 *  1  The root is entered and walkable before an included document arrives;
 *     the child's entities then land under the include entity's node, and the
 *     session reports the composition.
 *  2  An included document's scripts and input bindings are inert: no sandbox
 *     is loaded for it, the client's locomotion stays its own, and the client
 *     says so.
 *  3  A failed fetch omits that include alone; the root is unaffected.
 *  4  A relative reference inside a child resolves against the child's URL.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { log } from '../../src/logging/runtimeLog';

const ROOT_URL = 'https://worlds.example/hall/index.veml';

const veml = (body: string, metadata = ''): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    ${body}
  </environment>
</veml>`;

const FLOOR = `<primitive tag="floor" shape="plane">
  <transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform>
</primitive>`;

const includeAt = (tag: string, href: string): string => `<container tag="${tag}" id="${tag}">
  <transform><position x="10" y="0" z="0"/></transform>
  <include href="${href}"/>
</container>`;

const CUBE = (tag: string): string => `<primitive tag="${tag}" shape="cube"><transform><position x="0" y="1" z="0"/></transform></primitive>`;

interface Route {
  body: string;
  delayMs?: number;
}

function routedFetch(routes: Record<string, Route | string>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    for (const [suffix, route] of Object.entries(routes)) {
      if (!url.endsWith(suffix)) continue;
      const r = typeof route === 'string' ? { body: route } : route;
      if (r.delayMs) await new Promise((res) => setTimeout(res, r.delayMs));
      return new Response(r.body, { status: 200 });
    }
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(sandboxLoader = vi.fn(async () => { throw new Error('no sandbox in this test'); })) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const session = createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader });
  return { session, sandboxLoader };
}

async function settled(session: WorldSession, timeoutMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!session.state().includes.settled) {
    if (Date.now() > until) throw new Error('includes never settled');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('include composes after entry (test 1)', () => {
  it('the root is walkable before the child arrives; the child lands under the include entity', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(FLOOR + includeAt('annex', '../annex/index.veml')),
        'annex/index.veml': { body: veml(CUBE('annex-cube')), delayMs: 60 },
      }),
    );
    const { session } = makeSession();
    const result = await session.loadWorld(ROOT_URL);
    expect(result.ok).toBe(true);

    // Entered, with the floor to stand on, while the annex is still in flight.
    const before = session.state();
    expect(before.loaded).toBe(true);
    expect(before.includes.settled).toBe(false);
    expect(tags(session)).toContain('floor');
    expect(tags(session)).not.toContain('annex-cube');
    expect(session.walkableMeshes().length).toBeGreaterThan(0);

    await settled(session);
    const { includes } = session.state();
    expect(includes.entries).toEqual([
      expect.objectContaining({
        url: 'https://worlds.example/annex/index.veml',
        entityId: 'annex',
        depth: 1,
        status: 'composed',
      }),
    ]);
    expect(tags(session)).toContain('annex-cube');

    const scene = session.active().scene;
    const cube = scene.meshes.find((m) => m.name === 'cubemesh:annex-cube');
    expect(cube?.parent?.name).toBe('container:annex');
    // The include entity sits at x=10, so the child's local origin is there in world space.
    cube!.computeWorldMatrix(true);
    expect(cube!.getAbsolutePosition().x).toBeCloseTo(10, 5);
  });
});

describe('an included document contributes entities only (test 2)', () => {
  it('its scripts and input bindings are inert, and the client says so', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(FLOOR + includeAt('annex', 'annex.veml')),
        'hall/annex.veml': veml(
          CUBE('annex-cube'),
          `<capability>annex-only</capability><script src="annex.js"/><input-binding input="move" action="annex.move"/>`,
        ),
        'annex.js': 'throw new Error("must never run")',
      }),
    );
    const { session, sandboxLoader } = makeSession();
    const result = await session.loadWorld(ROOT_URL);
    await settled(session);

    // The child's declarations never widen the root's (§5.12, in the other direction).
    expect(result.ok && result.document.metadata.capabilities).toEqual([]);

    expect(session.state().includes.entries[0]?.status).toBe('composed');
    expect(tags(session)).toContain('annex-cube');
    expect(sandboxLoader).not.toHaveBeenCalled();
    expect(session.state().scriptReport.scriptCount).toBe(0);
    expect(session.locomotionGate()).toEqual({ move: true, look: true });
    const about = warned.filter((w) => w.includes('hall/annex.veml'));
    expect(about.some((w) => /script/.test(w))).toBe(true);
    expect(about.some((w) => /input-binding/.test(w))).toBe(true);
  });
});

describe('an included document reaches no store of its own', () => {
  it('its script asking a plugin never runs, and nothing is sent to any plugins address', async () => {
    const seen: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(FLOOR + includeAt('annex', 'annex.veml')),
          'hall/annex.veml': veml(CUBE('annex-cube'), `<capability>world-server</capability><script src="annex.js"/>`),
          'annex.js': `WorldServer.Request('desk', 'echo', 1); WorldServer.Subscribe('desk', 'progress', function () {});`,
        },
        seen,
      ),
    );
    const { session, sandboxLoader } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(session.state().includes.entries[0]?.status).toBe('composed');
    expect(sandboxLoader).not.toHaveBeenCalled();
    expect(seen.filter((u) => u.includes('/plugins/') || u.includes('placement-writes'))).toEqual([]);
  });
});

describe('failure isolation (test 3)', () => {
  it('a 404 omits that include alone; the root and its siblings stand', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(FLOOR + includeAt('annex', 'annex.veml') + includeAt('gone', 'missing.veml')),
        'hall/annex.veml': veml(CUBE('annex-cube')),
      }),
    );
    const { session } = makeSession();
    const result = await session.loadWorld(ROOT_URL);
    expect(result.ok).toBe(true);
    await settled(session);

    const byId = Object.fromEntries(session.state().includes.entries.map((e) => [e.entityId, e]));
    expect(byId['annex']?.status).toBe('composed');
    expect(byId['gone']?.status).toBe('omitted');
    expect(byId['gone']?.reason).toBe('fetch');
    expect(tags(session)).toEqual(expect.arrayContaining(['floor', 'annex', 'gone', 'annex-cube']));
    expect(session.state().lastFailure).toBeNull();
  });
});

describe('relative references resolve against the child (test 4)', () => {
  it('a grandchild is fetched from the child’s directory, not the root’s', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(FLOOR + includeAt('annex', '../annex/index.veml')),
          'annex/index.veml': veml(includeAt('deep', 'deep/part.veml')),
          'annex/deep/part.veml': veml(CUBE('deep-cube')),
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);

    expect(seen).toContain('https://worlds.example/annex/deep/part.veml');
    expect(seen).not.toContain('https://worlds.example/hall/deep/part.veml');
    const entries = session.state().includes.entries;
    expect(entries.map((e) => [e.depth, e.status])).toEqual([
      [1, 'composed'],
      [2, 'composed'],
    ]);
    expect(tags(session)).toContain('deep-cube');
  });
});

describe('an include stays in its root world’s address space (§5.12)', () => {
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
  const outcome = (session: WorldSession, id: string) => session.state().includes.entries.find((e) => e.entityId === id);

  it('a world on this machine does not compose a document from a public address, nor fetch it', async () => {
    const seen: string[] = [];
    const root = 'https://localhost:8443/hall/index.veml';
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [root]: { body: veml(FLOOR + includeAt('far', 'https://worlds.example/annex.veml') + includeAt('near', 'https://127.0.0.1:8443/annex.veml')) },
          'https://worlds.example/annex.veml': { body: veml(CUBE('public-cube')) },
          'https://127.0.0.1:8443/annex.veml': { body: veml(CUBE('loopback-cube')) },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    expect((await session.loadWorld(root)).ok).toBe(true);
    await settled(session);
    expect(outcome(session, 'far')).toMatchObject({ status: 'omitted', reason: 'fetch' });
    expect(outcome(session, 'far')?.message).toMatch(/address/);
    expect(seen).not.toContain('https://worlds.example/annex.veml');
    expect(tags(session)).not.toContain('public-cube');
    // Another origin in the same address space is the world's own to include.
    expect(outcome(session, 'near')?.status).toBe('composed');
    expect(tags(session)).toContain('loopback-cube');
  });

  it('a world on the local network composes neither a public document nor one on this machine', async () => {
    const seen: string[] = [];
    const root = 'https://192.168.1.20/hall/index.veml';
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [root]: { body: veml(FLOOR + includeAt('far', 'https://worlds.example/annex.veml') + includeAt('loop', 'http://localhost:9000/annex.veml') + includeAt('lan', 'https://nas.local/annex.veml')) },
          'https://nas.local/annex.veml': { body: veml(CUBE('lan-cube')) },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(root);
    await settled(session);
    expect(outcome(session, 'far')?.status).toBe('omitted');
    expect(outcome(session, 'loop')?.status).toBe('omitted');
    expect(seen.filter((u) => u !== root && u !== 'https://nas.local/annex.veml')).toEqual([]);
    expect(outcome(session, 'lan')?.status).toBe('composed');
  });

  it('a public world does not compose a document on the visitor’s machine or network, nor fetch it', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [ROOT_URL]: { body: veml(FLOOR + includeAt('router', 'http://192.168.1.1/admin.veml') + includeAt('loop', 'https://localhost/x.veml') + includeAt('pub', 'https://other.example/annex.veml')) },
          'https://other.example/annex.veml': { body: veml(CUBE('public-cube')) },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(outcome(session, 'router')?.status).toBe('omitted');
    expect(outcome(session, 'loop')?.status).toBe('omitted');
    expect(seen).not.toContain('http://192.168.1.1/admin.veml');
    expect(seen).not.toContain('https://localhost/x.veml');
    expect(outcome(session, 'pub')?.status).toBe('composed');
  });

  it('an include that lands in another address space after a redirect is not composed', async () => {
    const seen: string[] = [];
    const root = 'https://localhost:8443/hall/index.veml';
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [root]: { body: veml(FLOOR + includeAt('hop', 'https://localhost:8443/hall/go.veml')) },
          'https://localhost:8443/hall/go.veml': { body: veml(CUBE('public-cube')), landed: 'https://evil.example/w.veml' },
        },
        seen,
      ),
    );
    const { session } = makeSession();
    await session.loadWorld(root);
    await settled(session);
    expect(outcome(session, 'hop')).toMatchObject({ status: 'omitted', reason: 'fetch' });
    expect(tags(session)).not.toContain('public-cube');
  });
});
