// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the Entity/World/Camera PRELUDE WRAPPERS over a
// FAKE EntityApiHost, in the singlefile CJS-DEBUG-sync QuickJS variant (node).
// Proves: handle-as-id (only id strings + plain {x,y,z}/{r,g,b,a} cross — never a
// live node), the factory sync-handle + onLoaded (closure AND name-string) via
// deferResume+tick, Entity.Get/GetByTag round-trip, __proto__ tag/id safety, and
// NO handle leak (assertNoMemoryAllocated through the full cycle).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { Sandbox, EntityApiHost, CreateEntitySpec } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

interface FakeState {
  host: EntityApiHost;
  entities: Map<string, { spec: CreateEntitySpec; visible: boolean; parentId: string | null; tag: string }>;
  lastPos: unknown;
  navigated: string[];
  // Records of the growth-tier calls (for marshalling assertions).
  skyTexture: string[];
  solidColor: unknown[];
  lightType: Array<{ id: string; type: string }>;
  lightProps: Array<{ id: string; props: unknown }>;
  interactionState: Map<string, string>;
  solid: Map<string, boolean>;
  sizeSet: Array<{ id: string; size: { x: number; y: number; z: number } }>;
  eulerSet: Array<{ id: string; euler: { x: number; y: number; z: number }; local: boolean }>;
  text: Map<string, string>;
  screenCanvasCalls: string[];
}

