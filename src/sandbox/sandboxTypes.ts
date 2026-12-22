// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Sandbox types. THE MAIN-BUNDLE FACE.
 *
 * This module is CODE-SPLIT-SAFE: it has ZERO QuickJS and ZERO Babylon
 * imports, so it lands in the main bundle without dragging the ~1 MB QuickJS
 * WASM stack with it. `worldSession.ts` imports ONLY these types + calls the
 * injected `SandboxLoader`; the QuickJS runtime lives EXCLUSIVELY in the
 * dynamic-`import()`-only `sandboxChunk.ts` (a scriptless world never fetches
 * the chunk).
 *
 * The design: the host↔sandbox boundary
 * passes ONLY serializable values (numbers/strings/booleans/plain
 * objects/arrays) — NEVER function references. Callbacks live in an in-sandbox
 * registry (`__cb.store/resume/release`) and cross the boundary as INTEGER
 * ids. There is no event loop in QuickJS: the host drives time via
 * `tick(deltaMs)` each frame, flushing deferred one-shot callbacks and firing
 * `setInterval`/`setTimeout` timers. A cooperative deadline time-boxes runaway
 * scripts (a hung script cannot hang the tab).
 *
 * The World API (WorldTypes / Entity / Camera / Environment / Logging / Time)
 * plugs in through the `expose(name, fn)` primitive + the callback convention;
 * the core itself is provable without it.
 */

// The mirror spec a sync session creates a remote visitor with (Babylon-free
// plain data); re-exported so the entity host and the session reference one shape.
import type { NetMirrorSpec } from '../net/mirrorBridge';
import type { GamepadReading, GamepadState } from '../input/gamepad';
import type { WorldSky } from '../scene/worldSky';
import type { EntityModel } from '../scene/modelNodes';
import type { WorldFiles, WorldFilesDeps } from '../files/worldFilesChunk';
export type { NetMirrorSpec } from '../net/mirrorBridge';

/**
 * A value that may cross the host↔sandbox boundary. Serializable ONLY —
 * numbers/strings/booleans/null + plain arrays/objects thereof. Function
 * references NEVER cross (callbacks ride the in-sandbox registry as integer
 * ids). `undefined` is normalized to `null` at the boundary.
 */
export type SerializableValue =
  | null
  | boolean
  | number
  | string
  | SerializableValue[]
  | { [key: string]: SerializableValue };

/**
 * A host function exposed INTO the sandbox. It receives only
 * dumped serializable arguments and returns a serializable value (or nothing).
 * A callback argument arrives as an INTEGER id (the in-sandbox registry key),
 * never a live function reference.
 */
export type HostFunction = (...args: SerializableValue[]) => SerializableValue | void;

/**
 * A script error captured WITHOUT killing the world. `source` is the
 * script's resolved URL (or a label); `message`/`stack` come from the thrown
 * value or the cooperative-deadline interruption.
 */
export interface ScriptError {
  source: string;
  message: string;
  stack?: string;
  /** True when the error is a cooperative-deadline interruption. */
  interrupted?: boolean;
}

/** The result of a one-off `evaluate` (the deny-by-default / boundary test surface). */
export type EvaluateResult =
  | { ok: true; value: SerializableValue }
  | { ok: false; error: ScriptError };

/**
 * The plain-JSON script report published on session state (window.__webverse)
 * — the e2e's no-pixel observation surface. `testLog` holds the messages
 * logged through the World API's `Logging.*`, in order.
 */
export interface ScriptReport {
  /** True once the QuickJS chunk was loaded for this world (scripts present). */
  chunkLoaded: boolean;
  /** Number of `<script>` refs declared in metadata (attempted, in order). */
  scriptCount: number;
  /** Errors that surfaced (fetch failure / throw / deadline interrupt) — world still loaded. */
  errors: ScriptError[];
  /** The logged messages in call order (fed by the `onLog` passthrough). */
  testLog: string[];
}

/** An empty report — the no-scripts / no-world snapshot. */
export function emptyScriptReport(): ScriptReport {
  return { chunkLoaded: false, scriptCount: 0, errors: [], testLog: [] };
}

/**
 * A World-API `Logging` level — the legacy API's `Logging.Type`
 * (Default/Debug/Warning/Error). The host `logSink` maps these
 * onto the shell's leveled runtime logger.
 */
export type LogLevel = 'default' | 'debug' | 'warning' | 'error';

/**
 * A `LocalStorage` backend — the host mediates the sandbox's
 * persistent storage into browser `localStorage` (or a stub in
 * node/tests). Deny-by-default: the sandbox NEVER touches `localStorage`; only
 * the three host bridges cross, and they force a shared `webverse:ls:` key
 * namespace so a world cannot read/clobber the host app's own keys. `getItem`
 * returns `null` for an absent key (the `Storage` contract).
 */
export interface LocalStorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The SCENE-TOUCHING host seam. The Entity/World/Camera World-API
 * bridges (`__entity*`/`__world*`/`__camera*`, exposed in `sandboxCore.ts`)
 * forward to this interface; the real implementation is the CODE-SPLIT
 * `src/scene/scriptEntityApi.ts` (the ONLY Babylon-touching layer), bound to a
 * freshly-built world's scene/registry/camera/controller. `sandboxCore` stays
 * BABYLON-FREE — it only marshals ids + plain `{x,y,z}`/`{x,y,z,w}`/`{r,g,b,a}`
 * across the boundary. **THE HANDLE-AS-ID INVARIANT:** every method takes/returns
 * ENTITY-ID STRINGS + plain-data objects + booleans — NEVER a live Babylon node.
 * A forged/stale/foreign id degrades to `null`/`false`, never a crash (deny-by-
 * default; a fresh host per world). Absent from `SandboxOptions` → the bridges
 * are safe null/no-ops (a world whose scripts never touch the scene).
 */
