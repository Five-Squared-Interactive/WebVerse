// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * The shell's default lighting and the lights a world's script makes, through the session, over a fake sandbox
 * whose "script" calls the entity host as the world API does.
 *
 *  1  A world with no lights whose script makes a directional light as it starts is lit as it would be had that
 *     light been declared: the default lighting never stays (with a look of its own, and with the default look),
 *     and an entity's `SetSunlight` share dims the script's light.
 *  2  A light a script makes on the world's first tick (where its `on-load` handlers run) counts the same.
 *  3  A light a script makes after load leaves the default lighting where it is (lighting profile, "a late lamp
 *     lights its corner"), and `SetSunlight` still dims the world's own sun, never the default key.
 *  4  A world whose model brings its own sun is lit exactly as before: that light alone, unchanged.
 *  5  A world with no lights whose script makes none keeps the default lighting.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { glbWithLight } from '../helpers/glb';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import { DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME } from '../../src/scene/environment/defaultLighting';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { EntityApiHost, Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';

const URL_ = 'https://worlds.example/lit/index.veml';

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** What the fake script does, given the entity host: as it starts, and on its first tick (its `on-load` handlers). */
interface FakeScript {
  start?: (api: EntityApiHost) => void;
  onLoad?: (api: EntityApiHost) => void;
}

function fakeSandbox(script: FakeScript): { loader: () => Promise<SandboxModule>; api: () => EntityApiHost } {
  let host: EntityApiHost | undefined;
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions): Promise<Sandbox> => {
      host = options?.entityApi;
      let ticks = 0;
      return {
        runScript: () => {
          script.start?.(host!);
          return null;
        },
        evaluate: () => ({ ok: true, value: null }),
        dispatch: () => null,
        expose: () => {},
        deferResume: () => {},
        tick: () => {
          if (ticks++ === 0) script.onLoad?.(host!);
        },
        dispose: () => {},
      } as unknown as Sandbox;
    },
  } as unknown as SandboxModule;
  return { loader: async () => module, api: () => host! };
}

function makeSession(loader: () => Promise<SandboxModule>): WorldSession {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: loader,
    gltfChunkLoader: () => import('../../src/engine/gltfChunk'),
  });
}

/**
 * A 4.0 world with a script: a floor, and whatever else is asked. `tone="none"` declares a look of the world's own
 * (the plain default lighting); without hints the world has the default look.
 */
const world = (opts: { ownLook?: boolean; profiles?: string[]; extra?: string } = {}): string => {
  const profiles = [...(opts.profiles ?? []), ...(opts.ownLook ? ['client-hints'] : [])];
  return `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>t</title><script src="world.js"/>${profiles.map((p) => `<profile>${p}</profile>`).join('')}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/></entry-point>
    <primitive tag="floor" shape="plane" color="#808080"><transform><scale x="40" y="1" z="40"/></transform></primitive>
    ${opts.extra ?? ''}
    ${opts.ownLook ? '<hints:hints><hints:view tone="none"/></hints:hints>' : ''}
  </environment>
</veml>`;
};

const serve = (doc: string, files: Record<string, ArrayBuffer> = {}): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [name, body] of Object.entries(files)) {
      if (url.endsWith(name)) return new Response(body, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
    }
    if (url.endsWith('world.js')) return new Response('/* the fake sandbox runs the script */', { status: 200 });
    return new Response(doc, { status: 200, headers: { 'content-type': 'application/xml' } });
  }) as unknown as typeof fetch;

/** A script's directional light, as `LightEntity.Create` then `SetLightType(Directional)` make one. */
const makeSun = (api: EntityApiHost): string => {
  const id = api.createEntity({ kind: 'light', tag: 'sun' });
  api.lightSetType(id, 'directional');
  api.lightSetProperties(id, { intensity: 2 });
  api.setVisibility(id, true);
  return id;
};

const makeCraft = (api: EntityApiHost): string => {
  const id = api.createEntity({ kind: 'cubemesh', tag: 'craft', position: { x: 0, y: 1, z: 0 } });
  api.setVisibility(id, true);
  return id;
};

