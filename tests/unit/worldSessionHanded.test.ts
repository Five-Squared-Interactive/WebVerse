// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * StraightFour under a host reads its start document as the host handed it
 * over, and does not fetch it: the first load of that address takes it,
 * once. Any later load fetches as before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1"><metadata><title>Handed</title></metadata><environment></environment></veml>`;
const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a start document handed over by the host', () => {
  it('is read in place of a fetch, the first time its address is loaded, and only then', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (fetched.push(String(url)), new Response(WORLD, { status: 200 })));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
    const session = createWorldSession({
      engine,
      input,
      noWorld: { scene: noScene, camera, controller: createFirstPersonController(noScene, camera, input, Vector3.Zero(), () => []) },
      handedDocument: { url: '/handed.veml', finalUrl: '/moved/handed.veml', status: 200, contentType: 'application/xml', text: WORLD },
    });
    const first = await session.loadWorld('/handed.veml');
    expect(first.ok).toBe(true);
    expect(first.report.url).toBe('/moved/handed.veml');
    expect(fetched).toEqual([]);
    await session.loadWorld('/handed.veml');
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toMatch(/\/handed\.veml$/);
    engine.dispose();
  });
});