// (index signatures keep these assignable to `SerializableValue` — they cross
// the host↔sandbox boundary as plain data.)
export interface Vec3Like {
  x: number;
  y: number;
  z: number;
  [key: string]: number;
}
export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
  [key: string]: number;
}
/**
 * A 2D value ({x,y}) crossing the boundary as plain data. The UI
 * factories' `positionPercent`/`sizePercent` are Vector2s in [0,1] (mapped onto
 * `VemlCanvasTransform.positionPercent`/`sizePercent` → `placeUiChild`).
 */
export interface Vec2Like {
  x: number;
  y: number;
  [key: string]: number;
}
export interface ColorLike {
  r: number;
  g: number;
  b: number;
  a: number;
  [key: string]: number;
}

/**
 * The plain-data hit `Input.GetPointerRaycast()` returns (the
 * crosshair ray's nearest entity, or `null`). The handle-as-id invariant: `entity`
 * is the hit entity's REGISTRY ID STRING (the prelude re-wraps it as a `BaseEntity`
 * handle sandbox-side — NO live Babylon node crosses); `hitPoint`/`hitPointNormal`/
 * `origin` are plain `{x,y,z}` derived from the ray (re-wrapped as `Vector3`s in the
 * prelude). The shape is the World API's `RaycastHitInfo { entity, hitPoint,
 * hitPointNormal, origin }`, with the entity as an id (handle-as-id) not a node.
 */
export interface PointerRaycastHit {
  entity: string;
  /** null while the visitor has not allowed position-reporting (scene/positionGate.ts). */
  hitPoint: Vec3Like | null;
  hitPointNormal: Vec3Like;
  /** null while the visitor has not allowed position-reporting (scene/positionGate.ts). */
  origin: Vec3Like | null;
  [key: string]: string | Vec3Like | null;
}

/**
 * The live DESKTOP input-state source for the `Input` polling API,
 * supplied by the PAGE (`main.ts`/`selfBootCore.ts`) closing over the EXISTING
 * `desktopInput` (`moveAxes`/`isKeyDown`), the `firstPersonController`
 * (`lastLookDelta`), and the XR presenting state. Threaded through
 * `WorldSessionOptions.scriptInput` → `ScriptEntityApiDeps.scriptInput` → the
 * `inputGet*`/`inputIsVR` host methods. Babylon-FREE (plain data only). Absent
 * (unit tests / an embedder that wires none) → the polling defaults to zero/false.
 * `GetPointerRaycast` is NOT here — it needs the camera+registry and is implemented
 * inside `scriptEntityApi` (reusing the entity picker).
 */
export interface ScriptInputStateProvider {
  /** The current movement vector: `{x: strafe, y: forward}`. */
  getMoveValue(): Vec2Like;
  /** The current look delta (px): `{x: yaw, y: pitch}`. */
  getLookValue(): Vec2Like;
  /** Is `key` (a `KeyboardEvent.key` string) currently held? Asking marks the key as one the world's script reads. */
  isKeyDown(key: string): boolean;
  /** Forgets the keys the script asked about, as its world closes. Absent: nothing is kept. */
  forgetKeys?(): void;
  /** Is an immersive-vr session presenting? */
  isVR(): boolean;
  /** Gamepad slot `index`'s reading in the standard layout, or null (`input/gamepad.ts`). Absent: no gamepads. */
  getGamepad?(index: number): GamepadReading | null;
}

/**
 * A `LightEntity.SetLightProperties(...)` request, folding the World API's
 * three overloads (`(color,temperature,intensity)` / `(range,innerSpotAngle,
 * outerSpotAngle,color,temperature,intensity)` / `(range,intensity)`) into ONE
 * serializable plain-data spec. The host applies every field to the live
 * Babylon light: color, intensity and range directly; `temperature` as a
 * per-channel tint composed with the colour (`scene/lightColor.ts`); the
 * inner and outer spot angles on a spot light. All fields optional; absent →
 * unchanged.
 */
/**
 * `Environment.SetSky(options)`: the `sky` profile's attributes by their
 * script names, every one optional; colours as script Colors. What is
 * absent takes the profile's default.
 */
export interface SkyOptionsSpec {
  zenith?: ColorLike;
  horizon?: ColorLike;
  blend?: number;
  groundEnabled?: boolean;
  groundColor?: ColorLike;
  groundHeight?: number;
  groundFade?: number;
  sunEnabled?: boolean;
  sunDiameter?: number;
  sunColor?: ColorLike;
  sunElevation?: number;
  sunAzimuth?: number;
}

/** `Environment.SetEnvironmentMap(src, options)`: the `environment` profile's tuning attributes. */
export interface EnvironmentMapOptionsSpec {
  intensity?: number;
  diffuse?: number;
  specular?: number;
  glazingBoost?: number;
  glazingF0?: number;
  punctualLights?: 'keep' | 'exclude';
}

export interface LightPropertiesSpec {
  color?: ColorLike;
  intensity?: number;
  range?: number;
  innerSpotAngle?: number;
  outerSpotAngle?: number;
  temperature?: number;
  [key: string]: number | ColorLike | undefined;
}

/**
 * The plain-data physical-properties spec `CharacterEntity.
 * SetPhysicalProperties(EntityPhysicalProperties)` records — the World API's
 * `EntityPhysicalProperties(angularDrag?, centerOfMass?, drag?, gravitational?,
 * mass?)`. KINEMATIC degrade: the `gravitational`
 * bool is the ONE field that INFLUENCES motion (SURFACE↔FREE — a gravity
 * toggle); `mass`/`drag`/`angularDrag`/`centerOfMass` are
 * RECORDED-NOT-SIMULATED (no rigidbody to apply them to — `GetPhysicalProperties`
 * returns them for a guaranteed round-trip). All fields optional and
 * nullable; absent `gravitational` → the mode is
 * unchanged. Own-property-guarded across the boundary (a hostile props object
 * never pollutes).
 */