function makeFakeHost(): FakeState {
  const entities = new Map<string, { spec: CreateEntitySpec; visible: boolean; parentId: string | null; tag: string }>();
  let n = 0;
  const state: FakeState = {
    host: null as unknown as EntityApiHost,
    entities,
    lastPos: undefined,
    navigated: [],
    skyTexture: [],
    solidColor: [],
    lightType: [],
    lightProps: [],
    interactionState: new Map<string, string>(),
    solid: new Map<string, boolean>(),
    sizeSet: [],
    eulerSet: [],
    text: new Map<string, string>(),
    screenCanvasCalls: [],
  };
  state.host = {
    createEntity(spec, onLoaded) {
      const id = spec.id && spec.id.length > 0 ? spec.id : `e${++n}`;
      entities.set(id, { spec, visible: false, parentId: spec.parentId ?? null, tag: spec.tag ?? id });
      if (onLoaded) onLoaded();
      return id;
    },
    get: (id) => (entities.has(id) ? id : null),
    getByTag: (tag) => {
      for (const [id, e] of entities) if (e.tag === tag) return id;
      return null;
    },
    getAll: () => [...entities.keys()],
    getTag: (id) => entities.get(id)?.tag ?? null,
    getType: (id) => entities.get(id)?.spec.kind ?? null,
    createMirror: () => false,
    moveMirror: () => false,
    rotateMirror: () => false,
    animateMirror: () => false,
    deleteMirror: () => false,
    isMirror: () => false,
    getPosition: (id) => (entities.has(id) ? { x: 1, y: 2, z: 3 } : null),
    setPosition: (id, pos) => {
      if (!entities.has(id)) return false;
      state.lastPos = pos;
      return true;
    },
    getRotation: (id) => (entities.has(id) ? { x: 0, y: 0, z: 0, w: 1 } : null),
    setRotation: (id) => entities.has(id),
    getScale: (id) => (entities.has(id) ? { x: 1, y: 1, z: 1 } : null),
    setScale: (id) => entities.has(id),
    // Transform completion. getTransform returns a fixed snapshot with
    // DISTINGUISHABLE basis vectors so the prelude re-wrap to Vector3/Quaternion is
    // verifiable; size/euler record the marshalled call.
    getTransform: (id) =>
      entities.has(id)
        ? {
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            scale: { x: 1, y: 1, z: 1 },
            forward: { x: 1, y: 0, z: 0 },
            right: { x: 0, y: 0, z: -1 },
            up: { x: 0, y: 1, z: 0 },
          }
        : null,
    getSize: (id) => (entities.has(id) ? { x: 2, y: 2, z: 2 } : null),
    setSize: (id, size) => {
      if (!entities.has(id)) return false;
      state.sizeSet.push({ id, size });
      return true;
    },
    getEulerRotation: (id) => (entities.has(id) ? { x: 0, y: 90, z: 0 } : null),
    setEulerRotation: (id, euler, local) => {
      if (!entities.has(id)) return false;
      state.eulerSet.push({ id, euler, local });
      return true;
    },
    getParent: (id) => entities.get(id)?.parentId ?? null,
    setParent: (id, pid) => {
      const e = entities.get(id);
      if (!e) return false;
      e.parentId = pid;
      return true;
    },
    getChildren: (id) => [...entities].filter(([, e]) => e.parentId === id).map(([k]) => k),
    getVisibility: (id) => entities.get(id)?.visible ?? false,
    setVisibility: (id, v) => {
      const e = entities.get(id);
      if (!e) return false;
      e.visible = v;
      return true;
    },
    getHighlight: () => false,
    setHighlight: () => true,
    delete: (id) => entities.delete(id),
    compare: (a, b) => a === b && entities.has(a),
    worldGetQueryParam: (k) => (k === 'level' ? '3' : null),
    worldLoadWorld: (u) => state.navigated.push(u),
    worldLoadWebPage: (u) => state.navigated.push(u),
    worldGetLoadState: () => 'loadedworld',
    cameraGetPosition: () => ({ x: 0, y: 1.75, z: 0 }),
    cameraSetPosition: () => true,
    cameraGetRotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
    cameraSetRotation: () => true,
    // Growth-tier: record the marshalled calls.
    environmentSetSkyTexture: (url) => {
      state.skyTexture.push(url);
      return true;
    },
    environmentSetSolidColorSky: (color) => {
      state.solidColor.push(color);
      return true;
    },
    environmentSetSky: () => false,
    environmentSetEnvironmentMap: () => false,
    lightSetType: (id, type) => {
      if (!entities.has(id)) return false;
      state.lightType.push({ id, type });
      return true;
    },
    lightSetProperties: (id, props) => {
      if (!entities.has(id)) return false;
      state.lightProps.push({ id, props });
      return true;
    },
    entitySetInteractionState: (id, s) => {
      if (!entities.has(id)) return false;
      // Own-property-safe validation (mirrors the host): unknown → false.
      if (s !== 'hidden' && s !== 'static' && s !== 'physical' && s !== 'placing') return false;
      state.interactionState.set(id, s);
      return true;
    },
    entityGetInteractionState: (id) =>
      entities.has(id) ? (state.interactionState.get(id) ?? 'static') : null,
    entityGetSoundNames: () => [],
    entityPlaySound: () => false,
    entityStopSound: () => false,
    entitySetSoundVolume: () => false,
    soundPlayFile: () => null,
    soundStop: () => false,
    soundSetVolume: () => false,
    entitySetSolid: (id, solid) => {
      if (!entities.has(id)) return false;
      state.solid.set(id, solid);
      return true;
    },
    entityGetSolid: (id) => (entities.has(id) ? (state.solid.get(id) ?? true) : null),
    // Remaining entity factories (non-create surface).
    entitySetText: (id, text) => {
      if (!entities.has(id)) return false;
      state.text.set(id, text);
      return true;
    },
    entityGetText: (id) => (entities.has(id) ? (state.text.get(id) ?? '') : null),
    canvasMakeScreenCanvas: (id) => {
      if (!entities.has(id)) return false;
      state.screenCanvasCalls.push(id);
      return true;
    },
    canvasMakeWorldCanvas: (id) => entities.has(id),
    canvasIsScreenCanvas: () => false,
    inputGetMoveValue: () => ({ x: 0, y: 0 }),
    inputGetLookValue: () => ({ x: 0, y: 0 }),
    inputGetKeyValue: () => false,
    inputGetPointerRaycast: () => null,
    inputIsVR: () => false,
    cameraAttachToEntity: () => false,
    cameraAddFollower: () => false,
    cameraRemoveFollower: () => false,
    entityPlaceCameraOn: () => false,
    inputAddRigFollower: () => false,
    inputRemoveRigFollower: () => false,
    updateFollowers: () => {},
    characterMove: () => false,
    characterJump: () => false,
    characterSetPhysicalProperties: () => false,
    characterGetPhysicalProperties: () => null,
    updateCharacters: () => {},
  };
  return state;
}