const lightNames = (scene: Scene): string[] => scene.lights.map((l) => l.name).sort();
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Renders until the craft's share of the sun is drawn, and answers the copy that draws it. */
async function sunlightCopy(scene: Scene): Promise<DirectionalLight> {
  let copy: DirectionalLight | undefined;
  await vi.waitFor(() => {
    scene.render();
    copy = scene.lights.find((l) => l.name.startsWith('sunlight:')) as DirectionalLight | undefined;
    expect(copy).toBeDefined();
  });
  scene.render();
  return copy!;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a light a script makes as the world loads counts as the world’s own at load', () => {
  for (const ownLook of [true, false]) {
    it(`1 — ${ownLook ? 'a look of its own' : 'the default look'}: the default lighting goes, and SetSunlight dims the script’s sun`, async () => {
      let craft = '';
      const fake = fakeSandbox({
        start: (api) => {
          makeSun(api);
          craft = makeCraft(api);
        },
      });
      vi.stubGlobal('fetch', serve(world({ ownLook })));
      const session = makeSession(fake.loader);
      await session.loadWorld(URL_);
      session.tickScripts(16);
      await flush();
      const scene = session.active().scene;
      expect(lightNames(scene)).toEqual(['light:sun']);
      expect(session.state().background?.defaultLightingProfileApplied).toBe(false);

      expect(fake.api().entitySetSunlight!(craft, 0.5)).toBe(true);
      const copy = await sunlightCopy(scene);
      const sun = scene.getLightByName('light:sun') as DirectionalLight;
      expect(copy.intensity).toBeCloseTo(sun.intensity * 0.5, 6);
      expect(copy.direction.equals(sun.direction)).toBe(true);
      const craftMesh = scene.meshes.find((m) => m.name.includes('craft'))!;
      expect(sun.excludedMeshes).toContain(craftMesh);
      session.dispose();
    });
  }

  it('2 — a light made on the first tick, where on-load handlers run, counts the same', async () => {
    const fake = fakeSandbox({ onLoad: (api) => void makeSun(api) });
    vi.stubGlobal('fetch', serve(world({ ownLook: true })));
    const session = makeSession(fake.loader);
    await session.loadWorld(URL_);
    session.tickScripts(16);
    await flush();
    const scene = session.active().scene;
    expect(lightNames(scene)).toEqual(['light:sun']);
    session.dispose();
  });
});

describe('a light a script makes after load leaves the default lighting standing', () => {
  it('3 — the default lighting stays, and SetSunlight dims the world’s own sun, not the default key', async () => {
    const fake = fakeSandbox({});
    vi.stubGlobal('fetch', serve(world({ ownLook: true })));
    const session = makeSession(fake.loader);
    await session.loadWorld(URL_);
    session.tickScripts(16);
    await flush();
    const scene = session.active().scene;
    expect(lightNames(scene)).toEqual([DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME].sort());

    // After the first frame: a late light, by the lighting profile's rule.
    const api = fake.api();
    makeSun(api);
    const craft = makeCraft(api);
    await flush();
    expect(lightNames(scene)).toEqual([DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME, 'light:sun'].sort());

    expect(api.entitySetSunlight!(craft, 0.25)).toBe(true);
    const copy = await sunlightCopy(scene);
    const sun = scene.getLightByName('light:sun') as DirectionalLight;
    const key = scene.getLightByName(DEFAULT_KEY_NAME) as DirectionalLight;
    expect(copy.intensity).toBeCloseTo(sun.intensity * 0.25, 6);
    expect(copy.direction.equals(sun.direction)).toBe(true);
    const craftMesh = scene.meshes.find((m) => m.name.includes('craft'))!;
    expect(sun.excludedMeshes).toContain(craftMesh);
    expect(key.excludedMeshes).not.toContain(craftMesh);
    session.dispose();
  });
});

describe('worlds the fix must leave alone', () => {
  it('4 — a model’s own sun: that light alone, as it was', async () => {
    const fake = fakeSandbox({});
    vi.stubGlobal(
      'fetch',
      serve(world({ profiles: ['lighting'], extra: '<asset tag="lit" src="lit.glb"/>' }), {
        'lit.glb': glbWithLight({ type: 'directional', name: 'Sun', color: [1, 0.9, 0.8], intensity: 683 }),
      }),
    );
    const session = makeSession(fake.loader);
    await session.loadWorld(URL_);
    session.tickScripts(16);
    await flush();
    const scene = session.active().scene;
    expect(lightNames(scene)).toEqual(['Sun']);
    const sun = scene.getLightByName('Sun') as DirectionalLight;
    // Recorded from the shell before script lights were counted at load: any change to this light is a regression.
    expect({ intensity: sun.intensity, diffuse: sun.diffuse.asArray(), direction: sun.direction.asArray(), enabled: sun.isEnabled() }).toMatchInlineSnapshot(`
      {
        "diffuse": [
          1,
          0.9,
          0.8,
        ],
        "direction": [
          0,
          0,
          -1,
        ],
        "enabled": true,
        "intensity": 1,
      }
    `);
    expect(session.state().background?.defaultLightingProfileApplied).toBe(false);
    session.dispose();
  });

  for (const ownLook of [true, false]) {
    it(`5 — no lights and a script that makes none (${ownLook ? 'a look of its own' : 'the default look'}): the default lighting stays`, async () => {
      const fake = fakeSandbox({ start: (api) => void makeCraft(api) });
      vi.stubGlobal('fetch', serve(world({ ownLook })));
      const session = makeSession(fake.loader);
      await session.loadWorld(URL_);
      session.tickScripts(16);
      await flush();
      const scene = session.active().scene;
      expect(lightNames(scene)).toEqual([DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME].sort());
      expect(session.state().background?.defaultLightingProfileApplied).toBe(true);
      session.dispose();
    });
  }
});