export interface PhysicalPropertiesSpec {
  angularDrag?: number | null;
  centerOfMass?: Vec3Like | null;
  drag?: number | null;
  gravitational?: boolean | null;
  mass?: number | null;
}

/**
 * The plain-data transform snapshot `BaseEntity.GetTransform()`
 * returns. DERIVED on demand from the live Babylon node and marshalled as PLAIN
 * data (the handle-as-id invariant — NO live node/matrix crosses the boundary).
 * `position`/`rotation` are the node's ABSOLUTE (world) transform; `scale` is the
 * LOCAL scaling, as the legacy World API defines it.
 * `forward`/`right`/`up` are unit direction vectors in the runtime's LEFT-HANDED
 * Y-up convention (Babylon default scene; `vemlTransform` rule 1), derived from
 * the absolute rotation via Babylon's OWN axes (`(0,0,1)/(1,0,0)/(0,1,0)·rot`) —
 * NEVER a hand-rolled cross-product, whose signs are easy to get wrong.
 * `up` is a v4 ADDITION — the legacy `Transform` exposes only `forward`/`right`;
 * the corpus reads only `.forward`/`.right`/`.position`. The prelude re-wraps each
 * field as a WorldTypes `Vector3`/`Quaternion` sandbox-side.
 */
export interface TransformSnapshot {
  position: Vec3Like;
  rotation: QuatLike;
  scale: Vec3Like;
  forward: Vec3Like;
  right: Vec3Like;
  up: Vec3Like;
  [key: string]: Vec3Like | QuatLike;
}

/** A script factory request (serializable-only — no Babylon types cross). */
export interface CreateEntitySpec {
  /**
   * 'cubemesh'…'archmesh' | 'mesh' (glb) | 'container' | 'light' | 'character'
   * (KINEMATIC) | 'canvas' | 'text' | 'image' | 'button' | 'input'
   * (world-space UI — wraps the `uiEntity` builders).
   */
  kind: string;
  parentId?: string | null;
  position?: Vec3Like;
  rotation?: QuatLike;
  scale?: Vec3Like;
  isSize?: boolean;
  /** Primitive color (`MeshEntity.CreateCube(parent, color, …)`). */
  color?: ColorLike;
  tag?: string | null;
  /** Explicit id; absent → the host mints one (`crypto.randomUUID`). */
  id?: string | null;
  /** glb `MeshEntity.Create`/`CharacterEntity.Create` — the primary resource url (v4 uses meshResources[0]). */
  meshObject?: string | null;
  meshResources?: string[];
  // ---- UI factory fields (canvas/text/image/button/input) ----
  /** `TextEntity`/`InputEntity` initial text. */
  text?: string | null;
  /** `TextEntity` font size (px). */
  fontSize?: number;
  /** `ImageEntity` image-file path (resolved against the world URL host-side). */
  imageFile?: string | null;
  /** `ButtonEntity` on-click call-string (recorded into the entityOnClick map). */
  onClick?: string | null;
  /** UI child placement within the parent canvas's unit rect (Vector2 in [0,1]). */
  positionPercent?: Vec2Like;
  sizePercent?: Vec2Like;
  // ---- CharacterEntity long-form model fields (recorded-not-applied) ----
  meshOffset?: Vec3Like;
  meshRotation?: QuatLike;
  labelOffset?: Vec3Like;
}

/**
 * The scene-touching host the Entity/World/Camera bridges delegate to.
 * Serializable-in / serializable-out (the handle-as-id invariant). The
 * `createEntity` `onLoaded` is a HOST-provided callback (sandboxCore wraps
 * `deferResume` so the script's `onLoaded` fires on a subsequent tick with the
 * reconstructed handle — the id never leaves the sandbox for the callback).
 */
