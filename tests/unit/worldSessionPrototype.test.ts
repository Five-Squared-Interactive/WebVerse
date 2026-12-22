// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `prototype`/`instance` through the session (VEML 4.0 §6.4), against the
 * real parser, registry and a NullEngine scene.
 *
 *  1  An href-declared prototype is fetched once, after entry, only if an
 *     instance names it; every instance expands under its host entity.
 *  2  A declaration nobody instantiates is never fetched.
 *  3  An integrity mismatch or a failed fetch leaves the name undeclared: the
 *     instances are omitted with a warning and the world stands.
 *  4  A relative reference inside a fetched template resolves against the
 *     definition's URL, not the host's.
 *  5  The host entity's `on-load` waits for its instances to expand.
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
const PARTS = 'https://parts.example/p/';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

const veml = (metadata: string, body: string): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane">
      <transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform>
    </primitive>
    ${body}
  </environment>
</veml>`;

const LAMP_VEMLP = `<prototype xmlns="${NS}">
  <param name="glow" default="#fff4e0"/>
  <template>
    <entity tag="lamp">
      <primitive tag="bulb" shape="sphere" color="{glow}"/>
      <asset tag="base" src="base.glb"/>
    </entity>
  </template>
</prototype>`;

const host = (tag: string, instance: string, extra = ''): string =>
  `<container tag="${tag}" id="${tag}" ${extra}><transform><position x="5" y="0" z="0"/></transform>${instance}</container>`;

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

function makeSession() {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader });
}

async function settled(session: WorldSession, timeoutMs = 3000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!session.state().prototypes.settled) {
    if (Date.now() > until) throw new Error('prototypes never settled');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);

/** sha256 of `text`, as the `integrity` attribute spells it. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('an href prototype is fetched once, after entry, and expands under every host (test 1)', () => {
  it('two instances, one fetch, both expanded in their hosts', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(
            `<prototype name="lamp" href="${PARTS}lamp.vemlp"/>`,
            host('east', '<instance prototype="lamp" glow="#ff4040"/>') + host('west', '<instance prototype="lamp"/>'),
          ),
          'p/lamp.vemlp': { body: LAMP_VEMLP, delayMs: 40 },
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(session.state().loaded).toBe(true);
    expect(session.state().prototypes.settled).toBe(false);
    expect(tags(session)).not.toContain('bulb');

    await settled(session);
    expect(seen.filter((u) => u.endsWith('lamp.vemlp'))).toHaveLength(1);
    expect(session.state().prototypes.entries).toEqual([
      expect.objectContaining({ name: 'lamp', url: `${PARTS}lamp.vemlp`, status: 'composed', instances: 2 }),
    ]);
    expect(tags(session).filter((t) => t === 'bulb')).toHaveLength(2);

    const scene = session.active().scene;
    const bulbs = scene.meshes.filter((m) => m.name === 'spheremesh:bulb');
    expect(bulbs.map((b) => b.parent?.parent?.name).sort()).toEqual(['container:east', 'container:west']);
  });
});

describe('fetching is lazy (test 2)', () => {
  it('a declaration without an instance is never fetched, with or without other instances in the world', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        { 'hall/index.veml': veml(`<prototype name="lamp" href="${PARTS}lamp.vemlp"/>`, ''), 'p/lamp.vemlp': LAMP_VEMLP },
        seen,
      ),
    );
    const alone = makeSession();
    await alone.loadWorld(ROOT_URL);
    await settled(alone);
    expect(seen.some((u) => u.endsWith('lamp.vemlp'))).toBe(false);
    expect(alone.state().prototypes.entries).toEqual([]);

    // Two declared, one used: only the used one is fetched.
    seen.length = 0;
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(
            `<prototype name="lamp" href="${PARTS}lamp.vemlp"/><prototype name="spare" href="${PARTS}spare.vemlp"/>`,
            host('east', '<instance prototype="lamp"/>'),
          ),
          'p/lamp.vemlp': LAMP_VEMLP,
          'p/spare.vemlp': LAMP_VEMLP,
        },
        seen,
      ),
    );
    const mixed = makeSession();
    await mixed.loadWorld(ROOT_URL);
    await settled(mixed);
    expect(seen.filter((u) => u.endsWith('lamp.vemlp'))).toHaveLength(1);
    expect(seen.some((u) => u.endsWith('spare.vemlp'))).toBe(false);
    expect(mixed.state().prototypes.entries.map((e) => e.name)).toEqual(['lamp']);
  });
});

describe('a failed or tampered definition leaves the name undeclared (test 3)', () => {
  it('integrity mismatch: instances omitted, warning names the prototype, the world stands', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    const wrong = await sha256('not the document');
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(
          `<prototype name="lamp" href="${PARTS}lamp.vemlp" integrity="${wrong}"/>`,
          host('east', '<instance prototype="lamp"/>'),
        ),
        'p/lamp.vemlp': LAMP_VEMLP,
      }),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(session.state().prototypes.entries[0]).toEqual(
      expect.objectContaining({ name: 'lamp', status: 'omitted', reason: 'integrity' }),
    );
    expect(tags(session)).not.toContain('bulb');
    expect(tags(session)).toEqual(expect.arrayContaining(['floor', 'east']));
    expect(warned.some((w) => w.includes('lamp') && /integrity/.test(w))).toBe(true);
  });

  it('a matching integrity composes; a 404 omits with reason fetch', async () => {
    const right = await sha256(LAMP_VEMLP);
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(
          `<prototype name="lamp" href="${PARTS}lamp.vemlp" integrity="${right}"/><prototype name="gone" href="${PARTS}gone.vemlp"/>`,
          host('east', '<instance prototype="lamp"/>') + host('west', '<instance prototype="gone"/>'),
        ),
        'p/lamp.vemlp': LAMP_VEMLP,
      }),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    const byName = Object.fromEntries(session.state().prototypes.entries.map((e) => [e.name, e]));
    expect(byName['lamp']?.status).toBe('composed');
    expect(byName['gone']).toEqual(expect.objectContaining({ status: 'omitted', reason: 'fetch' }));
    expect(tags(session)).toContain('bulb');
    expect(session.state().lastFailure).toBeNull();
  });
});

describe('relative references resolve against the definition (test 4)', () => {
  it('an asset in a fetched template is fetched from the definition’s directory', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml(`<prototype name="lamp" href="${PARTS}lamp.vemlp"/>`, host('east', '<instance prototype="lamp"/>')),
          'p/lamp.vemlp': LAMP_VEMLP,
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    const base = session.state().entities.find((e) => e.tag === 'base');
    expect(base?.assetUrl).toBe(`${PARTS}base.glb`);
    expect(seen).toContain(`${PARTS}base.glb`);
    expect(seen).not.toContain('https://worlds.example/hall/base.glb');
  });
});

describe('the host entity’s on-load waits for its instances (test 5)', () => {
  it('fires once the fetched instance has expanded, not before', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(
          `<prototype name="lamp" href="${PARTS}lamp.vemlp"/>`,
          host('east', '<instance prototype="lamp"/>', 'on-load="east.ready"') + host('plain', '', 'on-load="plain.ready"'),
        ),
        'p/lamp.vemlp': { body: LAMP_VEMLP, delayMs: 40 },
      }),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    session.tickScripts(16);
    const fired = () => session.state().actionLog.map((a) => a.name);
    expect(fired()).toContain('plain.ready');
    expect(fired()).not.toContain('east.ready');

    await settled(session);
    session.tickScripts(16);
    expect(fired()).toContain('east.ready');
    expect(fired().filter((n) => n === 'east.ready')).toHaveLength(1);
  });
});

describe('a host that did not build (test 7)', () => {
  it('composes the instance at the scene root and says so, like an include does', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    // A container with a size transform is skipped by the build (and so has no node).
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': veml(
          `<prototype name="lamp" href="${PARTS}lamp.vemlp"/>`,
          `<container tag="odd" id="odd"><transform><size x="1" y="1" z="1"/></transform><instance prototype="lamp"/></container>`,
        ),
        'p/lamp.vemlp': LAMP_VEMLP,
      }),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(tags(session)).not.toContain('odd');
    expect(tags(session)).toContain('bulb');
    const bulb = session.active().scene.meshes.find((m) => m.name === 'spheremesh:bulb');
    expect(bulb?.parent?.parent ?? null).toBeNull();
    expect(warned.some((w) => w.includes('lamp') && /no node/.test(w))).toBe(true);
  });
});

describe('an included document’s own href prototypes expand too (test 6)', () => {
  it('a prototype declared and instanced inside an include is fetched and expanded under its host', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      routedFetch(
        {
          'hall/index.veml': veml('', `<container tag="annex" id="annex"><include href="../annex/index.veml"/></container>`),
          'annex/index.veml': `<veml xmlns="${NS}" version="4.0">
  <metadata><title>annex</title><prototype name="lamp" href="${PARTS}lamp.vemlp"/></metadata>
  <environment>${host('inner', '<instance prototype="lamp"/>')}</environment>