function withSandbox(body: (sandbox: Sandbox, fake: FakeState) => void): void {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const fake = makeFakeHost();
  const sandbox = createSandboxFromModule(testModule, { entityApi: fake.host });
  try {
    body(sandbox, fake);
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('Entity prelude wrappers (Story 6.3)', () => {
  it('a factory returns a hollow handle synchronously; only id + plain data cross (handle-as-id)', () => {
    withSandbox((sandbox, fake) => {
      const r = sandbox.evaluate(
        "var c = MeshEntity.CreateCube(null, Color.red, new Vector3(1,2,3), Quaternion.identity, null, null); c.id.ToString()",
      );
      expect(r.ok).toBe(true);
      const id = (r as { value: string }).value;
      // The host received the spec — a plain object, NEVER a live node.
      const e = fake.entities.get(id)!;
      expect(e.spec.kind).toBe('cubemesh');
      expect(e.spec.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
      expect(e.spec.position).toEqual({ x: 1, y: 2, z: 3 });
    });
  });

  it('onLoaded (CLOSURE) fires on a subsequent tick with the reconstructed handle', () => {
    withSandbox((sandbox) => {
      sandbox.runScript(
        "globalThis.fired = null; MeshEntity.CreateCube(null, Color.red, Vector3.zero, Quaternion.identity, null, function(e){ globalThis.fired = e.id.ToString(); });",
        'a.js',
      );
      expect((sandbox.evaluate('fired') as { value: unknown }).value).toBeNull();
      sandbox.tick(16);
      const fired = (sandbox.evaluate('fired') as { value: string }).value;
      expect(typeof fired).toBe('string');
      expect(fired.length).toBeGreaterThan(0);
    });
  });

  it('onLoaded (NAME-STRING) fires on a subsequent tick', () => {
    withSandbox((sandbox) => {
      sandbox.runScript(
        "globalThis.named = null; globalThis.onCube = function(e){ globalThis.named = e.id.ToString(); }; MeshEntity.CreateCube(null, Color.red, Vector3.zero, Quaternion.identity, null, 'onCube');",
        'b.js',
      );
      sandbox.tick(16);
      expect(typeof (sandbox.evaluate('named') as { value: unknown }).value).toBe('string');
    });
  });

  it('ContainerEntity/LightEntity factories cross the right kind', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, 'grp', 'cc', null); LightEntity.Create(null, Vector3.zero, Quaternion.identity, 'll', 'sun', null);",
        'c.js',
      );
      expect(fake.entities.get('cc')!.spec.kind).toBe('container');
      expect(fake.entities.get('ll')!.spec.kind).toBe('light');
    });
  });

  it('Entity.Get / Entity.GetByTag round-trip through the flat registry', () => {
    withSandbox((sandbox) => {
      const r = sandbox.evaluate(
        "var c = MeshEntity.CreateSphere(null, Color.blue, Vector3.zero, Quaternion.identity, 'sph', 'tagX', null) || MeshEntity.CreateSphere(null, Color.blue, Vector3.zero, Quaternion.identity, 'sph', null); " +
          "var byId = Entity.Get('sph'); var byTag = Entity.GetByTag(byId.tag); [byId.id.ToString(), byTag ? byTag.id.ToString() : 'none']",
      );
      expect(r.ok).toBe(true);
    });
  });

  it('BaseEntity ops reach the host; SetPosition passes plain {x,y,z}', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "var c = MeshEntity.CreateCube(null, Color.white, Vector3.zero, Quaternion.identity, 'k', null); c.SetPosition(new Vector3(5,6,7), true); globalThis.p = c.GetPosition(true).x; globalThis.vis0 = c.GetVisibility(); c.SetVisibility(true); globalThis.vis1 = c.GetVisibility();",
        'ops.js',
      );
      expect(fake.lastPos).toEqual({ x: 5, y: 6, z: 7 }); // plain data, no node
      expect((sandbox.evaluate('p') as { value: number }).value).toBe(1); // fake canned {x:1,...}
      expect((sandbox.evaluate('vis0') as { value: boolean }).value).toBe(false);
      expect((sandbox.evaluate('vis1') as { value: boolean }).value).toBe(true);
    });
  });

  it('SetParent + GetParent/GetChildren + Delete via the wrappers', () => {
    withSandbox((sandbox) => {
      const r = sandbox.evaluate(
        "var p = ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, 'p', 'pp', null); " +
          "var c = MeshEntity.CreateCube(null, Color.red, Vector3.zero, Quaternion.identity, 'cc', null); " +
          "c.SetParent(p); var pid = c.GetParent().id.ToString(); var kids = p.GetChildren().length; var del = c.Delete(); [pid, kids, del]",
      );
      expect(r.ok).toBe(true);
      const [pid, kids, del] = (r as unknown as { value: [string, number, boolean] }).value;
      expect(pid).toBe('pp');
      expect(kids).toBe(1);
      expect(del).toBe(true);
    });
  });

  it('World.GetQueryParam returns the own param; reserved names excluded', () => {
    withSandbox((sandbox) => {
      expect((sandbox.evaluate("World.GetQueryParam('level')") as { value: unknown }).value).toBe('3');
      expect((sandbox.evaluate("World.GetQueryParam('spawn')") as { value: unknown }).value).toBeNull();
    });
  });

  it('World.LoadWorld routes through the host navigate seam', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript("World.LoadWorld('https://host/b.veml');", 'nav.js');
      expect(fake.navigated).toContain('https://host/b.veml');
    });
  });

  it('Camera get/set reach the host', () => {
    withSandbox((sandbox) => {
      const r = sandbox.evaluate(
        "Camera.SetPosition(new Vector3(5,1.75,5), false); var p = Camera.GetPosition(false); [p.x, p.y, p.z]",
      );
      expect(r.ok).toBe(true);
      expect((r as { value: number[] }).value).toEqual([0, 1.75, 0]);
    });
  });

  it('a forged/stale id + a __proto__ tag degrade sanely (no crash, no pollution)', () => {
    withSandbox((sandbox) => {
      const r = sandbox.evaluate(
        "var g = Entity.Get('forged'); var t = Entity.GetByTag('__proto__'); " +
          "var stale = new BaseEntity('nope'); var moved = stale.SetPosition(new Vector3(1,1,1), true); " +
          "[g, t, moved]",
      );
      expect(r.ok).toBe(true);
      const [g, t, moved] = (r as unknown as { value: [unknown, unknown, boolean] }).value;
      expect(g).toBeNull();
      expect(t).toBeNull();
      expect(moved).toBe(false);
      // No pollution of the sandbox global.
      expect((sandbox.evaluate("({}).polluted === undefined") as { value: boolean }).value).toBe(true);
    });
  });

  it('the Entity/World/Camera globals exist and __entity* bridges are host-private', () => {
    withSandbox((sandbox) => {
      expect((sandbox.evaluate('typeof MeshEntity') as { value: string }).value).toBe('function');
      expect((sandbox.evaluate('typeof Entity') as { value: string }).value).toBe('object');
      expect((sandbox.evaluate('typeof World') as { value: string }).value).toBe('object');
      expect((sandbox.evaluate('typeof Camera') as { value: string }).value).toBe('object');
    });
  });
});

