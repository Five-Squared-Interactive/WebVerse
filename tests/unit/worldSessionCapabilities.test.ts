// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Capabilities through the session (VEML 4.0 §9).
 *
 *  1  A 4.0 world's listed groups reach its script's sandbox with the groups
 *     this client has, and the visitor is asked only for the names that are
 *     asked about; the listed groups are planned as listed.
 *  2  The script learns what the client supports and four coarse facts, read
 *     live: flat or headset, touch, the visitor's quality tier, and whether
 *     sound may play yet.
 *  3  Only the root document's listing counts: an included document's never
 *     reaches the root's script.
 *  4  A 3.x world has no rule at all.
 *  5  A world that lists physics has the physics engine's code fetched once
 *     it is walkable, though nothing in it has a body yet; one that does not
 *     list it, never.
 *  6  A fact the client cannot know is its least capable value.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSessionOptions, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { ConsentRequest } from '../../src/capabilities/consent';
import { CAPABILITY_GROUPS } from '../../src/capabilities/capabilityGroups';

const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world40 = (capabilities: string[], body = ''): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${capabilities.map((c) => `<capability>${c}</capability>`).join('')}<script src="behavior.js"/></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform></primitive>
    ${body}
  </environment>
</veml>`;
const CHILD = `<veml xmlns="${NS}" version="4.0">
  <metadata><title>child</title><capability>physics</capability><capability>sound</capability></metadata>
  <environment><primitive tag="box" shape="cube"/></environment>
</veml>`;
const WORLD_31 = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Old</title><script>behavior.js</script></metadata>
  <environment>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform>
      <color>#3a5f3aff</color>
    </entity>
  </environment>
</veml>`;

function routed(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    if (url.endsWith('.js')) return new Response('// nothing', { status: 200 });
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

function fakeSandbox() {
  const seen: { options?: SandboxOptions } = {};
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions): Promise<Sandbox> => {
      seen.options = options;
      return {
        runScript: () => null,
        evaluate: () => ({ ok: true, value: null }),
        dispatch: () => null,
        expose: () => {},
        deferResume: () => {},
        tick: () => {},
        dispose: () => {},
      };
    },
  };
  return { seen, loader: async () => module };
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(extra: Partial<WorldSessionOptions>): WorldSession {
  const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({ engine, input: makeInput(), noWorld, ...extra } as WorldSessionOptions);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a 4.0 world’s listing (test 1)', () => {
  it('reaches its sandbox with the client’s groups, and only the asked names are asked', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world40(['physics', 'sound', 'position-reporting']) }));
    const sandbox = fakeSandbox();
    const asked: ConsentRequest[] = [];
    const session = makeSession({ sandboxLoader: sandbox.loader, consent: { request: async (r: ConsentRequest) => (asked.push(r), {}) } });
    await session.loadWorld('https://worlds.example/a/index.veml');
    expect([...(sandbox.seen.options?.capabilities?.listed ?? [])].sort()).toEqual(['physics', 'sound']);
    expect([...(sandbox.seen.options?.capabilities?.supported ?? [])].sort()).toEqual([...CAPABILITY_GROUPS].sort());
    expect(asked.map((r) => r.capabilities)).toEqual([['position-reporting']]);
    const entries = session.state().consent.entries;
    expect(entries.find((e) => e.capability === 'physics')?.decision).toBe('listed');
    expect(entries.find((e) => e.capability === 'sound')?.decision).toBe('listed');
  });
});

describe('what the script learns (test 2)', () => {
  it('what the client supports, and four facts read live', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world40([]) }));
    const sandbox = fakeSandbox();
    let tier: 'low' | 'medium' | 'high' | 'ultra' = 'medium';
    const session = makeSession({ sandboxLoader: sandbox.loader, assetQuality: () => tier, touch: () => true });
    await session.loadWorld('https://worlds.example/a/index.veml');
    const host = sandbox.seen.options?.systemHost;
    expect(host).toBeDefined();
    expect(host!.supports('vehicles')).toBe(true);
    expect(host!.supports('physics')).toBe(true);
    expect(host!.supports('terrain')).toBe(false);
    expect(host!.system()).toEqual({ presentation: 'flat', touch: true, quality: 'medium', soundReady: false });
    tier = 'low';
    session.audioGate().notifyGesture();
    expect(host!.system()).toMatchObject({ quality: 'low', soundReady: true });
  });
});

describe('an included document’s listing (test 3)', () => {
  it('never reaches the root’s script', async () => {
    const root = world40([], `<container tag="annex" id="annex"><include href="child.veml"/></container>`);
    vi.stubGlobal('fetch', routed({ 'index.veml': root, 'child.veml': CHILD }));
    const sandbox = fakeSandbox();
    const session = makeSession({ sandboxLoader: sandbox.loader });
    await session.loadWorld('https://worlds.example/a/index.veml');
    expect(sandbox.seen.options?.capabilities).toBeDefined();
    expect([...sandbox.seen.options!.capabilities!.listed]).toEqual([]);
  });
});

describe('a 3.x world (test 4)', () => {
  it('has no rule at all', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': WORLD_31 }));
    const sandbox = fakeSandbox();
    const session = makeSession({ sandboxLoader: sandbox.loader });
    await session.loadWorld('https://worlds.example/old/index.veml');
    expect(sandbox.seen.options).toBeDefined();
    expect(sandbox.seen.options!.capabilities).toBeUndefined();
  });
});

describe('a listed physics (test 5)', () => {
  it('has the engine’s code fetched once the world is walkable; an unlisted one never', async () => {
    for (const [listing, expected] of [[['physics'], 1], [[], 0]] as const) {
      vi.stubGlobal('fetch', routed({ 'index.veml': world40([...listing]) }));
      let fetched = 0;
      const session = makeSession({
        sandboxLoader: fakeSandbox().loader,
        physicsChunkLoader: () => {
          fetched++;
          return new Promise(() => {});
        },
      });
      await session.loadWorld('https://worlds.example/a/index.veml');
      await new Promise((r) => setTimeout(r, 0));
      expect(fetched, listing.join(',') || 'none').toBe(expected);
    }
  });
});

describe('a fact the client cannot know (test 6)', () => {
  it('is its least capable value: flat, no touch, low, sound not ready', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world40([]) }));
    const sandbox = fakeSandbox();
    const session = makeSession({ sandboxLoader: sandbox.loader });
    await session.loadWorld('https://worlds.example/a/index.veml');
    expect(sandbox.seen.options!.systemHost!.system()).toEqual({ presentation: 'flat', touch: false, quality: 'low', soundReady: false });
  });
});