export interface EntityApiHost {
  /**
   * Build via the EXISTING scene factories, register HIDDEN, mint/return the id sync.
   * An OPTIONAL `onError(message)` is the ASYNC-failure channel — the
   * mesh (glb) load path invokes it (instead of `onLoaded`) when the async load fails,
   * so the promise-returning `*Async` factory can REJECT catchably. When `onError` is
   * ABSENT (the sync `Create` path) `onLoaded` fires on both success AND failure, as
   * the legacy World API does and existing scripts expect. The sync primitive/container/light
   * paths never fail asynchronously, so `onError` never fires for them.
   * An id whose model is still on its way is taken by a later create: the earlier create is told as for a failed load.
   */
  createEntity(
    spec: CreateEntitySpec,
    onLoaded?: () => void,
    onError?: (message: string) => void,
  ): string;
  /**
   * Create a remote-avatar MIRROR for an inbound peer entity via the
   * SAME entity factory (registry-identical, the peer's id honored, spawn-then-
   * visible). Returns false on a collision/dedup (the id already names a live local
   * entity — the local-vs-mirror isolation's create half) or an unsupported type
   * (only character/mesh/container — the corpus set). Plain-data spec in.
   */
  createMirror(spec: NetMirrorSpec): boolean;
  /**
   * The PEER-facing mirror mutators (the local-vs-mirror isolation's
   * move/delete half). Apply ONLY when the id is a genuine remote-avatar MIRROR; a
   * locally-authored id (including one that overwrote a pre-claimed mirror) is
   * refused (false) — a peer can never move/rotate/delete a local entity.
   */
  moveMirror(id: string, position: Vec3Like): boolean;
  rotateMirror(id: string, rotation: QuatLike): boolean;
  deleteMirror(id: string): boolean;
  /** Play a named clip of a mirror's avatar (stops the others). False when it has none, or the id is not a mirror. */
  animateMirror(id: string, clip: string): boolean;
  /** Whether an id is a live remote-avatar mirror (not a local entity). */
  isMirror(id: string): boolean;
  get(id: string): string | null;
  getByTag(tag: string): string | null;
  getAll(): string[];
  getTag(id: string): string | null;
  /** The registered entity kind (character/mesh/container/…) for sync topic mapping. Null if gone. */
  getType(id: string): string | null;
  getPosition(id: string, local: boolean): Vec3Like | null;
  setPosition(id: string, pos: Vec3Like, local: boolean): boolean;
  getRotation(id: string, local: boolean): QuatLike | null;
  setRotation(id: string, rot: QuatLike, local: boolean): boolean;
  getScale(id: string): Vec3Like | null;
  setScale(id: string, scale: Vec3Like): boolean;
  /**
   * The transform surface (all serializable-in/out, the
   * handle-as-id invariant). `getTransform` returns a plain `TransformSnapshot`
   * (position/rotation/scale + forward/right/up in the LH Y-up convention),
   * derived on demand — NO live node crosses. `getSize`/`setSize` drive REAL-WORLD
   * dimensions (the encapsulated world-bounds size, distinct from `getScale`/
   * `setScale`'s raw multiplier) via the existing `vemlTransform` size path.
   * `getEulerRotation`/`setEulerRotation` are DEGREES, converted to/from the node's
   * quaternion with Babylon's own `FromEulerAngles`/`toEulerAngles` (a guaranteed
   * round-trip). A forged/stale id → `null`/`false`, never a crash.
   */
  getTransform(id: string): TransformSnapshot | null;
  getSize(id: string): Vec3Like | null;
  setSize(id: string, size: Vec3Like): boolean;
  getEulerRotation(id: string, local: boolean): Vec3Like | null;
  setEulerRotation(id: string, euler: Vec3Like, local: boolean): boolean;
  getParent(id: string): string | null;
  setParent(id: string, parentId: string | null): boolean;
  getChildren(id: string): string[];
  getVisibility(id: string): boolean;
  setVisibility(id: string, visible: boolean): boolean;
  getHighlight(id: string): boolean;
  setHighlight(id: string, highlight: boolean): boolean;
  delete(id: string): boolean;
  compare(idA: string, idB: string): boolean;
  /** World URL's own query param, EXCLUDING reserved names (→ null). */
  worldGetQueryParam(key: string): string | null;
  worldLoadWorld(url: string): void;
  worldLoadWebPage(url: string): void;
  worldGetLoadState(): string;
  cameraGetPosition(local: boolean): Vec3Like | null;
  cameraSetPosition(pos: Vec3Like, local: boolean): boolean;
  cameraGetRotation(local: boolean): QuatLike | null;
  cameraSetRotation(rot: QuatLike, local: boolean): boolean;
  /** The main view's vertical field of view in force, in degrees (script-interface §6.1). */
  cameraGetFieldOfView?(): number | null;
  /**
   * The world's own cameras (script-interface §6.2), by id: make one from plain-data options (null at the limit),
   * list them, and make one call on one by name. Plain data crosses both ways; no camera ever hands back a picture.
   */
  worldCameraCreate?(options: SerializableValue): string | null;
  worldCameraAll?(): string[];
  worldCameraCall?(id: string, method: string, args: readonly SerializableValue[]): SerializableValue;
  /**
   * The marks profile's lines, sets of points and labels (script-interface §10), by id: make one of a kind from
   * plain-data options (null where they cannot be read or a bound is reached, undefined where the document does not
   * declare the profile), and make one call on one by name.
   */
  markCreate?(kind: string, options: SerializableValue): string | null | undefined;
  markCall?(id: string, method: string, args: readonly SerializableValue[]): boolean;
  /**
   * A still picture of what one of the world's cameras sees now (script-interface §9.4), or null. It is handed to the
   * shell's file code, which keeps it for the visitor to save; it never crosses into the sandbox.
   */
  worldCameraCapture?(id: string, options: SerializableValue): Promise<{ picture: Blob; width: number; height: number } | null> | null;
  /** Send plain data to an html entity's page (script-interface §7). */
  htmlPostMessage?(id: string, data: SerializableValue): boolean;
  /**
   * Pages a script makes and moves (script-interface §7.1): make an html entity from plain-data options (its id, or
   * null where none is made), and put one on the visitor's view in a rectangle, or (null) back in the world.
   */
  htmlCreate?(options: SerializableValue): string | null;
  htmlSetScreen?(id: string, rect: SerializableValue): boolean;
  htmlGetScreen?(id: string): SerializableValue;
  /** Ask for the visitor's next press over an html entity's page; `done` is called once when the ask ends. False where no ask is made. */
  htmlTakeNextPress?(id: string, done: (at: SerializableValue) => void): boolean;
  htmlLeaveNextPress?(id: string): boolean;
  /**
   * The GROWTH-TIER surface (Environment sky + LightEntity type/
   * properties + BaseEntity interaction state). ALL serializable-in/out (the
   * handle-as-id invariant): Environment.* is WORLD-LEVEL (keyed to the active
   * world's environment, NOT an entity id — like `worldGetQueryParam`); the
   * light + interaction-state accessors key by entity-id → the flat registry →
   * the real Babylon node/light. Absent `entityApi`/`environment` → sane
   * `false`/`null`, never a crash.
   *
   * `environmentSetSkyTexture` drives the EXISTING panorama path (fire-and-
   * forget, matching the World API's void SetSkyTexture); `environmentSetSolidColorSky`
   * drives the EXISTING color path (clear-color + neutral IBL). Both re-invoke
   * the SAME `applyEnvironment`/`dispatchBackground` a VEML `<background>` uses.
   * `lightSetType`/`lightSetProperties` reuse `lightEntity.ts`; the host guards
   * that the id names a LIGHT (else `false`+warn). `entitySetInteractionState`
   * is TOLERANT: `Hidden`↔visibility-off, `Static` real, `Physical`/`Placing`
   * bodies from the physics rig (the engine loads on the first ask; see the
   * character surface below); a forged/unknown state string → `false`, never throws.
   */
  environmentSetSkyTexture(url: string): boolean;
  environmentSetSolidColorSky(color: ColorLike): boolean;
  /** `Environment.SetSky`: the `sky` profile's procedural sky, swapped in live. */
  environmentSetSky(options: SkyOptionsSpec): boolean;
  /** `Environment.SetEnvironmentMap`: the `environment` profile's image-based light, keeping the backdrop. */
  environmentSetEnvironmentMap(src: string, options: EnvironmentMapOptionsSpec): boolean;
  lightSetType(id: string, type: string): boolean;
  lightSetProperties(id: string, props: LightPropertiesSpec): boolean;
  entitySetInteractionState(id: string, state: string): boolean;
  entityGetInteractionState(id: string): string | null;
  /** VEML §4.1: whether the entity is solid; null for an unknown entity. */
  entityGetSolid(id: string): boolean | null;
  /** Change it, for the entity and what inherits from it; false for an unknown entity, or while it has a body. */
  entitySetSolid(id: string, solid: boolean): boolean;
  /** The share, 0 to 1, of the sun's direct light that reaches the entity and those under it; false for an unknown entity. */
  entitySetSunlight?(id: string, share: number): boolean;
  /** The share set on the entity itself, 1 where none was; null for an unknown entity. */
  entityGetSunlight?(id: string): number | null;
  /**
   * The entity's own node and the nodes that are entities' own, for reading and moving the nodes of its model
   * (script interface §2.3); null for an unknown entity. The script engine does the rest (scene/modelNodes.ts).
   */
  entityModel?(id: string): EntityModel | null;
  /**
   * The picture a script names by its address, as a texture the script engine may draw with: read against the
   * world's address and fetched under the world's rules, as an image entity's is. Null for no address. Whoever
   * asks lets it go.
   */
  imageTexture?(file: string): unknown;
  /** The names of the sounds the entity's model carries. */
  entityGetSoundNames(id: string): string[];
  /** Play, stop or set the volume (0 to 1) of the entity's sounds: the one named, or all (name null). False when none. */
  entityPlaySound(id: string, name: string | null): boolean;
  entityStopSound(id: string, name: string | null): boolean;
  entitySetSoundVolume(id: string, volume: number, name: string | null): boolean;
  /** A sound from a file the world could load, at an entity (following it) or everywhere: its handle, or null. */
  soundPlayFile(url: string, entityId: string | null, loop: boolean, volume: number): string | null;
  soundStop(handle: string): boolean;
  soundSetVolume(handle: string, volume: number): boolean;
  /**
   * The remaining entity factories' NON-create surface (create rides
   * `createEntity` with the growth-tier kinds). ALL serializable-in/out (handle-
   * as-id). `entitySetText`/`entityGetText` read/write the live DynamicTexture
   * glyph content of a `text`/`input` entity (a non-text/input id → `false`/`null`).
   * `canvasMakeScreenCanvas`/`canvasMakeWorldCanvas`/`canvasIsScreenCanvas` are the
   * v4 WORLD-SPACE degrade: `MakeScreenCanvas`
   * SUCCEEDS (`true`) but does NOT change the render mode or reposition the canvas
   * (v4 is world-space-only; true screen-space overlay UI is not
   * supported); `IsScreenCanvas` → `false`. A forged/non-canvas id → `false`.
   */
  entitySetText(id: string, text: string): boolean;
  entityGetText(id: string): string | null;
  canvasMakeScreenCanvas(id: string): boolean;
  canvasMakeWorldCanvas(id: string): boolean;
  canvasIsScreenCanvas(id: string): boolean;
  /**
   * The `Input` polling surface (ALL serializable-in/out; the handle-
   * as-id invariant — NO live node/event crosses). `inputGetMoveValue`/
   * `inputGetLookValue` return the live `{x,y}` movement/look vectors sourced from
   * the injected `ScriptInputStateProvider` (`{x:0,y:0}` when absent);
   * `inputGetKeyValue(key)` the held-state of a `KeyboardEvent.key` string (`false`
   * when absent); `inputIsVR` the immersive-vr presenting state (`false` when
   * absent); `inputGetPointerRaycast` the CROSSHAIR ray's nearest entity hit as a
   * `PointerRaycastHit` (the entity crosses as an id STRING — reuses
   * `pickEntity` over the active registry; `null` on no hit / no world). A forged
   * key / an absent provider degrades to zero/false/null, never a crash.
   */
  inputGetMoveValue(): Vec2Like;
  inputGetLookValue(): Vec2Like;
  inputGetKeyValue(key: string): boolean;
  inputGetPointerRaycast(): PointerRaycastHit | null;
  inputIsVR(): boolean;
  /**
   * `Input.GetGamepad(index)`: the pad's buttons and axes, held back until one of its buttons has been pressed in
   * this world; null otherwise. Optional so that a host without gamepads need not answer.
   */
  inputGetGamepad?(index: number): GamepadState | null;
  /**
   * The CAMERA & RIG FOLLOWERS (the third-person camera chain). ALL
   * serializable-in (the handle-as-id invariant: the follow TARGET crosses as an
   * entity ID string, NEVER a live node; the host resolves it per frame). TWO
   * follow DIRECTIONS, which world scripts depend on (the naive "camera follows
   * entity" framing is TRUE only for attach/place, the others REVERSE):
   *
   * - `cameraAttachToEntity(id|null, offset?)` / `entityPlaceCameraOn(id)` —
   *   camera-follows-entity (parent the camera to the entity; `null` detaches +
   *   restores free-look). The camera rides the entity's world pose + `offset`
   *   (a LOCAL point in the entity frame; the legacy `AttachToEntity` takes no
   *   offset — the corpus reaches it via `Camera.SetPosition(0,1,-2, true)` after
   *   `PlaceCameraOn`, so a v4 attach records the offset and `cameraSetPosition`
   *   feeds it while attached). Driven through the `firstPersonController`
   *   (`setExternalPositionControl` + `applyExternalCamera` — never a direct
   *   `camera.position` write). Suspended while VR-presenting (the WebXRCamera
   *   owns the view).
   * - `cameraAddFollower(id)` / `cameraRemoveFollower(id)` — entity-follows-camera
   *   (the follower ENTITY is SetPosition/SetRotation'd to the camera each frame).
   * - `inputAddRigFollower(id)` / `inputRemoveRigFollower(id)` — entity-follows-rig
   *   (the follower ENTITY rides the rig origin = the controller feet + yaw each
   *   frame). The recorded `externalPositionControl` seam — a NO-OP suppress in
   *   v4 (the character is kinematic).
   *
   * `updateFollowers(isPresenting)` runs the per-frame follow loop (called from
   * the render loop via `worldSession.updateFollowers`, AFTER `tickScripts`).
   * Disposed-guard: each follower id is re-resolved per frame; a Deleted target
   * (including a cascade delete) is DROPPED (and a deleted camera-attach restores free-look). A
   * forged/foreign id → `false`/no-op, never a crash. Absent `entityApi` → the
   * whole surface is a safe no-op.
   */
  cameraAttachToEntity(id: string | null, offset?: Vec3Like): boolean;
  cameraAddFollower(id: string): boolean;
  cameraRemoveFollower(id: string): boolean;
  entityPlaceCameraOn(id: string): boolean;
  inputAddRigFollower(id: string): boolean;
  inputRemoveRigFollower(id: string): boolean;
  updateFollowers(isPresenting: boolean): void;
  /**
   * CHARACTER PHYSICS & MOTION (kinematic without a body; a Physical character has one).
   * ALL serializable-in/out (handle-as-id — a `{x,y,z}` displacement / a
   * `PhysicalPropertiesSpec` plain object crosses; NEVER a live node). The host
   * GUARDS that the id names a `character` (else `false`/`null`+warn). v4 has no
   * physics engine, so:
   *
   * - `characterMove(id, v)` — translate the character by the WORLD-space
   *   displacement `v` with collision + ray grounding via the SAME
   *   `moveWithCollisions` + `groundProbe.probeWalkableSurfaceY` primitives the
   *   player uses (blocked by walls, cannot fall through the floor; in SURFACE
   *   mode it glues to the ground). `v` is a raw displacement (no dt), as in the
   *   World API's `Move(amount)`. A non-finite/forged/non-character → `false`.
   * - `characterJump(id, amount, discardIfFalling)` — a grounded-gated upward
   *   velocity impulse (`if (IsOnSurface() || !discardIfFalling)
   *   currentVelocity.y += amount`). Mid-air with `discardIfFalling` (default
   *   true) is a no-op → `false`; grounded → `true`. The deterministic arc is
   *   integrated by `updateCharacters` (SURFACE mode).
   * - `characterSetPhysicalProperties(id, props)` — RECORD all five fields
   *   (own-property-guarded). `gravitational` toggles SURFACE (gravity +
   *   grounding) ↔ FREE (free-fly); `null`/absent leaves the mode unchanged.
   *   `mass`/`drag`/`angularDrag`/`centerOfMass` are RECORDED-NOT-SIMULATED.
   * - `characterGetPhysicalProperties(id)` — the recorded props (a guaranteed
   *   round-trip; `null` for a forged/non-character id).
   * - `updateCharacters(deltaMs)` — the per-frame vertical integrator (a fixed-
   *   update step: grounded+descending → zero vy, gravity → `−9.81·dt`,
   *   move, land) for every SURFACE-mode character. Called from the render loop
   *   via `worldSession.updateCharacters`, AFTER `tickScripts`, BEFORE
   *   `updateFollowers`. Allocation-free steady state (grounded+idle / FREE
   *   characters early-out); disposed-guard (a Deleted / mid-arc target is
   *   dropped). Absent `entityApi` → the whole surface is a safe no-op.
   */
  characterMove(id: string, v: Vec3Like): boolean;
  characterJump(id: string, amount: number, discardIfFalling: boolean): boolean;
  characterSetPhysicalProperties(id: string, props: PhysicalPropertiesSpec): boolean;
  characterGetPhysicalProperties(id: string): PhysicalPropertiesSpec | null;
  updateCharacters(deltaMs: number): void;
}