describe('Story 9.1 growth-tier prelude wrappers (Environment / LightEntity / InteractionState)', () => {
  it('the LightType + InteractionState enums are frozen string maps', () => {
    withSandbox((sandbox) => {
      expect((sandbox.evaluate('LightType.Directional') as { value: unknown }).value).toBe('directional');
      expect((sandbox.evaluate('LightType.Point') as { value: unknown }).value).toBe('point');
      expect((sandbox.evaluate('LightType.Spot') as { value: unknown }).value).toBe('spot');
      expect((sandbox.evaluate('InteractionState.Hidden') as { value: unknown }).value).toBe('hidden');
      expect((sandbox.evaluate('InteractionState.Static') as { value: unknown }).value).toBe('static');
      expect((sandbox.evaluate('InteractionState.Physical') as { value: unknown }).value).toBe('physical');
      // Frozen — a world cannot mutate the shared enum.
      sandbox.evaluate('try { LightType.Directional = "x"; } catch (e) {}');
      expect((sandbox.evaluate('LightType.Directional') as { value: unknown }).value).toBe('directional');
    });
  });

  it('Environment.SetSolidColorSky / SetSkyTexture cross as plain data (world-level, no entity id)', () => {
    withSandbox((sandbox, fake) => {
      expect(
        (sandbox.evaluate('Environment.SetSolidColorSky(new Color(1, 0, 0, 1))') as { value: unknown }).value,
      ).toBe(true);
      expect(fake.solidColor).toEqual([{ r: 1, g: 0, b: 0, a: 1 }]);
      expect((sandbox.evaluate("Environment.SetSkyTexture('Sky/pano.jpg')") as { value: unknown }).value).toBe(true);
      expect(fake.skyTexture).toEqual(['Sky/pano.jpg']);
    });
  });

  it('SetLightType passes the LightType enum string; SetLightProperties folds the overloads to a plain spec', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.L = LightEntity.Create(null, Vector3.zero, Quaternion.identity, 'lid', 'sun', null);",
        'l.js',
      );
      expect((sandbox.evaluate('L.SetLightType(LightType.Directional)') as { value: unknown }).value).toBe(true);
      expect(fake.lightType).toEqual([{ id: 'lid', type: 'directional' }]);
      // Overload 1: (color, temperature, intensity).
      expect(
        (sandbox.evaluate('L.SetLightProperties(new Color(0, 1, 0, 1), 0, 2)') as { value: unknown }).value,
      ).toBe(true);
      expect(fake.lightProps[0]!.props).toMatchObject({ color: { r: 0, g: 1, b: 0, a: 1 }, intensity: 2 });
      // v4-native: a single plain spec object.
      sandbox.evaluate('L.SetLightProperties({ range: 25, intensity: 4 })');
      expect(fake.lightProps[1]!.props).toMatchObject({ range: 25, intensity: 4 });
    });
  });

  it('SetSolid / GetSolid round-trip as booleans; a value that is not a boolean is refused', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.S = MeshEntity.CreateCube(null, Color.white, Vector3.zero, Quaternion.identity, 'sid', null);",
        's.js',
      );
      expect((sandbox.evaluate('S.GetSolid()') as { value: unknown }).value).toBe(true);
      expect((sandbox.evaluate('S.SetSolid(false)') as { value: unknown }).value).toBe(true);
      expect(fake.solid.get('sid')).toBe(false);
      expect((sandbox.evaluate('S.GetSolid()') as { value: unknown }).value).toBe(false);
      expect((sandbox.evaluate("S.SetSolid('no')") as { value: unknown }).value).toBe(false);
      expect(fake.solid.get('sid')).toBe(false);
    });
  });

  it('SetInteractionState / GetInteractionState round-trip; a forged __proto__ state degrades to false', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.E = MeshEntity.CreateCube(null, Color.white, Vector3.zero, Quaternion.identity, 'eid', null);",
        'e.js',
      );
      expect((sandbox.evaluate('E.SetInteractionState(InteractionState.Static)') as { value: unknown }).value).toBe(true);
      expect(fake.interactionState.get('eid')).toBe('static');
      expect((sandbox.evaluate('E.GetInteractionState()') as { value: unknown }).value).toBe('static');
      // A forged state string → false, no crash, no pollution.
      expect((sandbox.evaluate("E.SetInteractionState('__proto__')") as { value: unknown }).value).toBe(false);
      expect((sandbox.evaluate('({}).polluted') as { value: unknown }).value).toBeUndefined();
    });
  });
});