</veml>`,
          'p/lamp.vemlp': { body: LAMP_VEMLP, delayMs: 20 },
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(seen.filter((u) => u.endsWith('lamp.vemlp'))).toHaveLength(1);
    expect(session.state().prototypes.entries).toEqual([
      expect.objectContaining({ name: 'lamp', status: 'composed', instances: 1 }),
    ]);
    expect(session.state().includes.entries[0]?.status).toBe('composed');
    const bulb = session.active().scene.meshes.find((m) => m.name === 'spheremesh:bulb');
    expect(bulb?.parent?.parent?.name).toBe('container:inner');
    expect(bulb?.parent?.parent?.parent?.name).toBe('container:annex');
  });
});

describe('an href prototype stays in its world’s address space (§5.12)', () => {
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
  const entry = (session: WorldSession, name: string) => session.state().prototypes.entries.find((e) => e.name === name);

  it('a world on this machine does not fetch or expand a prototype from a public address; one in its own space expands', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [LOCAL_ROOT]: {
            body: veml(
              `<prototype name="far" href="${PARTS}lamp.vemlp"/><prototype name="near" href="https://127.0.0.1:8443/p/lamp.vemlp"/>`,
              host('east', '<instance prototype="far"/>') + host('west', '<instance prototype="near"/>'),
            ),
          },
          [`${PARTS}lamp.vemlp`]: { body: LAMP_VEMLP },
          'https://127.0.0.1:8443/p/lamp.vemlp': { body: LAMP_VEMLP },
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(LOCAL_ROOT);
    await settled(session);
    expect(entry(session, 'far')).toMatchObject({ status: 'omitted', reason: 'fetch' });
    expect(entry(session, 'far')?.message).toMatch(/address space/);
    expect(seen).not.toContain(`${PARTS}lamp.vemlp`);
    expect(entry(session, 'near')).toMatchObject({ status: 'composed', instances: 1 });
  });

  it('a public world does not fetch a prototype from the visitor’s machine or network', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [ROOT_URL]: { body: veml(`<prototype name="router" href="http://192.168.1.1/p/lamp.vemlp"/>`, host('east', '<instance prototype="router"/>')) },
          'http://192.168.1.1/p/lamp.vemlp': { body: LAMP_VEMLP },
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await settled(session);
    expect(entry(session, 'router')).toMatchObject({ status: 'omitted', reason: 'fetch' });
    expect(seen).not.toContain('http://192.168.1.1/p/lamp.vemlp');
    expect(tags(session)).not.toContain('bulb');
  });

  it('a prototype that lands in another address space after a redirect is not expanded', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      exactFetch(
        {
          [LOCAL_ROOT]: { body: veml(`<prototype name="hop" href="https://localhost:8443/p/go.vemlp"/>`, host('east', '<instance prototype="hop"/>')) },
          'https://localhost:8443/p/go.vemlp': { body: LAMP_VEMLP, landed: 'https://evil.example/p/lamp.vemlp' },
        },
        seen,
      ),
    );
    const session = makeSession();
    await session.loadWorld(LOCAL_ROOT);
    await settled(session);
    expect(entry(session, 'hop')).toMatchObject({ status: 'omitted', reason: 'fetch' });
    expect(tags(session)).not.toContain('bulb');
  });
});