/** Options for constructing a sandbox (per world). */
/**
 * The client-hints profile's script surface (specs/veml/profiles/
 * client-hints.md): the world's hints, and this visitor's chat. Plain strings
 * cross; a chat callback crosses as a callback-registry id, never a function.
 */
export interface PeopleScriptHost {
  hintsGet(name: string): string | null;
  hintsSet(name: string, value: string): boolean;
  /** A line from the world on this visitor's panel only. */
  chatPost(text: string): boolean;
  /** Each chat line this visitor receives; returns the unsubscribe. */
  onChat(cb: (name: string, text: string) => void): () => void;
  /**
   * The dock: the bar and Build menu a tool goes in, with a name, a picture and what a press does;
   * `addTool` answers its id, or null where there is no room. Absent, or answering undefined: no
   * dock in this world (no store, or no editing offered), and every tool is refused.
   */
  dock?(): { addTool(name: string, picture: string | null, press: () => void): string | null; removeTool(id: string): boolean; clearTools(): void } | undefined;
  /**
   * The world's way to the programs its store runs (`WorldServer`, script interface §11). Answering undefined: the
   * store has not been read yet, and a script's calls wait for it. Absent: no such way in this shell.
   */
  worldos?(): WorldosScriptHost | undefined;
}

/**
 * What `WorldServer.*` reaches. Names and plain data go in; a status and JSON come out. The host builds every
 * address itself, so nothing a script passes here is ever an address.
 */