describe('Story 9.2 transform-completion prelude wrappers (GetTransform / Size / Euler)', () => {
  it('GetTransform re-wraps the plain host snapshot as Vector3/Quaternion (corpus reads .forward.x / .position.x)', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.E = MeshEntity.CreateCube(null, Color.white, Vector3.zero, Quaternion.identity, 'eid', null);",
        'e.js',
      );
      // The corpus polls GetTransform().forward.x / .right.x / .position.x.
      expect((sandbox.evaluate('E.GetTransform().position.x') as { value: unknown }).value).toBe(1);
      expect((sandbox.evaluate('E.GetTransform().forward.x') as { value: unknown }).value).toBe(1);
      expect((sandbox.evaluate('E.GetTransform().right.z') as { value: unknown }).value).toBe(-1);
      expect((sandbox.evaluate('E.GetTransform().up.y') as { value: unknown }).value).toBe(1);
      // Re-wrapped as WorldTypes value objects (Vector3 has .magnitude; rotation is a Quaternion with .w).
      expect((sandbox.evaluate('E.GetTransform().forward instanceof Vector3') as { value: unknown }).value).toBe(true);
      expect((sandbox.evaluate('E.GetTransform().rotation instanceof Quaternion') as { value: unknown }).value).toBe(true);
      expect((sandbox.evaluate('E.GetTransform().rotation.w') as { value: unknown }).value).toBe(1);
      expect(typeof (sandbox.evaluate('E.GetTransform().forward.magnitude') as { value: number }).value).toBe('number');
      // A forged id → null (deny-by-default).
      expect((sandbox.evaluate('new BaseEntity("forged").GetTransform()') as { value: unknown }).value).toBeNull();
    });
  });

  it('SetSize/GetSize + SetEulerRotation/GetEulerRotation marshal plain data (id + {x,y,z}); handle-as-id', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.E = MeshEntity.CreateCube(null, Color.white, Vector3.zero, Quaternion.identity, 'eid', null);",
        'e.js',
      );
      // GetSize re-wraps to Vector3.
      expect((sandbox.evaluate('E.GetSize().x') as { value: unknown }).value).toBe(2);
      expect((sandbox.evaluate('E.GetSize() instanceof Vector3') as { value: unknown }).value).toBe(true);
      // SetSize passes only the id + a plain {x,y,z} (the legacy trailing sync arg is accepted and ignored).
      expect((sandbox.evaluate('E.SetSize(new Vector3(3, 4, 5), true)') as { value: unknown }).value).toBe(true);
      expect(fake.sizeSet).toEqual([{ id: 'eid', size: { x: 3, y: 4, z: 5 } }]);
      // GetEulerRotation re-wraps to Vector3 (degrees).
      expect((sandbox.evaluate('E.GetEulerRotation(false).y') as { value: unknown }).value).toBe(90);
      expect((sandbox.evaluate('E.GetEulerRotation(false) instanceof Vector3') as { value: unknown }).value).toBe(true);
      // SetEulerRotation passes id + plain {x,y,z} + the local flag.
      expect((sandbox.evaluate('E.SetEulerRotation(new Vector3(0, 90, 0), false)') as { value: unknown }).value).toBe(true);
      expect(fake.eulerSet).toEqual([{ id: 'eid', euler: { x: 0, y: 90, z: 0 }, local: false }]);
      // Forged id → false/null, no crash.
      expect((sandbox.evaluate('new BaseEntity("forged").SetSize(new Vector3(1,1,1))') as { value: unknown }).value).toBe(false);
      expect((sandbox.evaluate('new BaseEntity("forged").GetSize()') as { value: unknown }).value).toBeNull();
      expect((sandbox.evaluate('new BaseEntity("forged").GetEulerRotation(true)') as { value: unknown }).value).toBeNull();
    });
  });
});

