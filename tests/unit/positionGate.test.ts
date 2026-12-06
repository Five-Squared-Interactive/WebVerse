// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where the visitor stands is theirs to give (VEML 4.0 §9 position-reporting).
 * Until they allow it, no script call may hand a world the visitor's position,
 * by any route:
 *
 *  1  The pointer raycast is null, and no ray is cast: what is under the
 *     crosshair, frame by frame, says where the visitor looks and, with the
 *     world's own geometry, where they stand. A deliberate press still names
 *     what it landed on (worldSessionConsent.test.ts).
 *  2  An entity cannot be made to ride the camera or the visitor's feet.
 *  3  Camera.GetPosition is null, as before.
 *  4  Each refused call says so once.
 *  5  Allowed, every one of them works as it does without a gate.
 *  6  Every method of the real script host is classified as revealing the
 *     visitor's position or not, so a new one cannot pass the gate unseen.
 *  7  A script reading a refused raycast sees null, as it does for a miss.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, PointerRaycastHit } from '../../src/sandbox/sandboxTypes';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { gatedPosition, POSE_EXPOSURE } from '../../src/scene/positionGate';

const HIT: PointerRaycastHit = {
  entity: 'cube',
  hitPoint: { x: 1, y: 2, z: 3 },
  hitPointNormal: { x: 0, y: 0, z: -1 },
  origin: { x: 4, y: 5, z: 6 },
};

/** A host with every method, recording which were called; the position calls answer as an ungated host would. */
function recordingHost(answers: Partial<Record<keyof EntityApiHost, unknown>> = {}): { host: EntityApiHost; calls: string[] } {
  const calls: string[] = [];
  const defaults: Partial<Record<keyof EntityApiHost, unknown>> = {
    inputGetPointerRaycast: HIT,
    cameraGetPosition: { x: 4, y: 5, z: 6 },
    cameraAddFollower: true,
    inputAddRigFollower: true,
    ...answers,
  };
  const host = Object.fromEntries(
    Object.keys(POSE_EXPOSURE).map((name) => [
      name,
      (..._args: unknown[]) => {
        calls.push(name);
        const answer = defaults[name as keyof EntityApiHost];
        return answer === undefined ? null : structuredClone(answer);
      },
    ]),
  ) as unknown as EntityApiHost;
  return { host, calls };
}

function gateOf(): { gate: { granted: (c: string) => boolean }; allow: () => void } {
  let allowed = false;
  return {
    gate: { granted: (c) => allowed && c === 'position-reporting' },
    allow: () => {
      allowed = true;
    },
  };
}

describe('without position-reporting, no script call hands over where the visitor stands', () => {
  it('the raycast is null, and the host never casts it (1)', () => {
    const { host, calls } = recordingHost();
    const { gate } = gateOf();
    const gated = gatedPosition(host, gate, () => {})!;
    expect(gated.inputGetPointerRaycast()).toBeNull();
    expect(calls).not.toContain('inputGetPointerRaycast');
  });

  it('a miss is still null', () => {
    const { host } = recordingHost({ inputGetPointerRaycast: null });
    const gated = gatedPosition(host, gateOf().gate, () => {})!;
    expect(gated.inputGetPointerRaycast()).toBeNull();
  });

  it('no entity is made to ride the camera or the feet: false, and the host is never asked (2)', () => {
    const { host, calls } = recordingHost();
    const gated = gatedPosition(host, gateOf().gate, () => {})!;
    expect(gated.cameraAddFollower('cube')).toBe(false);
    expect(gated.inputAddRigFollower('cube')).toBe(false);
    expect(calls).not.toContain('cameraAddFollower');
    expect(calls).not.toContain('inputAddRigFollower');
  });

  it('Camera.GetPosition is null (3)', () => {
    const { host } = recordingHost();
    const gated = gatedPosition(host, gateOf().gate, () => {})!;
    expect(gated.cameraGetPosition(false)).toBeNull();
  });

  it('each refused call says so once, naming the call and the capability (4)', () => {
    const warned: string[] = [];
    const { host } = recordingHost();
    const gated = gatedPosition(host, gateOf().gate, (m) => warned.push(m))!;
    for (let i = 0; i < 3; i++) {
      gated.cameraGetPosition(false);
      gated.inputGetPointerRaycast();
      gated.cameraAddFollower('cube');
      gated.inputAddRigFollower('cube');
    }
    expect(warned).toHaveLength(4);
    for (const call of ['Camera.GetPosition', 'Input.GetPointerRaycast', 'Camera.AddCameraFollower', 'Input.AddRigFollower']) {
      expect(warned.filter((w) => w.includes(call) && w.includes('position-reporting'))).toHaveLength(1);
    }
  });
});

describe('allowed, the gate changes nothing (5)', () => {
  it('every gated call answers as the host does, once the visitor allows it', () => {
    const { host, calls } = recordingHost();
    const { gate, allow } = gateOf();
    const gated = gatedPosition(host, gate, () => {})!;
    allow();
    expect(gated.inputGetPointerRaycast()).toEqual(HIT);
    expect(gated.cameraGetPosition(false)).toEqual({ x: 4, y: 5, z: 6 });
    expect(gated.cameraAddFollower('cube')).toBe(true);
    expect(gated.inputAddRigFollower('cube')).toBe(true);
    expect(calls).toEqual(['inputGetPointerRaycast', 'cameraGetPosition', 'cameraAddFollower', 'inputAddRigFollower']);
  });
});

describe('every script-host method is classified (6)', () => {
  it('the real host has exactly the methods the classification names', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
    const controller = {} as unknown as FirstPersonController;
    const real = createScriptEntityApi({ scene, registry: createEntityRegistry(), camera, controller, worldUrl: 'https://host/w.veml' });
    expect(Object.keys(real).sort()).toEqual(Object.keys(POSE_EXPOSURE).sort());
    engine.dispose();
  });

  it('every method classed as revealing the position is replaced by the gate, and no other', () => {
    const { host } = recordingHost();
    const gated = gatedPosition(host, gateOf().gate, () => {})!;
    for (const [name, exposure] of Object.entries(POSE_EXPOSURE)) {
      const key = name as keyof EntityApiHost;
      if (exposure === 'gated') expect(gated[key], name).not.toBe(host[key]);
      else expect(gated[key], name).toBe(host[key]);
    }
    expect(Object.entries(POSE_EXPOSURE).filter(([, e]) => e === 'gated').map(([n]) => n).sort()).toEqual(
      ['cameraAddFollower', 'cameraGetPosition', 'inputAddRigFollower', 'inputGetPointerRaycast'],
    );
  });
});

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

describe('a script reading a refused raycast (7)', () => {
  it('sees null, as for a miss', () => {
    const testModule = new TestQuickJSWASMModule(baseModule);
    const { host } = recordingHost();
    const sandbox = createSandboxFromModule(testModule, { entityApi: gatedPosition(host, gateOf().gate, () => {}) });
    try {
      expect(sandbox.evaluate('Input.GetPointerRaycast() === null')).toEqual({ ok: true, value: true });
    } finally {
      sandbox.dispose();
    }
    testModule.disposeAll();
    testModule.assertNoMemoryAllocated();
  });
});