export interface WorldosScriptHost {
  /** Null where nothing was sent or nothing usable came back. Never rejects for a refusal. */
  request(plugin: string, verb: string, body: unknown): Promise<{ status: number; body: unknown } | null>;
  /** An id, or null where the subscription is refused. */
  subscribe(plugin: string, topic: string, cb: (body: unknown, n: number) => void, rate?: number): number | null;
  unsubscribe(id: number): boolean;
  /** Sends with no answer handed on. False where it was refused at once. Absent: this shell sends nothing. */
  send?(plugin: string, verb: string, body: unknown): boolean;
  /** Sends the store took, and sends refused or lost, since the world opened. */
  sendCounts?(): { sent: number; dropped: number };
  /**
   * A plugin's data of a name, exactly `bytes` long, for the shell to fill something with; never handed to a
   * script. Null where it was not read whole, or `stop` fired first. Absent: this shell reads none.
   */
  data?(plugin: string, name: string, bytes: number, stop?: AbortSignal): Promise<Uint8Array | null>;
}

/**
 * The action bus's script seam (VEML 4.0 §8.1/§8.3): `world.actions.on` and
 * `world.actions.fire`. Names and plain data cross; the script's handlers stay
 * in the sandbox behind ONE persistent callback-registry id, which `init`
 * hands over once — the host delivers an action as `deferResume(id, [name,
 * data], false)`, on the next tick. `on`/`off` only tell the host which names
 * the script handles, so the bus knows whether a fire found a handler.
 */