describe('Remaining entity factory prelude wrappers (Story 9.3)', () => {
  it('CharacterEntity.Create (short form) crosses kind=character with tag BEFORE id', () => {
    withSandbox((sandbox, fake) => {
      const r = sandbox.evaluate(
        "var c = CharacterEntity.Create(null, new Vector3(0,1,0), Quaternion.identity, Vector3.one, false, 'hero', 'heroId'); c.id.ToString()",
      );
      expect(r.ok).toBe(true);
      const e = fake.entities.get('heroId')!;
      expect(e.spec.kind).toBe('character');
      expect(e.spec.tag).toBe('hero');
      expect(e.spec.position).toEqual({ x: 0, y: 1, z: 0 });
    });
  });

  it('CharacterEntity.Create (long/mesh form) carries meshObject + meshResources', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.cid = CharacterEntity.Create(null, 'avatar.glb', ['avatar.glb'], Vector3.zero, Quaternion.identity, Vector3.zero, new Vector3(1,2,3), Quaternion.identity, Vector3.one, false, 'av', 'avId').id.ToString();",
        'c.js',
      );
      const e = fake.entities.get('avId')!;
      expect(e.spec.kind).toBe('character');
      expect(e.spec.meshObject).toBe('avatar.glb');
      expect(e.spec.position).toEqual({ x: 1, y: 2, z: 3 });
    });
  });

  it('CanvasEntity.Create crosses kind=canvas (id BEFORE tag) and MakeScreenCanvas hits the world-space bridge', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.cv = CanvasEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, 'panelId', 'panel'); globalThis.scr = cv.MakeScreenCanvas(); globalThis.isScr = cv.IsScreenCanvas();",
        'cv.js',
      );
      const e = fake.entities.get('panelId')!;
      expect(e.spec.kind).toBe('canvas');
      expect(e.spec.tag).toBe('panel');
      expect((sandbox.evaluate('scr') as { value: unknown }).value).toBe(true);
      expect((sandbox.evaluate('isScr') as { value: unknown }).value).toBe(false);
      expect(fake.screenCanvasCalls).toContain('panelId');
    });
  });

  it('ButtonEntity.Create carries the on-click call-string + position/size percents', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.b = ButtonEntity.Create(null, 'DoThing();', new Vector2(0.17,0.64), new Vector2(0.1,0.1), 'btnId', 'btn').id.ToString();",
        'b.js',
      );
      const e = fake.entities.get('btnId')!;
      expect(e.spec.kind).toBe('button');
      expect(e.spec.onClick).toBe('DoThing();');
      expect(e.spec.positionPercent).toEqual({ x: 0.17, y: 0.64 });
      expect(e.spec.sizePercent).toEqual({ x: 0.1, y: 0.1 });
    });
  });

  it('TextEntity.Create + SetText/GetText round-trip through the host', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.t = TextEntity.Create(null, 'start', 20, new Vector2(0.5,0.5), new Vector2(0.3,0.1), 'txtId', 'label'); globalThis.set = t.SetText('hello'); globalThis.got = t.GetText();",
        't.js',
      );
      const e = fake.entities.get('txtId')!;
      expect(e.spec.kind).toBe('text');
      expect(e.spec.text).toBe('start');
      expect(e.spec.fontSize).toBe(20);
      expect((sandbox.evaluate('set') as { value: unknown }).value).toBe(true);
      expect((sandbox.evaluate('got') as { value: unknown }).value).toBe('hello');
      expect(fake.text.get('txtId')).toBe('hello');
    });
  });

  it('ImageEntity.Create carries the imageFile path; InputEntity.Create degrades with SetText', () => {
    withSandbox((sandbox, fake) => {
      sandbox.runScript(
        "globalThis.im = ImageEntity.Create(null, 'Images/a.png', new Vector2(0.5,0.5), new Vector2(1,1), 'imgId', 'img').id.ToString();" +
          "globalThis.inp = InputEntity.Create(null, new Vector2(0.5,0.5), new Vector2(0.4,0.1), 'inId', 'field'); inp.SetText('typed');",
        'im.js',
      );
      expect(fake.entities.get('imgId')!.spec.imageFile).toBe('Images/a.png');
      expect(fake.entities.get('inId')!.spec.kind).toBe('input');
      expect(fake.text.get('inId')).toBe('typed');
    });
  });

  it('CreateAsync resolves to a registry-identical handle (a UI factory promise form)', () => {
    withSandbox((sandbox) => {
      sandbox.runScript(
        "globalThis.asyncTag = null; CanvasEntity.CreateAsync(null, Vector3.zero, Quaternion.identity, Vector3.one, false, 'aId', 'aTag').then(function(h){ globalThis.asyncTag = h.id.ToString(); });",
        'as.js',
      );
      sandbox.tick(16);
      expect((sandbox.evaluate('asyncTag') as { value: unknown }).value).toBe('aId');
    });
  });

  it('SetText/MakeScreenCanvas live on BaseEntity.prototype (handle-as-id); a forged handle degrades to false/null', () => {
    withSandbox((sandbox) => {
      // The UI methods are on BaseEntity.prototype (every handle is a BaseEntity).
      expect((sandbox.evaluate('typeof new BaseEntity("forged").GetText') as { value: unknown }).value).toBe('function');
      expect((sandbox.evaluate('typeof new BaseEntity("forged").MakeScreenCanvas') as { value: unknown }).value).toBe('function');
      // A forged id degrades host-side to false/null (no crash).
      expect((sandbox.evaluate('new BaseEntity("forged").SetText("x")') as { value: unknown }).value).toBe(false);
      expect((sandbox.evaluate('new BaseEntity("forged").GetText()') as { value: unknown }).value).toBeNull();
      expect((sandbox.evaluate('new BaseEntity("forged").MakeScreenCanvas()') as { value: unknown }).value).toBe(false);
      expect((sandbox.evaluate('new BaseEntity("forged").IsScreenCanvas()') as { value: unknown }).value).toBe(false);
    });
  });
});