export interface ActionsScriptHost {
  init(deliverCbId: number): void;
  on(name: string): boolean;
  off(name: string): void;
  fire(name: string, data: SerializableValue): boolean;
}

/**
 * A world's files and pictures (script-interface §9), as the sandbox is given them: the visitor's latest press, which
 * every file dialog must follow, and where the dialogs may be shown at all. The code that shows them is fetched the
 * first time a script asks.
 */
export interface FilesScriptHost extends Pick<WorldFilesDeps, 'press' | 'noPress' | 'root' | 'presenting' | 'warn' | 'refused' | 'unsaved' | 'host'> {
  /** Tests only: the file code, in place of the code-split module. */
  load?: () => Promise<{ createWorldFiles(deps: WorldFilesDeps): WorldFiles }>;
}

/** Four coarse facts about the system a world runs on (VEML 4.0 §9), and nothing finer. */
export interface SystemFacts {
  /** Flat (a screen) or a headset. */
  presentation: 'flat' | 'headset';
  /** Touch is the visitor's main input. */
  touch: boolean;
  /** The visitor's own quality setting; never the graphics card's name or memory. */
  quality: 'low' | 'medium' | 'high' | 'ultra';
  /** The visitor's first tap, click or key has happened, so sound may play. */
  soundReady: boolean;
}

/** What a world's script learns of the system: `world.supports(name)` and `world.system`. */
export interface SystemScriptHost {
  /** Whether this client has a capability group, a capability it can ask for, or a profile, by name. */
  supports(name: string): boolean;
  /** The four facts, as they are now. */
  system(): SystemFacts;
}

export interface SandboxOptions {
  /**
   * Handed the world's sun and clock (script interface §2.2) as the sandbox is made: the sandbox keeps them, its
   * scripts set them, and whoever draws the world's planets reads them from here. They hold nothing until a script
   * sets them.
   */
  onWorldSky?: (sky: WorldSky) => void;
  /**
   * A 4.0 world's capability groups (VEML 4.0 §9): those it listed and those this client has. A call into a group it
   * did not list works and is said once; into a group the client lacks, it answers nothing. Absent (a 3.x world): no
   * rule.
   */
  capabilities?: { listed: ReadonlySet<string>; supported: ReadonlySet<string> };
  /** Where the capability rule's words go. Absent: `onLog`, if given. */
  capabilityWarn?: (message: string) => void;
  /**
   * Where the sandbox says, for the page's console, that a world's script was stopped or a callback of it failed
   * (sandboxCore's SCRIPT_WARNING_LIMITS bound how often). Absent: nothing is said beyond `onLog`.
   */
  warn?: (message: string) => void;
  /** `world.supports` and `world.system`. Absent: nothing is supported and `world.system` is null. */
  systemHost?: SystemScriptHost;
  /**
   * The action bus (VEML 4.0 §8). Absent → `world.actions.on` registers nothing
   * and `fire` returns false (an embedder without the bus).
   */
  actionsHost?: ActionsScriptHost;
  /**
   * Raw log passthrough (the observation surface — the `scriptReport`
   * testLog). Fed by the World-API `Logging.*` host bridge (`__log`); every
   * logged MESSAGE (level-agnostic) is forwarded here so the e2e can observe
   * script output with no pixels. Absent → no passthrough.
   */
  onLog?: (message: string) => void;
  /**
   * The World-API `Logging.*` sink. `Logging.Log/LogDebug/
   * LogWarning/LogError` route here with the mapped level; the host wires it to
   * the `[webverse]` leveled runtime logger. Absent → only `onLog`
   * (if present) sees the message.
   */
  logSink?: (level: LogLevel, message: string) => void;
  /**
   * The `LocalStorage` backend (persistent; the session hands in one that
   * holds the world's own source's values and no other's). Absent →
   * `LocalStorage.*` is a safe no-op (`GetItem` returns `null`) — the node/unit
   * default when no browser `localStorage` is injected.
   */
  localStorage?: LocalStorageBackend;
  /**
   * The scene-touching Entity/World/Camera host (`EntityApiHost`).
   * The `__entity*`/`__world*`/`__camera*` bridges forward to it; absent → they
   * are safe null/no-ops. The real host is the CODE-SPLIT `scriptEntityApi.ts`,
   * bound per-world by `worldSession`. Handle-as-id: ONLY id strings + plain
   * data cross — never a live Babylon node.
   */
  entityApi?: EntityApiHost;
  /** `File` and a camera's `Capture`. Absent → every save is false, every open and capture null (a shell without files). */
  files?: FilesScriptHost;
  /** `ClientHints` and `Chat`. Absent → Get is null, Set and Post are false (a shell without the feature). */
  peopleHost?: PeopleScriptHost;
  /**
   * The source of randomness for `UUID.NewUUID()` (QuickJS has no
   * `crypto`). Returns an RFC-4122 UUID string. Default `crypto.randomUUID()`
   * (see sandboxCore).
   */
  uuid?: () => string;
  /**
   * Per-script cooperative-deadline budget in ms. A script that
   * runs longer than this is interrupted + reported. Default 1000 ms —
   * generous for one-time world setup (runs once, off the render hot path).
   */
  scriptBudgetMs?: number;
  /**
   * Per tick-callback/timer cooperative-deadline budget in ms. A
   * resumed callback that overruns is interrupted so it cannot blow a frame.
   * Default 100 ms — the frame-safety bound.
   */
  tickCallbackBudgetMs?: number;
  /**
   * The host clock every budget and deadline is measured on, in ms. Default
   * `Date.now`. Injectable so a test can assert how the budget is SPLIT
   * without timing a real busy-wait; a host never needs to set it.
   */
  now?: () => number;
  /**
   * Per-world MEMORY ceiling in bytes. The cooperative deadline bounds
   * CPU time but NOT memory; without a limit a single large allocation makes
   * the WASM allocator `abort()` (a hard, uncatchable termination that poisons
   * the shared module). The limit makes QuickJS raise a CATCHABLE out-of-memory
   * exception instead → a reported `ScriptError`, tab survives. Default 64 MB.
   * `-1` removes the cap (trusted-host opt-out).
   */
  memoryLimitBytes?: number;
  /**
   * Per-world STACK ceiling in bytes (defense-in-depth). Bounds runaway
   * recursion to a catchable "stack overflow" instead of a host crash. Default
   * 1 MB. `0` removes the cap (falls back to the QuickJS built-in default).
   */
  maxStackSizeBytes?: number;
  /**
   * Tests only: the source of a function, evaluated in the sandbox at start,
   * that the host calls in place of the callback registry's `release`. It lets a
   * test make a release slow, to show that a release runs under a deadline. A
   * shell never sets it.
   */
  releaseForTests?: string;
}

/**
 * The sandbox instance — one per world (a fresh runtime+context). The
 * host drives it: run the world's scripts in declaration order, expose host
 * functions, tick each frame, dispose on unload.
 */
export interface Sandbox {
  /**
   * Execute a script source in the sandbox. Deadline-guarded. A throw or
   * a deadline interruption is CAUGHT and returned as a `ScriptError` (the
   * world still loads) — never re-thrown into the host. `null` = success.
   */
  runScript(source: string, sourceLabel: string): ScriptError | null;
  /**
   * Evaluate an expression and return its dumped serializable value (the
   * deny-by-default / boundary-marshalling test surface). Deadline-guarded.
   */
  evaluate(expression: string): EvaluateResult;
  /**
   * FIRE-AND-FORGET dispatch of a JS expression (an `inputevent`
   * handler string with `?` already substituted, or an `on-load-event`/button
   * `on-click-event` `Handler("id")` call) — the world's own `event=` string IS
   * a call expression. Arms the PER-CALLBACK cooperative deadline
   * (`tickCallbackBudgetMs` — an input handler is a callback, frame-bounded),
   * evaluates, DROPS the return value, and returns any error as a `ScriptError`
   * (a throw / a `while(true)` handler is DROPPED-NOT-FATAL — the world keeps
   * running, other handlers still fire, like a throwing interval). `null`
   * = success. No-op (returns `null`) when disposed.
   */
  dispatch(expression: string, label: string): ScriptError | null;
  /**
   * Expose a host function into the sandbox under `name`.
   * Arguments are dumped to serializable values before the host fn sees them;
   * the return is marshalled back. Function references never cross.
   */
  expose(name: string, fn: HostFunction): void;
  /**
   * Queue an in-sandbox callback (by its integer registry id) to be resumed on
   * the NEXT `tick` with the given serializable args (the deferred one-shot
   * mechanism entity `onLoaded` rides). `release` frees the
   * callback id after resuming (a one-shot). No-op for an unknown id.
   */
  deferResume(callbackId: number, args: SerializableValue[], release?: boolean): void;
  /**
   * Advance host-driven time by `deltaMs`: flush deferred one-shot callbacks,
   * then fire due `setInterval`/`setTimeout` timers (no event loop; the host is
   * the clock). Each resumed callback
   * is deadline-guarded. No-op when nothing is scheduled. `drawsFrame` false
   * (a frame the shell does not draw) runs no `Time.OnFrame` callback; their
   * time is owed to them on the next drawn frame. Absent: drawn.
   */
  tick(deltaMs: number, drawsFrame?: boolean): void;
  /**
   * Dispose the sandbox ENTIRELY — the context, the runtime, all handles, the
   * timer records, the deferred queue, and the in-sandbox callback registry.
   * Idempotent. A leaked runtime/handle across worlds would make memory grow
   * with every world change — this must free everything.
   */
  dispose(): void;
}

/**
 * The shape of the code-split chunk module (`sandboxChunk.ts`) — the injectable
 * seam. `worldSession` receives a `SandboxLoader` (default
 * `() => import('../sandbox/sandboxChunk')`); unit tests inject a fake module.
 */
export interface SandboxModule {
  createSandbox(options?: SandboxOptions): Promise<Sandbox>;
}

/** The worldSession option seam — resolves the code-split chunk on demand. */
export type SandboxLoader = () => Promise<SandboxModule>;
