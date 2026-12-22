// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * World session — the loadWorld/unloadWorld lifecycle.
 *
 * Single active world: navigation is deterministic unload → load.
 * `loadWorld` = fetch + parse (src/veml/loadWorld, which records
 * lastParseResult and never rejects for document problems).
 *
 * LOAD-THEN-SWAP (conformance F.14): the outgoing world is torn down ONLY
 * AFTER the target's fetch+parse SUCCEEDS. A failed navigation (a portal to an
 * unreachable URL, a Back/hash to a broken URL — any fetch/parse failure)
 * therefore LEAVES YOU IN THE CURRENT WORLD, and the error card paints over
 * it. Single active world is preserved: fetch+parse holds only bytes + a
 * parsed document — no second Scene ever coexists.
 *
 * On success, build a FRESH world Scene + camera +
 * first-person controller whose WalkableSource is the registry-backed
 * provider (registry-owned meshes ONLY; the controller is untouched, the seam
 * is its constructor argument). `unloadWorld` disposes every registry entity
 * (count → 0), tears the world scene down, and restores the no-world
 * test scene.
 *
 * The runtime stays EMBEDDABLE: this module owns the lifecycle;
 * main.ts is a thin consumer that renders whatever `active()` returns.
 *
 * World entry position: after the world is built, `resolveSpawn`
 * (src/scene/spawnResolve.ts) resolves the entry pose via the spawn chain
 * (environment/spawn → tag="spawn" → the `spawn` override → origin) with an auto-frame
 * fallback for off-origin no-spawn worlds; the controller is constructed AT the
 * resolved feet + yaw. Hold-until-first-grounded keeps the player
 * from falling while a glb floor streams in; grounding then owns the settle.
 *
 * Lighting: the world scene has NO placeholder light — the
 * world-owned lighting comes from the environment. ANY world with
 * zero declared `light` entities gets the deferred default lighting profile
 * (hemispheric + directional key, on top of the branch's own IBL/skybox/sun) so
 * its StandardMaterial primitives are never left black; a world that declares
 * its own lights is authoritative; those lights ride `environment.dispose()`.
 */
import { Scene } from '@babylonjs/core/scene';
import type { Light } from '@babylonjs/core/Lights/light';
import {
  isCrossOrigin,
  integrityFailure,
  loadWithTimeout,
  SCRIPT_LOAD_TIMEOUT_MS,
  SCRIPT_ENGINE_START_MS,
} from './scriptLoadPolicy';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { castNearest } from './rayCast';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import {
  applyEnvironment,
  type AppliedEnvironment,
  type EnvironmentInfo,
  type ApplyEnvironmentOptions,
} from './environment/applyEnvironment';
import type { LocomotionInputSource } from '../input/desktopInput';
import type { LinkedPictures } from '../engine/gltfChunk';
import type { HostSavePort } from '../files/hostSave';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
  resolveWalkSpeedMps,
  type FirstPersonController,
} from '../controller/firstPersonController';
import {
  fetchWorldDocument,
  loadWorld as fetchAndParseWorld,
  parseInlineWorldDocument,
  responseUrlOf,
} from '../veml/loadWorld';
import {
  composeIncludes,
  INCLUDE_ELIGIBLE_PER_DOCUMENT,
  INCLUDE_TREE_FETCH_CAP,
  type FetchBudget,
  type IncludeOutcome,
  type ComposeDeps,
  type IncludeSite,
} from '../veml/includeComposer';
import { badScheme, expandInstance, parsePrototypeDocument, type PrototypeDeclaration } from '@fivesqd/veml-parse';
import { mapPrototypeInstance, parseWorldText } from '../veml/parse40';
import { manifestUsesOf, parseManifest, rewriteManifestReferences } from '../veml/manifest';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { VemlParseError, VemlParseResult, VemlParseWarning } from '../veml/parser';
import type {
  VemlControlFlags,
  VemlDocument,
  VemlEntity,
  VemlInputEvent,
  VemlMark,
  VemlNavigation,
  VemlWater,
} from '../veml/documentModel';
import type { PartialShellSettings } from '../settings/shellSettings';
import { createActionBus, type ActionBus, type ActionSource } from '../actions/actionBus';
import { isBuiltInAction, resolveInputBindings, type BindableInput } from '../actions/inputBindings';
import { createHtmlSurface, postToHtmlPage, type HtmlHost, type HtmlSurface } from './htmlEntity';
import { applyVemlTransform } from './vemlTransform';
import { messageBytes, messageLimiter, outgoingLimiter, HTML_MESSAGE_MAX_CHARS, type MessageLimiter } from './htmlMessageLimit';
import { madeFromFile, sourceStorage, worldFolder } from './sourceStorage';
import { pickEntity, PORTAL_MAX_REACH_M } from '../interaction/portalPicker';
import { log } from '../logging/runtimeLog';
import { createEntityRegistry, type PortalEntry } from './entityRegistry';
import { resolveSpawn, type ResolvedSpawn, type SpawnSource } from './spawnResolve';
import {
  buildWorld,
  freshAbsolutePosition,
  type BuildWorldOptions,
  type AudioBuiltInfo,
  type LodHandle,
  type LodLevelHandle,
  type ReleasableModel,
} from './buildWorld';
import { selectLodLevel } from './lodSelect';
import {
  createConsentLedger,
  GATED_CAPABILITIES,
  planConsent,
  type ConsentHost,
  type ConsentPlanEntry,
  type ConsentRequest,
} from '../capabilities/consent';

export type { ConsentHost, ConsentRequest } from '../capabilities/consent';
import { CAPABILITY_GROUPS, listedGroups, supportsName } from '../capabilities/capabilityGroups';


/**
 * `LocalStorage` behind the `persistent-storage` gate: nothing is read or
 * written until the visitor allows it, and the client says so once.
 */
function gatedStorage(
  backend: LocalStorageBackend | undefined,
  gate: ConsentGate,
  warn: (message: string) => void,
): LocalStorageBackend {
  let warned = false;
  const allowed = (): boolean => {
    if (gate.granted('persistent-storage')) return true;
    if (!warned) {
      warned = true;
      warn('[webverse] script: LocalStorage is empty until the visitor allows persistent-storage (§9)');
    }
    return false;
  };
  return {
    getItem: (key) => (allowed() ? (backend?.getItem(key) ?? null) : null),
    setItem: (key, value) => {
      if (allowed()) backend?.setItem(key, value);
    },
    removeItem: (key) => {
      if (allowed()) backend?.removeItem(key);
    },
  };
}

import { gatedPosition, type ConsentGate } from './positionGate';
import { farEnoughToRelease, frustumPlanesOf, RELEASE_AFTER_S, shouldLoad, type WorldBox } from './deferral';
import { createScriptEntityApi } from './scriptEntityApi';
import { WORLD_SCENE_OPTIONS } from '../engine/engineChoice';
import type { WorldFrame } from './worldFrame';
import type { WorldSky } from './worldSky';
import { createShadowRig, DEFAULT_SHADOW_MAP_SIZE, emptyShadowReport, type ShadowReport, type ShadowRig } from './shadows';
import { createWater, emptyWaterReport, type WaterChunkLoader, type WaterHandle, type WaterReport } from './water/water';
import { startFogVolumes, type FogVolumeChunkLoader, type FogVolumePlacement, type FogVolumesHandle } from './fog/fogVolumes';
import { startWorldFog, type FogHeightChunkLoader } from './fog/worldFog';
import { createPhysicsRig, emptyPhysicsReport, type PhysicsChunkLoader, type PhysicsReport, type PhysicsRig } from './physics/physics';
import type { WorldsyncSession, WorldsyncSessionState } from '../net/worldsyncSession';
import type { openRendezvousAware } from '../net/rendezvousSocket';
import type { SyncChunkModule } from '../net/syncChunk';
import type { VehicleChunkModule, Vehicles } from './vehicles/vehicleChunk';
import type { SoundMaster, WorldSounds } from './sound/worldSounds';
import type { TextureBudgetHandle } from '../engine/textureBudget';
import type { ScriptSoundHost } from './scriptEntityApi';
import type { AudioChunkModule } from './audioChunk';
import { viewerAssetUrl } from '../net/viewerAssets';
import { createWorldRules, setWorldAccess, worldAccessOf } from '../net/worldRequests';
import { visitorAvatar, visitorName } from '../net/visitorIdentity';
import { routeSessionMessage, worldMessageReachesPanel, type MessageChannel } from '../messages/messageStream';
import { chooseSession, IMPLEMENTED_SYNC_TYPES, selectSynchronization } from '../veml/syncSelection';
import type { NetEntityBridge, NetEntityType, NetVec3, NetQuat } from '../net/mirrorBridge';
import type { WorldLoadProgressEvent, WorldLoadProgressListener } from './loadProgress';
import { createAudioGestureGate, type AudioGestureGate } from './audioGesture';
import {
  createCapabilityRegistry,
  emptyCapabilityReport,
  type CapabilityReport,
} from '../capabilities/capabilityRegistry';
import {
  emptyScriptReport,
  type Sandbox,
  type SandboxLoader,
  type ScriptReport,
  type LocalStorageBackend,
  type EntityApiHost,
  type ScriptInputStateProvider,
  type PeopleScriptHost,
  type ActionsScriptHost,
  type SerializableValue,
} from '../sandbox/sandboxTypes';
import { createClientHints, type ClientHints } from '../hints/clientHints';
import { applyViewCamera, depthRatioLimit, fieldOfViewDegrees, reversedDepthFor, shadowReachOf, viewCameraOf } from './view/viewCamera';
import type { WorldCameras } from './cameras/worldCameras';
import type { WorldMarks } from './marks/marks';
import { StandardMaterial } from '../engine/shaderImports';
import { lookHint, VIEW_LOOK_HINTS } from '../veml/clientHintsVocabulary';
import { hostStore } from '../host/straightFourHost';
import { handedFetch, type HandedDocument } from '../host/startDocument';
import { addressSpaceOfUrl } from '../net/addressSpace';
import { fogHintFromProfile } from '../veml/fogProfile';
import { applyToneCurve, resolveTone, type ResolvedTone } from './environment/toneCurve';
import { DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME } from './environment/defaultLighting';
import { declaresLook, hasDefaultLook, setDefaultLook } from './environment/defaultLook';
import type { AmbientOcclusionModule, AmbientOcclusionSwitch } from './view/ambientOcclusion';
import { startDefaultLook } from './environment/defaultLookAfterEntry';

/**
 * Camera near plane (m). Babylon's default is 1 m — far too deep for a
 * first-person walker whose capsule can rest CAPSULE_RADIUS_M (0.3 m) from a
 * wall: everything within arm's reach gets clipped away (a window frame
 * stood at is cut open). MUST stay below the capsule radius; 5 cm keeps a 6× margin.
 */
export const CAMERA_NEAR_PLANE_M = 0.05;

/**
 * Build the `NetEntityBridge` the sync session uses to read a LOCAL entity's
 * type/transform and to create/move/delete the other visitors' MIRRORS via the
 * SAME entity factory. Pure delegation to the live `entityApi` (the entity
 * registry) — all plain-data (handle-as-id: an entity id + a `{x,y,z}`/
 * `{x,y,z,w}` cross, NEVER a Babylon node). Only the avatar set
 * (character/mesh/container) is a valid mirror type; any other → `describe`
 * returns null.
 */
export function createNetEntityBridge(entityApi: EntityApiHost): NetEntityBridge {
  const asType = (t: string | null): NetEntityType | null =>
    t === 'character' || t === 'mesh' || t === 'container' ? t : null;
  const vec3 = (v: { x: number; y: number; z: number } | null): NetVec3 =>
    v ? { x: v.x, y: v.y, z: v.z } : { x: 0, y: 0, z: 0 };
  const quat = (v: { x: number; y: number; z: number; w: number } | null): NetQuat =>
    v ? { x: v.x, y: v.y, z: v.z, w: v.w } : { x: 0, y: 0, z: 0, w: 1 };
  return {
    describe(entityId) {
      const type = asType(entityApi.getType(entityId));
      if (!type) return null;
      return {
        type,
        tag: entityApi.getTag(entityId) ?? entityId,
        // Registration announces the LOCAL transform (relative to the parent).
        position: vec3(entityApi.getPosition(entityId, true) as NetVec3 | null),
        rotation: quat(entityApi.getRotation(entityId, true) as NetQuat | null),
      };
    },
    readTransform(entityId) {
      if (!entityApi.get(entityId)) return null;
      // The periodic broadcast uses the LIVE WORLD transform; the corpus avatar
      // is unparented, so world == local.
      return {
        position: vec3(entityApi.getPosition(entityId, false) as NetVec3 | null),
        rotation: quat(entityApi.getRotation(entityId, false) as NetQuat | null),
      };
    },
    createMirror(spec) {
      return entityApi.createMirror(spec);
    },
    moveMirror(entityId, position) {
      // The ISOLATION-GUARDED mirror mutator: refuses a non-mirror id
      // (a local authored entity, incl. one that overwrote a pre-claimed mirror).
      return entityApi.moveMirror(entityId, position);
    },
    rotateMirror(entityId, rotation) {
      return entityApi.rotateMirror(entityId, rotation);
    },
    deleteMirror(entityId) {
      return entityApi.deleteMirror(entityId);
    },
    animateMirror(entityId, clip) {
      return entityApi.animateMirror(entityId, clip);
    },
    entityExists(entityId) {
      return entityApi.get(entityId) != null;
    },
  };
}

/**
 * World lifecycle events. The seam the default
 * feedback surface (and any embedder-driven replacement — this plus
 * `onProgress` IS the opt-out API) reacts to. Whoever initiates a load
 * (`__webverse.loadWorld`, a future NavigationController, an embedder), the
 * same events fire — the surface never wraps or intercepts the load path.
 *
 * Order per load: `load-started` → (`document-parsed` → `world-entered`) on
 * success | `load-failed` on a parse/fetch report failure or an unexpected
 * build throw. `unloaded` fires whenever an ACTIVE world is torn down
 * (explicit unload or the implicit unload at the top of the next load), AND
 * when an explicit unload/dispose CANCELS an in-flight load (the session
 * ends world-less either way — a surface must never keep a loading overlay
 * for an abandoned load). A superseded/disposed mid-flight
 * load emits nothing further (generation guard) — only the winning load ever
 * reaches `world-entered`.
 */
/**
 * What a `load-failed` event carries: the parse report's errors (fetch /
 * malformed-xml / not-veml / unsupported-namespace, incl. the additive
 * `phase` on fetch errors), or a synthesized `fatal` entry for an unexpected
 * build throw (the world document was fine; construction failed).
 */
export type WorldLoadFailure = VemlParseError | { kind: 'fatal'; message: string };

export type WorldLifecycleEvent =
  | { kind: 'load-started'; url: string }
  | { kind: 'document-parsed'; url: string; title: string | null }
  | { kind: 'load-failed'; url: string; errors: WorldLoadFailure[] }
  | { kind: 'world-entered'; url: string; title: string | null }
  | { kind: 'unloaded' };

export type WorldLifecycleListener = (event: WorldLifecycleEvent) => void;

/** What the render loop needs from whichever scene is active. */
export interface ActiveView {
  scene: Scene;
  camera: TargetCamera;
  controller: FirstPersonController;
}

/** Plain-JSON world snapshot for observability (window.__webverse). */
export interface WorldSessionState {
  loaded: boolean;
  url: string | null;
  registryCount: number;
  entities: Array<{
    id: string;
    tag: string;
    type: string;
    status: 'loaded' | 'errored';
    assetUrl?: string;
    errorMessage?: string;
  }>;
  progressLog: WorldLoadProgressEvent[];
  /**
   * The last load that FAILED, or null. Set on `load-failed`, cleared
   * on the next `load-started`. This is what makes "failed" distinguishable
   * from "loaded, empty": a bare model URL whose fetch 404s builds an empty
   * world with `loaded: true`, and without this nothing downstream — not the
   * UI, not a test, not the user — could tell that from success.
   */
  lastFailure: { url: string; kind: string; message: string } | null;
  /**
   * The declared worldsync session's live state, or null when
   * the world declares nothing this shell can use. Refreshed on every read:
   * attachment, membership and mirrors change without a lifecycle event.
   */
  sync: WorldsyncSessionState | null;
  /** Has a user gesture unlocked audio autoplay this session? */
  audioGestured: boolean;
  /** Declared audio entities (gesture-gate + spatial state). */
  audio: Array<{
    tag: string;
    autoPlay: boolean;
    playing: boolean;
    pending: boolean;
    spatial: boolean;
    position: { x: number; y: number; z: number };
    /** World direction a directional sound's cone faces; absent when it plays in every direction. */
    direction?: { x: number; y: number; z: number };
  }>;
  /**
   * Capability degradation report: every degraded (known-but-web-
   * unsupported) and genuinely-unknown entity type this world declared, with
   * counts + tags. The programmatic report surface (the feedback surface reads
   * it here); mirrored to window.__webverse.worldState.capabilities.
   */
  capabilities: CapabilityReport;
  /**
   * The resolved entry pose (spawn chain + auto-frame). `feet` is the
   * standing point (camera = feet + eye height), `yawRad` the camera heading,
   * `source` which resolution step won. `contentCenter`/`contentRadius` describe
   * the entity-mesh extents (null when the world has no entity meshes);
   * `contentInView` is a LIVE per-read check (camera.isInFrustum over those
   * extents) — the "off-origin worlds are never blank" assertion surface.
   */
  spawn: {
    source: SpawnSource;
    feet: { x: number; y: number; z: number };
    yawRad: number;
    contentCenter: { x: number; y: number; z: number } | null;
    contentRadius: number | null;
    contentInView: boolean;
  };
  /**
   * The applied world-owned environment (background). `kind` is
   * which path ran (color | panorama | neutral fallback), `clearColor` the
   * scene clear color RGBA (matches the parsed color), `hasEnvironmentTexture`
   * whether a neutral/skybox IBL is present, `panorama` whether the
   * code-split PhotoDome path ran (the e2e both-directions chunk-fetch check).
   */
  background: EnvironmentInfo;
  /**
   * The QuickJS sandbox script report. `chunkLoaded` whether the
   * code-split QuickJS-WASM chunk was fetched (true only for a world with
   * `<script>` entries — the e2e both-directions check); `scriptCount` the
   * declared scripts; `errors` any script fetch/throw/deadline-interrupt
   * captured WITHOUT killing the world; `testLog` the minimal test
   * bridge's `__sandboxLog` output.
   */
  scriptReport: ScriptReport;
  /**
   * The action bus's observation surface (VEML 4.0 §8): every fire on the
   * active world's bus — name, source, and `handled`: a handler ran, or the
   * client consumed a built-in (`veml.interact` from a defaulted press is the
   * client's whether or not a portal was under the cursor). Newest last,
   * capped. Cleared per world. How the e2e sees a binding reach a script
   * without pixels.
   */
  actionLog: Array<{ name: string; source: ActionSource; handled: boolean }>;
  /**
   * `include` composition (VEML 4.0 §6.2). The world is entered before any
   * included document arrives; `settled` flips once every one of them has
   * landed or been omitted, and `entries` says which, where, and why not.
   */
  includes: { settled: boolean; entries: IncludeOutcome[] };
  /**
   * `prototype` definitions fetched by `href` (VEML 4.0 §6.4), one entry per
   * name some `instance` used. `settled` flips once every one has expanded
   * under its hosts or been omitted; inline prototypes expand at parse time
   * and are not listed.
   */
  prototypes: { settled: boolean; entries: PrototypeOutcome[] };
  /**
   * Each `lod` (VEML 4.0 §4.10): the level showing for the viewer's distance,
   * and the levels built so far, ascending. A level is built the first time
   * it is needed and kept.
   */
  lods: Array<{ entityId: string; active: number; built: number[] }>;
  /**
   * Capabilities and consent (VEML 4.0 §9) for the active 4.0 world: its
   * origin and one entry per declared name — granted, denied, pending the
   * visitor's answer, unsupported (the client has no feature for it) or
   * unknown (not in the vocabulary). Empty for a 3.x world.
   */
  consent: { origin: string | null; entries: ConsentPlanEntry[] };
  /**
   * What waits behind declared bounds (VEML 4.0 §4.8): a glb, an include or a
   * lod the author boxed, which loads once the visitor is near the box and
   * looking at it. `entityId` is the declared id, else the tag.
   */
  /** `released`: loaded once, let go since the visitor left it far behind; it loads again when they come back. */
  deferred: Array<{ entityId: string; tag: string; kind: 'asset' | 'include' | 'lod'; status: 'waiting' | 'loading' | 'loaded' | 'released' }>;
  /**
   * The active document's `manifest` (VEML 4.0 §6.3): where it was fetched
   * from, whether it was needed (`unused`), read (`resolved`), unreadable
   * (`failed`) or missing while names used it (`undeclared`), and every
   * `manifest:` reference that stayed unresolved.
   */
  manifest: { url: string | null; status: 'unused' | 'resolved' | 'failed' | 'undeclared'; unresolved: string[] };
  /**
   * Shadows in the active world: the map size in use, one entry per light
   * that got a generator (its kind and how many meshes cast into it), and
   * the lights that asked and were declined, with why.
   */
  shadows: ShadowReport;
  /**
   * Water in the active world (the `water` profile): how many bodies and
   * blockers, how many surfaces drawn and with which material, whether the
   * eye is under a surface, and whether the visitor is swimming now.
   */
  water: WaterReport & { swimming: boolean };
  /**
   * Physics in the active world: whether the engine was asked for, loaded or
   * failed, and how many dynamic, static and kinematic bodies it holds.
   */
  physics: PhysicsReport;
  /** What the world holds on the graphics card, estimated from its models' files, against its budget; null before a model. */
  memory: { bytes: number; budgetBytes: number; ceiling: number } | null;
}

/** What became of one fetched prototype: expanded under its hosts, or omitted and why. */
export interface PrototypeOutcome {
  name: string;
  url: string;
  status: 'composed' | 'omitted';
  reason?: 'ineligible' | 'cap' | 'fetch' | 'parse' | 'integrity' | 'cancelled';
  message?: string;
  /** How many instances expanded. */
  instances: number;
}

/** The action log keeps this many entries; older ones fall off the front. */
const ACTION_LOG_CAP = 200;
/** Messages an html page posts before its world commits are held, up to this many. */
const HELD_HTML_MESSAGES_CAP = 32;

/** Each include with its place in the include tree (IncludeSite.order): `prefix`, then its index; unchanged where the parent's place is unknown. */
function ordered(sites: IncludeSite[], prefix: readonly number[] | undefined): IncludeSite[] {
  return prefix === undefined ? sites : sites.map((s, i) => ({ ...s, order: [...prefix, i] }));
}

/** The gravity a document's own `locomotion` gives, if any. */
function gravityOf(doc: VemlDocument): { gravity?: number } {
  const g = doc.environment.locomotion?.gravity;
  return g !== undefined ? { gravity: g } : {};
}

/** The same, as the gravity in the space of a root world that is not a planet. */
function spaceGravityOf(doc: VemlDocument): { spaceGravity?: number } {
  const g = doc.environment.locomotion?.gravity;
  return g !== undefined ? { spaceGravity: g } : {};
}

/** The empty spawn block used when no world is loaded. */
function emptySpawnState(): WorldSessionState['spawn'] {
  return {
    source: 'origin',
    feet: { x: 0, y: 0, z: 0 },
    yawRad: 0,
    contentCenter: null,
    contentRadius: null,
    contentInView: false,
  };
}

/** The empty background block used when no world is loaded. */
function emptyBackgroundState(): EnvironmentInfo {
  return {
    kind: 'neutral',
    clearColor: { r: 0, g: 0, b: 0, a: 1 },
    hasEnvironmentTexture: false,
    panorama: false,
    fog: { enabled: false, mode: 'none', color: { r: 0, g: 0, b: 0 }, density: 0 },
    defaultLightingProfileApplied: false,
  };
}

export interface WorldSessionOptions {
  engine: AbstractEngine;
  input: LocomotionInputSource;
  /**
   * The world's start document as StraightFour's host fetched it
   * (host/startDocument.ts): the first load of its address reads it instead
   * of fetching, once. StraightFour under a host never fetches its start
   * document itself.
   */
  handedDocument?: HandedDocument;
  /** The no-world (test) scene triple — NEVER enters any registry. */
  noWorld: ActiveView;
  engineKind?: string;
  onProgress?: WorldLoadProgressListener;
  /** Lifecycle events (the feedback surface / embedder seam). */
  onLifecycle?: WorldLifecycleListener;
  /**
   * A line for the Messages panel: the people in the room (worldsync
   * say events) on the `people` channel, a world script's default-level
   * `Logging.Log` on the `world` channel. The default page (`main.ts`) wires
   * this to the stream; an embedder that does not gets no default surface.
   */
  onMessage?: (channel: MessageChannel, kind: string, fields: Record<string, string>) => void;
  /**
   * Told of every fire on a world's bus as it is fired, before any handler
   * runs, with the data it carries. The action log keeps neither the data
   * nor more than its cap, so a watcher that needs either listens here.
   */
  onAction?: (name: string, data: unknown, source: ActionSource) => void;
  /**
   * Where the VIEWER's own files are served from, when that is not
   * the page's folder (a published world at /w/<id> loads the viewer from
   * /webverse/). The default avatar resolves against it. Absent: the page.
   */
  viewerBase?: string;
  /**
   * The name the others see over this visitor's head and in chat.
   * Absent: this browser's kept name, or a new "Anonymous <Animal>".
   */
  visitorName?: string;
  /**
   * The avatar this visitor brings into the room (an https URL of a .glb),
   * which the others draw them in when the world allows. Absent: none.
   */
  visitorAvatar?: string;
  /**
   * A private room's ticket, fetched afresh for every join and re-attach, from
   * the host that served the page. Null: not admitted. Absent: a public room.
   */
  roomTicket?: () => Promise<string | null>;
  /** The visitor's look speed (their menu), read every frame. Absent → 1. */
  lookSpeed?: () => number;
  /**
   * The deployment's ICE servers (the `network.iceServers` setting), read
   * at each world load; set, they replace the document's and the default.
   */
  iceServers?: () => readonly string[];
  /** Test seam: how a rendezvous-aware socket is opened. Default: `openRendezvousAware`. */
  openRendezvous?: typeof openRendezvousAware;
  /** How the code for a world that syncs is fetched (§7); only such a world asks. Default: the `syncChunk` import. */
  syncChunkLoader?: () => Promise<SyncChunkModule>;
  /** What a world may hold on the graphics card (engine/textureBudget.ts): each model is planned against it as it loads. */
  textureBudget?: TextureBudgetHandle;
  /** The visitor's mute and volume (the `sound` setting), read every frame; no world can change them. Absent: on, full. */
  soundSettings?: () => SoundMaster;
  /** How the vehicles profile's code is fetched; only a world that declares it and has a car asks. */
  vehicleChunkLoader?: () => Promise<VehicleChunkModule>;
  /**
   * The visitor's shadow-map size (the `graphics.shadowMapSize` setting),
   * read at each world load; absent → the default. Capped at 2048; 0 turns
   * shadows off.
   */
  shadowMapSize?: () => number;
  /** The most meshes that cast the sun's shadow, largest first (the tier's), read when a world is built and on `qualityChanged`. Absent: all. */
  shadowCasters?: () => number;
  /** How far the sun's shadow reaches, in how many cascades, and the radius under which a mesh casts nothing (the tier's). Absent: the rig's own. */
  shadowDetail?: () => { distance: number; cascades: number; minCasterRadius: number };
  /** Whether the visitor's tier draws ambient occlusion (settings/quality.ts), read once a world is entered and on `qualityChanged`. Absent: never. */
  ambientOcclusion?: () => boolean;
  /** Test seam: the ambient occlusion chunk (default: dynamic `import('./view/ambientOcclusionChunk')`). */
  ambientOcclusionLoader?: () => Promise<AmbientOcclusionModule>;
  /** Told of the visitor's sign-in to edit a world, once for each one, so the shell may name them by it. */
  onSignedIn?: (upstream: string) => void;
  /** Told the styles the world's palette names and how to choose one, each time it is read, so the menu can offer them. */
  onPlacementStyles?: (offer: import('./placements/placementsView').StyleOffer) => void;
  /**
   * The visitor's quality level, read whenever a model with lighter files (VEML §4.4) is loaded and once a frame
   * after: when it changes, the models whose file changes are loaded again in place. Absent, every model loads
   * its own file.
   */
  assetQuality?: () => import('./assetLevels').QualityLevel;
  /** Touch is the visitor's main input, read live; one of the four facts a world's script may learn (§9). Absent: no. */
  touch?: () => boolean;
  /** Test seam: the chunk that brings models to a changed level (default: dynamic `import('./assetLevels')`). */
  assetLevelsLoader?: () => Promise<Pick<typeof import('./assetLevels'), 'settleAssets'>>;
  /** How much a planet draws, from the visitor's quality tier (settings/quality.ts), read as each planet world loads. */
  planetQuality?: () => { chunkRadius: number; maxScreenError: number; farScreenError?: number; keepTiles: number; textures: boolean; sky?: { steps: number; lightSteps: number; cloudOctaves?: number; bloom?: boolean; cloudVolume?: boolean; cloudSteps?: number; cloudLightSteps?: number }; waterReflections?: boolean, waterDepth?: boolean, waterFoam?: boolean, caustics?: boolean, waterMirror?: number, sway?: boolean, blockLight?: boolean, eyeAdaptation?: boolean, sunbeams?: boolean, temporal?: { antialias: boolean; upscale: number }, contactShadows?: boolean, motionBlur?: () => boolean, focus?: () => string, terrainStyle?: () => string, relief?: () => string, things?: () => string };
  /** Test seam: the planet's atmosphere chunk (default: dynamic `import('./planet/atmosphereChunk')`). */
  atmosphereChunkLoader?: () => Promise<import('./planet/planetView').AtmosphereModule>;
  /** Test seam: the planet's clouds chunk (default: dynamic `import('./planet/cloudChunk')`). */
  cloudChunkLoader?: () => Promise<import('./planet/planetView').CloudsModule>;
  /** Test seam: the planet's sun flare and bloom chunk (default: dynamic `import('./planet/sunEffectsChunk')`). */
  sunEffectsChunkLoader?: () => Promise<import('./planet/planetView').SunEffectsModule>;
  /** Test seam: the planet's eye chunk, its adapting and the sun's beams (default: dynamic `import('./planet/eyeChunk')`). */
  eyeChunkLoader?: () => Promise<import('./planet/planetView').EyeModule>;
  /** The code-split look of the view for a world without a planet (`hints:view`); injectable for tests. */
  viewLookLoader?: () => Promise<Pick<typeof import('./view/viewLook'), 'createViewLook'>>;
  /**
   * The `spawn` reserved-param override, pre-parsed from the
   * APP/loader URL by the page consumer (src/main.ts via
   * src/navigation/reservedParams.ts). A SESSION CONSTANT (read once at boot):
   * spawn chain step 3 for every world this session loads. Absent → the chain
   * falls through to origin/auto-frame. A `spawn` inside
   * a `world-url` value is the world's own param and never becomes this.
   */
  spawnOverride?: Vector3;
  /**
   * The origin the page's cookies belong to (`pageOriginOf(location)`). With
   * one, the session opens only worlds from `worldOrigins`, a world from
   * another origin may not name an address on this one, and no request made
   * for such a world carries cookies (src/net/worldRequests.ts). Without one
   * (an embedder with no page, a local file) any world opens.
   */
  pageOrigin?: string;
  /** The origins worlds open from, as the host page lists them. Default: the page's own. */
  worldOrigins?: readonly string[];
  /** A rule in place of the list, as a world frame has: worlds open from the origins it answers true for and no other. */
  opens?: (origin: string) => boolean;
  /** Test seams (unit tier): injected fetch + glTF chunk loader. */
  fetchImpl?: typeof fetch;
  /** §8.3 — per-script LOAD bound override (ms). Default 15 s; the
   * spec requires the bound to exist ("a timed-out script counts as
   * failed"), the value is shell-chosen. Distinct from the sandbox
   * execution deadline. */
  scriptLoadTimeoutMs?: number;
  /** How long to wait for the script engine to start before entering with scripts off (ms). Default SCRIPT_ENGINE_START_MS. */
  scriptEngineStartMs?: number;
  gltfChunkLoader?: BuildWorldOptions['gltfChunkLoader'];
  /** The clock, in milliseconds, that decides how long content has been left behind. Default `performance.now`. */
  now?: () => number;
  /** Sound factory seam (unit tests inject a fake). */
  soundFactory?: BuildWorldOptions['soundFactory'];
  /** Code-split panorama chunk loader seam (unit tests inject a fake). */
  panoramaChunkLoader?: ApplyEnvironmentOptions['panoramaChunkLoader'];
  /** Code-split procedural-sky chunk loader seam (unit tests inject a fake). */
  skyChunkLoader?: ApplyEnvironmentOptions['skyChunkLoader'];
  /** Code-split water material chunk loader seam (unit tests inject a fake). */
  waterChunkLoader?: WaterChunkLoader;
  /** The fog volume chunk's loader seam (unit tests inject a fake). */
  fogVolumeChunkLoader?: FogVolumeChunkLoader;
  /** The marks profile's loader seam (unit tests inject a fake). */
  marksLoader?: () => Promise<Pick<typeof import('./marks/marks'), 'createWorldMarksFor'>>;
  /** The height fog chunk's loader seam (unit tests inject a fake). */
  fogHeightChunkLoader?: FogHeightChunkLoader;
  /** How many fog volumes are drawn at most, read each frame (the quality tier's). Absent: 8. */
  fogVolumeCap?: () => number;
  /** Code-split physics engine chunk loader seam (unit tests inject a fake). */
  physicsChunkLoader?: PhysicsChunkLoader;
  /** Code-split planet system loader seam (the `planet` profile; unit tests inject a fake). */
  planetLoader?: () => Promise<Pick<typeof import('./planet/planetSystem'), 'createPlanetSystem'>>;
  /**
   * Whether a world's scene is drawn about the eye (engineChoice.ts `WORLD_SCENE_OPTIONS`). Every world's is: false
   * is for comparing against a scene drawn about the world's origin.
   */
  floatingOrigin?: boolean;
  /** Code-split planet view loader seam (the `planet` profile; unit tests inject a fake). */
  planetViewLoader?: () => Promise<typeof import('./planet/planetView')>;
  /** Test seam: the placements view module, and the seams it takes (a pass flow, a socket, storage). */
  placementsViewLoader?: () => Promise<typeof import('./placements/placementsView')>;
  placementsSeams?: Partial<Pick<import('./placements/placementsView').PlacementsViewOptions, 'passFlow' | 'ownerPort' | 'openSocket' | 'keep' | 'pending' | 'shellSignIn' | 'shellBase' | 'redirectUri' | 'openWindow' | 'visitorKeys' | 'say' | 'pictureOf'>>;
  /** Where the visitor is on a planet, as its world URL's arrival fragment, about once a second while they move: the host keeps it in the address. */
  onPlanetPlace?: (fragment: string) => void;
  /**
   * The code-split QuickJS sandbox chunk loader seam. Defaults to
   * `() => import('../sandbox/sandboxChunk')` (the dynamic import that
   * CODE-SPLITS the ~1 MB QuickJS-WASM stack — a scriptless world never calls
   * it, so it never pays for it). Unit tests inject a fake `SandboxModule`.
   */
  sandboxLoader?: SandboxLoader;
  /**
   * The `LocalStorage` backend for world scripts (persistent; each world
   * gets only its own source's values, sourceStorage.ts). The page consumer
   * supplies browser `localStorage`
   * (src/main.ts / src/boot/selfBootCore.ts); the sandbox reaches it ONLY
   * through the host bridge (deny-by-default), namespaced under `webverse:ls:`.
   * Absent → `LocalStorage.*` is a safe no-op (the node/unit default).
   */
  localStorage?: LocalStorageBackend;
  /**
   * Who asks the visitor about a 4.0 world's capabilities (§9): the feedback
   * surface in a page. Absent, nothing can be granted beyond what is
   * remembered — the default is nothing.
   */
  consent?: ConsentHost;
  /** Where the visitor's answers are remembered per site (the page's localStorage). Absent, for the session only. */
  consentStore?: LocalStorageBackend;
  /**
   * The navigation seam for `World.LoadWorld`/`World.LoadWebPage`.
   * The page consumer supplies `(url) => void navigation.navigate(url)`
   * (src/main.ts / src/boot/selfBootCore.ts) so a SCRIPT-initiated navigation
   * routes through the SAME NavigationController the portals use (script nav
   * == portal nav == hash nav — one code path). Absent → `World.LoadWorld` is a
   * safe no-op (unit tests / an embedder that wires no navigation).
   */
  navigate?: (url: string) => void;
  /**
   * The live DESKTOP input-state source for the `Input` polling API
   * (`GetMoveValue`/`GetLookValue`/`GetKeyValue`/`IsVR`). The page consumer
   * (`src/main.ts`/`src/boot/selfBootCore.ts`) supplies it over the EXISTING
   * `desktopInput`/`firstPersonController`/xr state; forwarded to the script
   * Entity host. Absent → the polling defaults to zero/false (unit/embedder).
   */
  scriptInput?: ScriptInputStateProvider;
  /**
   * The DOM that hosts an `html` entity's embedded page (VEML 4.0 §4.6).
   * Absent — a headless embedder — html entities build their quad only and
   * report a degraded gap.
   */
  htmlHost?: HtmlHost;
  /** Test seam: the chunk that places pages on the screen (default: dynamic `import('./htmlScreen')`). */
  htmlScreenLoader?: () => Promise<Pick<typeof import('./htmlScreen'), 'createHtmlScreens'>>;
  /** Test seam: the chunk for pages a script makes (default: dynamic `import('./htmlPages')`). */
  htmlPagesLoader?: () => Promise<Pick<typeof import('./htmlPages'), 'createHtmlPages'>>;
  /**
   * The live immersive-vr presenting state (the xr session). The
   * per-frame `updateFollowers` reads it for the VR-vs-camera-attach precedence:
   * while presenting, the WebXRCamera owns the view → a camera-attach is
   * suspended (entity-followers still run). Absent → treated as `false`.
   * Both boots supply it.
   */
  isPresenting?: () => boolean;
  /**
   * Under a host, the port it gave at start: a frame with no rights cannot save a file itself, so a world's file is
   * handed to the host on it, and the host asks the visitor (files/hostSave.ts). Absent: the page saves for itself.
   */
  fileHost?: HostSavePort;
  /**
   * The head's pose while presenting in VR (null otherwise): what the
   * others in the room are shown of this visitor instead of the desktop feet.
   */
  headPose?: () => { position: { x: number; y: number; z: number }; yaw: number } | null;
  /**
   * The embedder settings layer (the session-creation seam
   * `__webverse.applySettings` also updates live via `session.applySettings`),
   * session-scoped and never persisted. Only the `locomotion` slice is
   * consulted here (`forceFlyToggle`/`autoJumpOnHold`) — `bindings` is the
   * page consumer's `createDesktopInput` concern (src/main.ts /
   * src/settings/shellSettings.ts), not this session's.
   */
  settings?: PartialShellSettings;
}

export interface WorldSession {
  active(): ActiveView;
  /**
   * Fetch + parse + build. Returns the parse result (same contract as
   * src/veml/loadWorld — document problems land in the report, never a
   * rejection); an `ok: false` result changes nothing scene-side.
   * Overlapping calls are serialized (single active world).
   */
  loadWorld(url: string): Promise<VemlParseResult>;
  /**
   * Load a world from an HTML STRING already in hand (the self-boot
   * INLINE path: the running page's OWN serialized source). Same build half as
   * `loadWorld` (generation guard, load-then-swap, lifecycle events), but the
   * fetch step is replaced by the inert parse of the passed string
   * (`parseInlineWorldDocument`). `worldDocUrl` is the page URL — relative refs
   * inside the markup resolve against it. Serialized through the same op-queue.
   */
  loadInlineWorld(htmlText: string, worldDocUrl: string): Promise<VemlParseResult>;
  /** Dispose every registry entity (count → 0) and restore the test scene. */
  unloadWorld(): void;
  /**
   * Advance host-driven sandbox time by `deltaMs` (the render-loop
   * hook: script timers run on the frame clock, never on wall-clock timers). Flushes the active world's deferred callbacks + fires
   * its `setInterval`/`setTimeout` timers. No-op when no world / no scripts.
   * Deadline-guarded internally so a runaway callback cannot stall a frame.
   * `drawsFrame` false: this frame is not drawn, so no `Time.OnFrame` callback runs.
   */
  tickScripts(deltaMs: number, drawsFrame?: boolean): void;
  /**
   * The per-frame CAMERA & RIG FOLLOWER loop (the third-person
   * camera chain). Called from the render loop AFTER `tickScripts` and the
   * controller/xr tick, BEFORE `scene.render()`, so followers reflect this
   * frame's script-driven entity poses + the current camera/rig pose. No-op
   * when no world / no script host. Delegates to the active world's
   * `entityApi.updateFollowers`.
   */
  updateFollowers(): void;
  /**
   * The per-frame CHARACTER MOTION integrator (the KINEMATIC `Jump`
   * arc + SURFACE-mode gravity). Called from the render loop AFTER `tickScripts`
   * (so a script `Move`/`Jump` this tick is reflected) and BEFORE
   * `updateFollowers` (so the camera/rig follows the character's post-gravity
   * position). No-op when no world / no script host. Never throws. Delegates to
   * the active world's `entityApi.updateCharacters`.
   */
  updateCharacters(deltaMs: number): void;
  /**
   * The per-frame water tick (the `water` profile): the waves move, the bed
   * under each surface is re-read when the walkable set changes, and the
   * view tints when the eye is under a surface. Called from the render loop
   * after `updateCharacters`. No-op with no world. Never throws.
   */
  updateWater(deltaMs: number): void;
  /**
   * The per-frame physics hook: the visitor's capsule follows the feet and
   * new walkable meshes become static ground. The simulation itself steps in
   * the scene's render. No-op with no world or no engine. Never throws.
   */
  updatePhysics(deltaMs: number): void;
  /**
   * The per-frame SYNC tick: the active world's WorldSync session sends
   * our pose at its cadence, walks the others' mirrors toward their targets and
   * times its reconnect ladder. Called from the render loop AFTER `tickScripts`
   * and `updateCharacters` (so this frame's pose is what goes out). No-op when
   * no world / no session. Never throws (a session failure must not break the
   * render loop). Delegates to the active world's `worldsync.tick`.
   */
  updateSync(deltaMs: number): void;
  /**
   * The render-loop hook for `lod` (§4.10): each lod shows the level for the
   * camera's distance, building a level the first time it is needed. Never
   * throws.
   */
  updateLod(): void;
  /**
   * The render-loop hook for a planet world (the `planet` profile): its
   * floating origin, its zoom, and which terrain tiles to show and fetch.
   * No-op for a world that is not a planet. Never throws.
   */
  updatePlanet(deltaMs: number): void;
  /** Resolves once every lod level build started so far has finished. */
  lodIdle(): Promise<void>;
  /**
   * Forget what the visitor allowed or blocked for `origin` (the active
   * world's by default), so the next load asks again (§9). The world now
   * running keeps its answers.
   */
  forgetConsent(origin?: string): void;
  /**
   * The render-loop hook for declared bounds (§4.8): whatever waits behind a
   * box the camera now sees from near enough starts loading. Never throws.
   */
  updateDeferred(): void;
  /** Resolves once every deferred load started so far has finished. */
  deferredIdle(): Promise<void>;
  /** Resolves once the active world's sync session, if it declares one, has started (its code is fetched on demand). */
  syncIdle(): Promise<void>;
  /**
   * The active world's portal candidates (link-carrying entities
   * with pickable meshes); empty when no world is loaded. The page-level portal
   * interaction (src/main.ts) reads this each frame to re-target the live world.
   */
  portals(): readonly PortalEntry[];
  /**
   * The active world's WALKABLE-GROUND meshes (`registry.
   * walkableMeshes()` — the SAME set desktop grounding uses; sky/backdrop/
   * photodome/UI are excluded by construction). Empty when no world is loaded.
   * The VR `teleport` pointer (src/xr) reads this each presenting frame so
   * teleport targets ground meshes ONLY (never sky/backdrop).
   */
  walkableMeshes(): readonly AbstractMesh[];
  /** The fog profile's volumes the active world places, and how many were drawn last frame; zeros before their chunk arrives. */
  fogVolumeCounts(): { placed: number; drawn: number };
  /** Live snapshot object (stable identity; mutated on lifecycle changes). */
  state(): WorldSessionState;
  /** The session's autoplay gesture gate (main.ts arms DOM here). */
  audioGate(): AudioGestureGate;
  /**
   * The ACTIVE world's parsed `<inputevent>` list (`[]` when no
   * world / none). The page-level `scriptInputDispatcher` reads this to build
   * its event-name→handler map, re-targeting the live world.
   */
  worldInputEvents(): readonly VemlInputEvent[];
  /**
   * The ACTIVE world's parsed `<controlflags>` (`undefined` when no
   * world / none declared). The XR session reads this at enter to resolve the VR
   * locomotion config (comfort defaults applied downstream).
   */
  worldControlFlags(): VemlControlFlags | undefined;
  /**
   * An identity token for the active world. Changes on every
   * successful load/unload — the dispatcher rebuilds its handler map on change
   * and BAILS mid-drain if a handler navigated away (reentrancy safety).
   */
  worldToken(): unknown;
  /**
   * Dispatch a substituted `<inputevent>` handler expression into
   * the active world's sandbox (fire-and-forget; a handler throw is logged +
   * dropped-not-fatal). No-op when no scripted world is active.
   */
  dispatchScriptEvent(expr: string): void;
  /**
   * The entity-hit at a canvas point, via the REUSED portal
   * raycast over the active registry → the hit entity's registry id, or null.
   * `locked` selects the crosshair-centre ray vs the cursor-unproject ray. The
   * hit crosses to script as an id STRING (handle-as-id) — never a live node.
   */
  pickScriptEntityAt(x: number, y: number, locked: boolean): string | null;
  /**
   * The entity a ray hits, by registry id, from the same candidate set a
   * desktop click uses (every loaded entity with meshes, a button's pickable
   * plane included); null for a miss or no world. A VR controller aims with
   * this, so its trigger reaches what a mouse click reaches.
   */
  pickEntityAlongRay(ray: Ray): string | null;
  /**
   * Whether a press on that entity does anything: it has an on-click, it is part of a car, or the world has
   * bound the press to an action of its own and so hears every one.
   */
  pressDoesSomething(id: string): boolean;
  /**
   * A click landed on entity `id`: if it is a `button` carrying
   * `on-click-event`, fire that handler (`Handler("<id>")`). No-op otherwise.
   */
  dispatchEntityClick(id: string): void;
  /**
   * The quality tier changed while a world is open: what cannot follow on its own (the shadow map's size and the
   * casters) follows now. A model's lighter files and the fog volumes are read every frame and follow by themselves.
   */
  qualityChanged(): void;
  /**
   * A VEML 4.0 §8.2 input happened (`interact`, `use`, `move`, `look`, or an
   * optional `zoom` or `drag`). Looked up in the active world's input bindings: a built-in
   * (`veml.*`) is the client's own and is only logged; the document's own action
   * is fired on the bus from the `input-binding` source. No-op without a world.
   */
  coreInput(input: BindableInput, data: unknown, meta?: { pointerFree?: boolean }): void;
  /**
   * The visitor pressed on the active world (a pointer's button, a tap, a controller's trigger or grip). A world's
   * file dialog must follow one (script-interface §9.1); `free`, the click that takes the pointer, is not one.
   */
  notePress(free: boolean): void;
  /** Whether the active world binds `input`: the optional inputs are not even queued for a world that does not. */
  isInputBound(input: BindableInput): boolean;
  /**
   * Which locomotion inputs the CLIENT still drives: false for an input the
   * active document bound to its own action (§8.2 — the document took `move`,
   * so the controller no longer walks on it). Both true with no world.
   */
  locomotionGate(): { move: boolean; look: boolean };
  /**
   * The per-frame html-surface placement: each `html` entity's iframe
   * follows its quad's projection (hidden when behind the viewer / off canvas),
   * and yields pointer events while the pointer is locked. Called from the
   * render loop AFTER the camera moved for the frame. No-op without a world.
   */
  updateHtmlSurfaces(pointerLocked: boolean): void;
  /**
   * Drop the declared worldsync transport from this side, no bye,
   * so the session's reconnect can be watched healing. False when the
   * active world has no live transport.
   */
  dropSync(): boolean;
  /** Say a line to the room. False when no session, or nothing to say. */
  chat(text: string): boolean;
  /** Present the visitor to the room again, by this name and avatar. False when no session is attached. */
  present(name: string | undefined, avatar: string | undefined): boolean;
  /** Who is here, by name, the viewer marked. Empty when no session. */
  messagesMembers(): Array<{ name: string; self: boolean }>;
  /**
   * §5.1 fly-toggle gating: attempt to flip the active view's
   * fly mode. Allowed when the loaded world's `<navigation modes>` includes
   * "fly", OR the world declares no restriction at all (no `<navigation>`,
   * or `<navigation>` with no `modes` attribute — the unrestricted
   * default), OR `override.forceFlyToggle` /the current
   * embedder settings' `locomotion.forceFlyToggle` is true — the user's
   * override always wins, never the reverse (§5.1's substitution latitude
   * runs one way). Returns whether it flipped; false when disallowed.
   */
  attemptFlyToggle(override?: { forceFlyToggle?: boolean }): boolean;
  /** Flying is allowed in the active world (its `modes`, or the override): the touch Fly button's rule. */
  flyAllowed(override?: { forceFlyToggle?: boolean }): boolean;
  /** The visitor is flying now. */
  isFlying(): boolean;
  /**
   * The active world's client hints (profiles/client-hints.md): one
   * object for the session's life, reloaded with each world. The boot paths
   * read it for the touch buttons, chat and the menu.
   */
  hints(): ClientHints;
  /**
   * Merge a partial settings object into the embedder layer (the
   * SAME layer `createWorldSession({ settings })` seeds): session-scoped,
   * never persisted, always wins over the persisted user layer. Only
   * `locomotion` is consulted by this session; `bindings` is the page
   * consumer's concern.
   */
  applySettings(partial: PartialShellSettings): void;
  dispose(): void;
}

export { DEFAULT_SUN_SHADOW_TAG } from './environment/defaultLook';

interface ActiveWorld extends ActiveView {
  registry: ReturnType<typeof createEntityRegistry>;
  /** The world's water: surfaces, the volume test the controller asks, the underwater tint. */
  water: WaterHandle;
  /** The fog profile's volumes, drawn nearest first up to the tier's cap. */
  fogVolumes: FogVolumesHandle;
  /** The world's fog with its height and patches, where it has them. */
  worldFog: { dispose(): void };
  /** The world's physics rig: bodies for Physical entities, the engine loaded on first demand. */
  physics: PhysicsRig;
  /** The resolved entry pose + entity-mesh extents for framing. */
  spawn: ResolvedSpawn;
  /** The world-owned environment (disposed with the world). */
  environment: AppliedEnvironment;
  /**
   * The QuickJS sandbox (present only for a world with `<script>`
   * entries). Disposed with the world: a leaked runtime across worlds
   * would make memory grow with every navigation instead of plateauing.
   */
  sandbox?: Sandbox;
  /** The parsed `<inputevent>` list (the dispatcher's source). */
  inputEvents: readonly VemlInputEvent[];
  /** The parsed `<controlflags>` (VR locomotion config source). */
  controlFlags?: VemlControlFlags;
  /** The parsed `<navigation>` (§5.1 fly-toggle gating + walk-speed source). */
  navigation?: VemlNavigation;
  /** Registry-id → `on-click-event` handler name (button entities). */
  entityOnClick: Map<string, string>;
  /**
   * `on-load-event` dispatch EXPRESSIONS (`Handler("id")`) queued
   * after the scripts ran, fired ONCE on the next `tickScripts`. Consumed
   * (spliced) on drain.
   */
  pendingOnLoad: string[];
  /** Whether the world has had its first tick, the last part of its load (its `on-load` handlers run in it). */
  ticked?: boolean;
  /**
   * The VEML 4.0 action bus (§8.1) — every world has one, scripted or not,
   * because input bindings and html messages fire on it with no script.
   */
  actions: ActionBus;
  /** The effective input → action map (§8.2 defaults overlaid by the document). */
  bindings: Map<BindableInput, string>;
  /**
   * 4.0 `on-load` ACTIONS queued after the scripts ran, fired ONCE on the first
   * `tickScripts` with `{entity: id}` — the §8.3 ordering rule. Spliced on drain.
   */
  pendingOnLoadActions: Array<{ action: string; entityId: string }>;
  /** The built `html` surfaces (§4.6): projected each frame, messages routed. */
  htmlSurfaces: HtmlSurface[];
  /**
   * The script Entity/Camera host (present only for a world with
   * `<script>` entries). Holds the CAMERA & RIG FOLLOWER state + the per-frame
   * `updateFollowers` loop (the third-person camera chain). GC'd with the world
   * (no cross-world following; a nav tears it down).
   */
  entityApi?: EntityApiHost;
  /**
   * The declared worldsync session, when the document names
   * one this shell can use. Torn down FIRST (bye, close, mirrors gone).
   */
  worldsync?: WorldsyncSession;
  /** The built `lod`s (§4.10), switched by `updateLod`. */
  lods: LodHandle[];
  /** The `planet` profile's planets, when the world is or includes one, and the wheel listener their zoom uses. */
  planet?: import('./planet/planetSystem').PlanetSystem;
  planetWheelOff?: () => void;
  /** Gives back the look of the view the world asked for (client-hints profile, `hints:view`), and stops listening for one. */
  viewLookOff?: () => void;
  /** Ambient occlusion over the view, on where the visitor's tier draws it; set once the world is entered. */
  ambientOcclusion?: AmbientOcclusionSwitch;
  /** Stops following the world's near, far, field of view and shadow reach, and gives back the engine's depth buffer. */
  viewCameraOff?: () => void;
  /** The world's own cameras (script-interface §6.2). */
  worldCameras?: WorldCameras;
  /** Removes the world's lines, points and labels (the marks profile), arrived or still on their way. */
  marksOff?: () => void;
  /** The world's placements (client-hints profile, `hints:placements`), when the document names a store. */
  placements?: import('./placements/placementsView').PlacementsView;
  /** The world's shadow rig: its generators and casters, reported in `state().shadows`. */
  shadows: ShadowRig;
  /** Builds a lod level the first time it is needed; set once the world is entered. */
  buildLodLevel?: (lod: LodHandle, level: number) => Promise<void>;
  /** What waits behind declared bounds (§4.8), released by `updateDeferred`. */
  deferred: DeferredItem[];
  /** The world's sounds, once a sound has been made (their code is fetched then). */
  sounds?: WorldSounds;
  /** The world's cars (the vehicles profile), once their code has arrived. */
  vehicles?: Vehicles & { carOf(entityId: string): string | undefined };
  /** Every model loaded so far, by entity id, so a lod level out of use can let its models go. */
  releasables: Map<string, ReleasableModel>;
}

/** One thing waiting behind a declared box, and how to start it. */
interface DeferredItem {
  entry: WorldSessionState['deferred'][number];
  box: WorldBox;
  start: () => Promise<void>;
  /** The load in flight once started, for anything that must wait on it. */
  promise?: Promise<void>;
  /** A model's: lets it go, and brings it back. */
  release?: (keep?: (entityId: string) => boolean) => boolean;
  reload?: () => Promise<void>;
  /** When the visitor was last seen go beyond the far distance, while they have stayed there. */
  farSince?: number;
}

/** The stable no-world sentinel for `worldToken()`. */
const NO_WORLD_TOKEN = Symbol('no-world');

/**
 * Build the entity-hit aim ray, REUSING the portal-picking model
 * (crosshair-forward when pointer-locked; unproject-through-cursor when
 * unlocked). Mirrors `portalInteraction`'s ray-source (CSS px → render px). The
 * geometric intersection is the shared `pickEntity`/`pickPortal` core — this is
 * only the ray SOURCE.
 */
function buildScriptAimRay(
  camera: TargetCamera,
  engine: AbstractEngine,
  x: number,
  y: number,
  locked: boolean,
): Ray {
  if (locked) {
    // Crosshair: camera centre along forward (pointer lock has no cursor) —
    // the SAME idiom as portalInteraction.buildRay (the locked model).
    const origin = camera.globalPosition.clone();
    const dir = camera.getDirection(Vector3.Forward());
    return new Ray(origin, dir.normalize(), PORTAL_MAX_REACH_M);
  }
  const rw = engine.getRenderWidth();
  const rh = engine.getRenderHeight();
  const canvas = engine.getRenderingCanvas();
  const cw = canvas?.clientWidth || rw;
  const ch = canvas?.clientHeight || rh;
  const px = (x / cw) * rw;
  const py = (y / ch) * rh;
  const view = camera.getViewMatrix();
  const proj = camera.getProjectionMatrix();
  const id = Matrix.Identity();
  const near = Vector3.Unproject(new Vector3(px, py, 0), rw, rh, id, view, proj);
  const far = Vector3.Unproject(new Vector3(px, py, 1), rw, rh, id, view, proj);
  const dir = far.subtract(near).normalize();
  return new Ray(near, dir, PORTAL_MAX_REACH_M);
}

/**
 * The entities a click or a controller ray can hit: every loaded,
 * non-disposed entity owning at least one mesh, the same set the portal
 * picker draws from. UI buttons register their pickable plane as `rootNode`,
 * not in `meshes` (signage is non-walkable), so a pickable root mesh counts.
 * What is not solid is passed through unless it has a link or an on-click (§4.1).
 */
function pickableEntities(world: ActiveWorld): { id: string; meshes: readonly AbstractMesh[] }[] {
  return world.registry.pickCandidates((id) => world.entityOnClick.has(id));
}

/**
 * Walk the parsed entity tree and collect the `on-load-event` +
 * button `on-click-event` handlers, resolving each entity to its REGISTRY id
 * (explicit VEML `id`, else the first-tag match — buildWorld registers with
 * `id: entity.id`, so an id'd entity's registry id IS its VEML id). An entity
 * that did not build (degraded/errored/tagless-skipped) resolves to `undefined`
 * and is skipped. On-load expressions are `Handler("<id>")` (fired once next
 * tick); on-click is stored id→handler for the click path.
 */
function collectEntityHooks(
  entities: readonly VemlEntity[],
  registry: ReturnType<typeof createEntityRegistry>,
  entityOnClick: Map<string, string>,
  pendingOnLoad: string[],
  pendingOnLoadActions: Array<{ action: string; entityId: string }>,
): void {
  for (const entity of entities) {
    const built =
      entity.id != null && entity.id !== ''
        ? registry.get(entity.id)
        : entity.tag != null && entity.tag !== ''
          ? registry.findByTag(entity.tag)
          : undefined;
    if (built) {
      const idLiteral = JSON.stringify(built.id);
      if (typeof entity.onLoadEvent === 'string' && entity.onLoadEvent !== '') {
        pendingOnLoad.push(`${entity.onLoadEvent}(${idLiteral})`);
      }
      // The 4.0 form is an ACTION on the bus (§8.1), fired after the scripts
      // (§8.3) — never a call into the sandbox.
      if (typeof entity.onLoadAction === 'string' && entity.onLoadAction !== '') {
        pendingOnLoadActions.push({ action: entity.onLoadAction, entityId: built.id });
      }
      const onClick = (entity as { onClickEvent?: string }).onClickEvent;
      if (entity.type === 'button' && typeof onClick === 'string' && onClick !== '') {
        entityOnClick.set(built.id, onClick);
      }
    }
    if (entity.children.length > 0) {
      collectEntityHooks(entity.children, registry, entityOnClick, pendingOnLoad, pendingOnLoadActions);
    }
  }
}

/** The includes under `entities`, in document order, each with the registry id of the entity carrying it. */
function includeSitesOf(
  entities: readonly VemlEntity[],
  registry: ReturnType<typeof createEntityRegistry>,
): IncludeSite[] {
  const sites: IncludeSite[] = [];
  const walk = (list: readonly VemlEntity[]): void => {
    for (const entity of list) {
      if (entity.include !== undefined) {
        const built =
          entity.id != null && entity.id !== ''
            ? registry.get(entity.id)
            : entity.tag != null && entity.tag !== ''
              ? registry.findByTag(entity.tag)
              : undefined;
        sites.push({
          entityId: built?.id ?? '',
          href: entity.include.raw,
          url: entity.include.resolved,
          ...(entity.include.integrity !== undefined ? { integrity: entity.include.integrity } : {}),
          ...(entity.tag !== undefined && entity.tag !== '' ? { carrierTag: entity.tag } : {}),
        });
      }
      if (entity.children.length > 0) walk(entity.children);
    }
  };
  walk(entities);
  return sites;
}

/** A host entity whose `instance`s wait on a fetched definition (§6.4). */
interface InstanceSite {
  /** The host's registry id (`''` when the host did not build). */
  hostId: string;
  instances: Array<{ prototype: string; bindings: Record<string, string> }>;
}

/** The hosts under `entities` with pending instances, in document order. */
function instanceSitesOf(
  entities: readonly VemlEntity[],
  registry: ReturnType<typeof createEntityRegistry>,
): InstanceSite[] {
  const sites: InstanceSite[] = [];
  const walk = (list: readonly VemlEntity[]): void => {
    for (const entity of list) {
      if (entity.pendingInstances !== undefined && entity.pendingInstances.length > 0) {
        const built =
          entity.id != null && entity.id !== ''
            ? registry.get(entity.id)
            : entity.tag != null && entity.tag !== ''
              ? registry.findByTag(entity.tag)
              : undefined;
        sites.push({ hostId: built?.id ?? '', instances: entity.pendingInstances });
      }
      if (entity.children.length > 0) walk(entity.children);
    }
  };
  walk(entities);
  return sites;
}

/**
 * §6.2: an included document contributes entities only. Say what it declared
 * that the client is leaving alone, once per document.
 */
function warnInertIncludeSurfaces(child: VemlDocument, url: string): void {
  const inert: string[] = [];
  const scripts = child.metadata.scripts.length;
  const bindings = child.metadata.inputBindings?.length ?? 0;
  if (scripts > 0) inert.push(`${scripts} script(s)`);
  if (bindings > 0) inert.push(`${bindings} input-binding(s)`);
  if (child.metadata.synchronizationServices.length > 0) inert.push('its synchronization declaration');
  if (child.environment.locomotion !== undefined) inert.push('its locomotion settings');
  if (inert.length > 0) {
    log.warn(
      `[webverse] include ${url}: ${inert.join(', ')} not applied — an included document contributes entities only (§6.2)`,
    );
  }
}

/** A world load's stage, marked in the page's performance timeline (`webverse:<stage>`), for a slow start to be read. */
function markStage(stage: string): void {
  try {
    performance.mark(`webverse:${stage}`);
  } catch {
    // No timeline here: nothing to mark.
  }
}

export function createWorldSession(options: WorldSessionOptions): WorldSession {
  const { engine, input, noWorld, engineKind } = options;

  // Which worlds open here, and what one may ask the network for.
  const rules = createWorldRules(options);
  // The avatar people are drawn with is the VIEWER's asset, not the world's:
  // resolved against where the viewer was loaded from (against the page of a
  // published world it would be /w/avatars/…, a 404, and nobody would be
  // drawn), and absent (presence only) where there is no page at all.
  const shellAvatar = viewerAssetUrl(
    'avatars/default.glb',
    options.viewerBase,
    typeof document !== 'undefined' ? document.baseURI : undefined,
  );
  // The avatar the visitor wears: the world page's, else the one kept for them in the visitor area.
  const ownAvatar = options.visitorAvatar ?? visitorAvatar(hostStore('visitor'));
  // That avatar, and the one the host says the visitor wears, are named by
  // the client and its page, not by a world: no world is refused them.
  const accessFor = (worldUrl: string) =>
    rules.accessFor(worldUrl, options.fetchImpl, [shellAvatar, ownAvatar].filter((u) => u !== undefined));
  // The access of the world being built, and then of the world entered. Until
  // there is one, that of a world from nowhere: no cookies, and not this page's origin.
  let access = accessFor('about:blank');
  /** Where the document of the world being built, and then entered, came from: what its includes are judged against. */
  let worldAt = 'about:blank';
  /**
   * Whether `address` is in another address space (this machine, the local network, or public) than the world.
   * A child never gains capabilities from its parent (§5.12): a world on this machine or the visitor's network runs
   * in a frame that may reach that space, so no document from anywhere else is composed into it, and a public world
   * composes none from the visitor's machine or network. Asked of every document that shapes the world after its
   * root (an include, an href prototype, a manifest), of the address as given and again of where it came from.
   */
  const outsideWorld = (address: string): boolean => {
    const space = addressSpaceOfUrl(address);
    return space === undefined || space !== addressSpaceOfUrl(worldAt);
  };
  /**
   * Whether another visitor's avatar may be asked for inside this world's frame. It is that visitor's choice, not
   * the world's. In a world on this machine or the visitor's network, whose frame may reach that space, only the
   * world's own origin is taken: any other address, in that space or named publicly (a public name can resolve to
   * this machine), would let a peer aim the frame's grant. A public world's frame has no grant, and takes any
   * avatar not in another address space (`outsideWorld`).
   */
  const peerAvatarAllowed = (url: string): boolean => {
    if (addressSpaceOfUrl(worldAt) === null) return !outsideWorld(url);
    let own = false;
    try {
      own = new URL(url).origin === new URL(worldAt).origin;
    } catch {
      own = false;
    }
    if (own) peerAvatarsHeld.add(url);
    return own;
  };
  const outsideMessage = (what: string, address: string): string =>
    `${what} ${address} refused: it is in another address space than the world (this machine, the local network, or public)`;
  /**
   * Other visitors' avatars taken in a world on this machine or the visitor's network (`peerAvatarAllowed`). They
   * are fetched with redirects refused, the size check and the model alike, so a redirect on the world's own server
   * cannot pass a peer's request on to another address under the frame's grant.
   */
  const peerAvatarsHeld = new Set<string>();
  const worldFetch: typeof fetch = (input, init) => {
    const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return access.fetch(input, peerAvatarsHeld.has(address) ? { ...init, redirect: 'error' } : init);
  };

  let activeWorld: ActiveWorld | undefined;
  let generation = 0;
  // The visitor's latest press, and the world it was made on: a press on one world opens no dialog for the next.
  let lastPress: { id: number; at: number; world: unknown } | null = null;
  /** The world the latest click that only let the visitor look around landed on: what a refusal for want of a press names. */
  let lastFreeOn: unknown = null;
  let opQueue: Promise<unknown> = Promise.resolve();
  let disposed = false;
  // The embedder settings layer: seeded by `options.settings`,
  // updated live by `applySettings` (session-scoped, never persisted).
  let embedderSettings: PartialShellSettings | undefined = options.settings;
  // The world's say over the visitor-facing features; reloaded per world.
  const hints = createClientHints();
  const chatListeners = new Set<(name: string, text: string) => void>();
  const peopleHost: PeopleScriptHost = {
    hintsGet: (name) => hints.get(name),
    hintsSet: (name, value) => hints.set(name, value),
    chatPost: (text) => {
      if (!options.onMessage) return false;
      options.onMessage('world', 'post', { text });
      return true;
    },
    onChat: (cb) => {
      chatListeners.add(cb);
      return () => chatListeners.delete(cb);
    },
    // The dock is the placements view's bar: a world with no store has none.
    dock: () => activeWorld?.placements,
    worldos: () => activeWorld?.placements?.worldos,
  };

  // Session-scoped autoplay gesture gate: gesture state PERSISTS across worlds
  // (once the user interacts, later worlds' autoplay may start immediately).
  const gate = createAudioGestureGate();
  const audioGestures = gate;
  // Audio entities built for the CURRENT world (rebuilt each load, cleared on
  // unload). Holds the live sound handle so state() reads isPlaying fresh.
  let audioBuilt: AudioBuiltInfo[] = [];
  // The CURRENT world's capability report (set at build commit,
  // reused as-is; the report is fixed once the world is built). Cleared on
  // unload so a stale report never survives into the next world.
  let capabilityReport: CapabilityReport = emptyCapabilityReport();
  // The CURRENT world's script report (chunk-loaded/scripts/errors/
  // testLog). Set at load, cleared on unload so a stale report never survives.
  let scriptReport: ScriptReport = emptyScriptReport();

  // Lifecycle emission is observability, not control flow: a
  // throwing listener must never break world loading (same never-throws
  // posture as emitProgress).
  const emitLifecycle = (event: WorldLifecycleEvent): void => {
    // The observable failure state rides the lifecycle, so every
    // emit site (parse failure, build throw, the model-world asset failure)
    // records it the same way, and a new load clears it.
    if (event.kind === 'load-started') state.lastFailure = null;
    if (event.kind === 'load-failed') {
      const first = event.errors[0];
      state.lastFailure = {
        url: event.url,
        kind: first?.kind ?? 'fatal',
        message: first?.message ?? 'load failed',
      };
    }
    if (!options.onLifecycle) return;
    try {
      options.onLifecycle(event);
    } catch (err) {
      log.warn('[webverse] lifecycle listener threw:', err);
    }
  };

  const state: WorldSessionState = {
    loaded: false,
    url: null,
    registryCount: 0,
    entities: [],
    progressLog: [],
    lastFailure: null,
    sync: null,
    audioGestured: false,
    audio: [],
    capabilities: emptyCapabilityReport(),
    spawn: emptySpawnState(),
    background: emptyBackgroundState(),
    scriptReport: emptyScriptReport(),
    actionLog: [],
    includes: { settled: false, entries: [] },
    prototypes: { settled: false, entries: [] },
    lods: [],
    consent: { origin: null, entries: [] },
    deferred: [],
    manifest: { url: null, status: 'unused', unresolved: [] },
    shadows: emptyShadowReport(),
    water: { ...emptyWaterReport(), swimming: false },
    physics: emptyPhysicsReport(),
    memory: null,
  };
  const consentLedger = createConsentLedger(options.consentStore);
  /** Level builds still running, so a caller (a test, a harness) can wait for them. */
  const lodBuilds = new Set<Promise<void>>();
  /** Deferred loads still running, likewise. */
  const deferredLoads = new Set<Promise<void>>();
  /** The active world's sync session on its way, for `syncIdle`. */
  let syncStarting: Promise<unknown> = Promise.resolve();
  /**
   * Whether a script may move an entity now (VEML §7): false while another visitor moves a shared one. Every world's
   * script host asks this; the world's sync session answers once it has started, and nothing is refused before.
   */
  let syncGate: (id: string) => boolean = () => true;
  /** The visitor's mute and volume, now. */
  const soundMaster = (): SoundMaster => options.soundSettings?.() ?? { muted: false, volume: 1 };
  /**
   * The world being built's sounds: fetched the first time it makes one (a model's, or a script's from a file), and
   * kept on the world. A world that makes none never fetches them.
   */
  let worldSoundsLoad: Promise<WorldSounds> | undefined;
  let worldSoundsNow: WorldSounds | undefined;
  /** The world they belong to, once it is entered: sounds made while it was being built wait for it. */
  let soundsHome: { sounds?: WorldSounds } | undefined;
  const worldSounds = (): Promise<WorldSounds> =>
    (worldSoundsLoad ??= import('./sound/worldSounds').then((m) => {
      worldSoundsNow = m.createWorldSounds(gate, soundMaster());
      if (soundsHome) soundsHome.sounds = worldSoundsNow;
      return worldSoundsNow;
    }));
  let fileSoundIds = 0;
  /** What the world being built holds on the graphics card so far, estimated, and the linked pictures counted in it. */
  let worldTextures = { bytes: 0, counted: new Set<string>() };
  /** Plans a model's textures, its own and those linked beside it, against the world's budget before they decode. */
  const beforeTextures = async (bytes: Uint8Array, url: string): Promise<void> => {
    const budget = options.textureBudget;
    if (!budget) return;
    const m = await import('../engine/textureBudgetPlan');
    const world = worldTextures;
    const said = await m.budgetModel({ bytes, url, world, budget, fetchImpl: worldFetch });
    // A world replaced while this model was read keeps nothing of it.
    if (said === null || world !== worldTextures) return;
    const profile = budget.profile();
    state.memory = { bytes: world.bytes, budgetBytes: profile.budgetBytes, ceiling: profile.ceiling };
    if (said.stepped) log.warn(said.line);
    else log.info(said.line);
  };
  /** What a world's script asks of its sounds; a file's sound waits for the code it needs, under a handle given now. */
  const scriptSound: ScriptSoundHost = {
    names: (node) => worldSoundsNow?.names(node) ?? [],
    play: (node, name) => worldSoundsNow?.play(node, name) ?? false,
    stop: (node, name) => worldSoundsNow?.stop(node, name) ?? false,
    setVolume: (node, volume, name) => worldSoundsNow?.setVolume(node, volume, name) ?? false,
    playFile(url, o) {
      const scene = activeWorld?.scene;
      if (!scene) return null;
      const id = `file-sound-${(fileSoundIds += 1)}`;
      const audio: Promise<AudioChunkModule> = import('./audioChunk');
      void Promise.all([worldSounds(), audio]).then(
        ([sounds, chunk]) => {
          if (scene.isDisposed) return;
          const sound = chunk.createSound(id, url, scene, { loop: o.loop, volume: o.volume, spatialSound: o.follow !== undefined });
          sounds.playFile(sound, { ...o, id });
        },
        (err: unknown) => log.warn(`[webverse] sound: '${url}' could not play`, err),
      );
      return id;
    },
    stopFile: (id) => worldSoundsNow?.stopFile(id) ?? false,
    setFileVolume: (id, v) => worldSoundsNow?.setFileVolume(id, v) ?? false,
  };
  const clock = options.now ?? (() => performance.now());
  const RELEASE_AFTER_MS = RELEASE_AFTER_S * 1000;
  /** Brings a let-go model back, tracked like a first load. */
  const reloadDeferred = (item: DeferredItem): void => {
    item.entry.status = 'loading';
    const work = (item.reload ?? (() => Promise.resolve()))()
      .catch((err) => log.warn(`[webverse] deferred ${item.entry.kind} '${item.entry.tag}' failed to load again:`, err))
      .then(() => {
        item.entry.status = 'loaded';
      });
    item.promise = work;
    deferredLoads.add(work);
    void work.finally(() => deferredLoads.delete(work));
  };
  /** When each lod level went out of use, and whether its models have been let go since. */
  const levelIdleSince = new WeakMap<LodLevelHandle, number>();
  const levelReleased = new WeakSet<LodLevelHandle>();
  /** The models standing under a lod level's node. */
  const modelsUnder = (world: ActiveWorld, level: LodLevelHandle): ReleasableModel[] =>
    [...world.releasables.values()].filter((m) => !m.node.isDisposed() && m.node.isDescendantOf(level.node));
  /** Starts a deferred item's load, and keeps it until it is in. */
  const startDeferred = (item: DeferredItem): void => {
    item.entry.status = 'loading';
    const work = item
      .start()
      .catch((err) => log.warn(`[webverse] deferred ${item.entry.kind} '${item.entry.tag}' failed to load:`, err))
      .then(() => {
        item.entry.status = 'loaded';
      });
    item.promise = work;
    deferredLoads.add(work);
    void work.finally(() => deferredLoads.delete(work));
  };
  const trackLodBuild = (work: Promise<void>): void => {
    const tracked = work.catch((err) => log.warn('[webverse] lod level failed:', err));
    lodBuilds.add(tracked);
    void tracked.finally(() => lodBuilds.delete(tracked));
  };

  // Every fire on a world's bus goes through here, so the log sees the
  // ones nobody handled too (that is what a misspelt binding looks like).
  const fireAction = (bus: ActionBus, name: string, data: unknown, source: ActionSource): boolean => {
    options.onAction?.(name, data, source);
    const handled = bus.fire(name, data, source);
    state.actionLog.push({ name, source, handled });
    if (state.actionLog.length > ACTION_LOG_CAP) state.actionLog.splice(0, state.actionLog.length - ACTION_LOG_CAP);
    return handled;
  };

  /** One tick of the world's scripts and its first-tick hooks (tickScripts). */
  const tickWorld = (world: ActiveWorld, deltaMs: number, drawsFrame: boolean): void => {
    // The 4.0 `on-load` ACTIONS fire ONCE, on the first tick after the
    // world is live: every declared script has by now loaded, failed or timed
    // out (§8.3), so a handler a script registered is in place. Scriptless
    // worlds fire them too — a binding-free, script-free world may still
    // name an action nobody handles, which is a legal no-op.
    if (world.pendingOnLoadActions.length > 0) {
      const pending = world.pendingOnLoadActions.splice(0, world.pendingOnLoadActions.length);
      for (const p of pending) fireAction(world.actions, p.action, { entity: p.entityId }, 'on-load');
    }
    if (!world.sandbox) return;
    // Fire the entity `on-load-event` handlers ONCE, on the FIRST
    // tick after the world is live + scripts ran. The scene exists and
    // the handler function is defined, so an Entity/World API call inside it
    // works. Drained (spliced) BEFORE the sandbox tick / timers.
    if (world.pendingOnLoad.length > 0) {
      const pending = world.pendingOnLoad.splice(0, world.pendingOnLoad.length);
      for (const expr of pending) {
        const err = world.sandbox.dispatch(expr, '(on-load-event)');
        if (err) {
          log.error(
            `[webverse] script: ${err.interrupted ? 'interrupted' : 'error'} in on-load-event: ${err.message}`,
          );
        }
      }
    }
    world.sandbox.tick(deltaMs, drawsFrame);
  };

  /**
   * §6.2: the included documents arrive after the world is entered, each
   * under the entity that named it. The root never waits for them, and a load
   * that is superseded while they are in flight drops whatever is still
   * coming. `buildChild` is the root's own build, re-aimed at a child.
   */
  /** A fetch that could not be read, in the shape the composer reads. */
  const failedFetch = (url: string, phase: 'network' | 'http' | 'integrity', message: string): VemlParseResult => ({
    ok: false,
    report: { url, declaredVersion: null, errors: [{ kind: 'fetch', phase, message, url }], warnings: [] },
  });

  /**
   * Fetch and parse an included document. With an `integrity` the bytes are
   * checked before parsing (§6.2 MAY pin by hash; §4.4's rule); a mismatch
   * reads as a fetch failure in the `integrity` phase, which the composer
   * reports under that name.
   */
  const fetchIncluded = async (url: string, integrity: string | undefined, fetchImpl: typeof fetch): Promise<VemlParseResult> => {
    // Not composed from another address space (`outsideWorld`).
    const refusal = (address: string): VemlParseResult => failedFetch(url, 'network', outsideMessage('include', address));
    if (outsideWorld(url)) return refusal(url);
    const read = await fetchVerified(url, integrity, fetchImpl);
    if (read.ok && outsideWorld(read.report.url)) return refusal(read.report.url);
    // A planet world is named by the URL it was finally fetched from (the planet profile's `on`).
    if (read.ok) docUrls.set(read.document, read.report.url);
    return read;
  };
  /** Each included document's own URL, after redirects. */
  const docUrls = new WeakMap<VemlDocument, string>();
  const fetchVerified = async (
    url: string,
    integrity: string | undefined,
    fetchImpl: typeof fetch,
  ): Promise<VemlParseResult> => {
    if (integrity === undefined) return fetchWorldDocument(url, fetchImpl);
    try {
      const res = await fetchImpl(url);
      if (!res.ok) return failedFetch(url, 'http', `Failed to fetch world document: HTTP ${res.status} ${res.statusText} for ${url}`);
      const bytes = await res.arrayBuffer();
      const failure = await integrityFailure(integrity, bytes);
      if (failure) return failedFetch(url, 'integrity', `integrity ${failure} (§4.4)`);
      return await parseWorldText(new TextDecoder().decode(bytes), responseUrlOf(url, res.url));
    } catch (err) {
      return failedFetch(url, 'network', `Failed to fetch world document at ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** The declared boxes (§4.8) of this load's entities, by registry id — what an include can wait behind. */
  type DeclaredBoxes = Map<string, { tag: string; box: WorldBox }>;

  /**
   * §6.2: compose `sites` — the includes of one document, or of one lod level
   * — under the entities that name them. A site whose carrier declared bounds
   * (§4.8) is not fetched now: it is reported `deferred` and waits on the
   * world's deferred list until the visitor sees the box, at which point it
   * composes on its own out of the same budget. Resolves with the outcomes of
   * what composed now; deferred and later-composed outcomes go straight into
   * `state.includes.entries`.
   */
  /** A manifest read, or nothing when it could not be. Shared per URL through the load's budget. */
  type ManifestMap = Map<string, string> | undefined;
  /** Each prepared document's manifest, so a prototype parameter resolves through its host's. */
  const manifestOf = new WeakMap<VemlDocument, ManifestMap>();

  /**
   * §6.4: a fetched definition has no manifest to resolve names through, so a
   * `manifest:` name in its source text is a document error — warned, and
   * made unresolvable so that a host parameter cannot turn it into one. A
   * `param` default is the definition's own text too: an instance that leaves
   * the parameter unfilled must not have it resolve through the host's manifest.
   */
  const stripManifestNamesFromTemplate = (decl: PrototypeDeclaration, url: string): void => {
    const unresolvable = (value: string): string => `manifest:!${value.slice('manifest:'.length)}`;
    const walk = (node: NonNullable<PrototypeDeclaration['templateSource']>): void => {
      for (const [name, value] of Object.entries(node.attributes)) {
        if (value.startsWith('manifest:')) {
          log.warn(
            `[webverse] prototype at ${url}: <${node.tag} ${name}="${value}"> names the manifest in a fetched template's source text — unresolved (§6.4)`,
          );
          node.attributes[name] = unresolvable(value);
        }
      }
      for (const child of node.children) walk(child);
    };
    if (decl.templateSource !== undefined) walk(decl.templateSource);
    for (const param of decl.params) {
      if (param.default !== undefined && param.default.startsWith('manifest:')) {
        log.warn(
          `[webverse] prototype at ${url}: <param name="${param.name}" default="${param.default}"> names the manifest in a fetched definition's default — unresolved (§6.4)`,
        );
        param.default = unresolvable(param.default);
      }
    }
  };

  const fetchManifest = async (url: string, fetchImpl: typeof fetch): Promise<ManifestMap> => {
    const warn = (m: string): void => log.warn(m);
    // Its names are not resolved from another address space (`outsideWorld`).
    if (outsideWorld(url)) {
      warn(`[webverse] manifest: ${outsideMessage('manifest', url)}; no names resolve (§6.3)`);
      return undefined;
    }
    let text: string;
    try {
      const res = await fetchImpl(url);
      const landed = responseUrlOf(url, res.url);
      if (outsideWorld(landed)) {
        warn(`[webverse] manifest: ${outsideMessage('manifest', landed)}; no names resolve (§6.3)`);
        return undefined;
      }
      if (!res.ok) {
        warn(`[webverse] manifest: ${url} answered HTTP ${res.status} ${res.statusText}; no names resolve (§6.3)`);
        return undefined;
      }
      text = await res.text();
    } catch (err) {
      warn(`[webverse] manifest: ${url} could not be fetched (${err instanceof Error ? err.message : String(err)}); no names resolve (§6.3)`);
      return undefined;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      warn(`[webverse] manifest: ${url} is not JSON; no names resolve (§6.3)`);
      return undefined;
    }
    return parseManifest(body, warn);
  };

  /**
   * §6.3: resolve a document's `manifest:` references before anything
   * fetches them. The manifest is fetched only if a reference uses it, once
   * per URL out of the load's budget (it occupies no eligibility slot), and
   * what it cannot answer stays as written, warned, to fail where it is used.
   * Returns the report and the map, which a host's prototype parameters also
   * resolve through.
   */
  const prepareManifest = async (
    document: VemlDocument,
    budget: FetchBudget,
  ): Promise<{ report: WorldSessionState['manifest']; map: ManifestMap }> => {
    const warn = (m: string): void => log.warn(m);
    const uses = manifestUsesOf(document);
    const declared = document.metadata.manifest?.resolved ?? null;
    if (uses.length === 0) return { report: { url: declared, status: 'unused', unresolved: [] }, map: undefined };
    if (declared === null) {
      warn(`[webverse] manifest: ${uses.length} manifest: reference(s) but no <manifest> declared; none resolve (§6.3)`);
      return { report: { url: null, status: 'undeclared', unresolved: rewriteManifestReferences(document, undefined, warn) }, map: undefined };
    }
    // A host prototype parameter may carry a `manifest:` name later (§6.4).
    const remember = (map: ManifestMap): ManifestMap => {
      manifestOf.set(document, map);
      return map;
    };
    let fetching = budget.get(declared) as Promise<ManifestMap> | undefined;
    if (fetching === undefined) {
      if (budget.size >= INCLUDE_TREE_FETCH_CAP) {
        warn(`[webverse] manifest: the world already fetched ${INCLUDE_TREE_FETCH_CAP} documents (§6.2); ${declared} not fetched`);
        fetching = Promise.resolve(undefined);
      } else {
        fetching = fetchManifest(declared, worldFetch);
      }
      budget.set(declared, fetching);
    }
    const map = remember(await fetching);
    const unresolved = rewriteManifestReferences(document, map, warn);
    return { report: { url: declared, status: map === undefined ? 'failed' : 'resolved', unresolved }, map };
  };

  const composeIncludesFor = (
    document: VemlDocument,
    url: string,
    sites: IncludeSite[],
    gen: number,
    world: ActiveWorld,
    buildChild: (child: VemlDocument, parent: TransformNode | null, order?: readonly number[]) => Promise<void>,
    /** The child's own `href` prototypes (§6.4), composed once its entities stand. */
    childPrototypes: (child: VemlDocument) => Promise<PrototypeOutcome[]>,
    budget: FetchBudget,
    boxes: DeclaredBoxes,
  ): Promise<IncludeOutcome[]> => {
    const fetchImpl = worldFetch;
    const cancelled = (): boolean => disposed || gen !== generation;
    const deps: ComposeDeps = {
      fetchDocument: (u, integrity) => fetchIncluded(u, integrity, fetchImpl),
      isCancelled: cancelled,
      warn: (m) => log.warn(m),
      build: async (site, child, depth) => {
        warnInertIncludeSurfaces(child, site.url);
        // The child's names resolve through the child's own manifest (§6.2, §6.3).
        await prepareManifest(child, budget);
        if (cancelled()) return { sites: [] };
        // A carrier that was itself deferred (a boxed glb) registers only when
        // its load finishes; wait for that load before looking it up by tag.
        if (site.entityId === '' && site.carrierTag !== undefined) {
          const pending = world.deferred.find((d) => d.entry.kind === 'asset' && d.entry.tag === site.carrierTag);
          if (pending?.promise !== undefined) await pending.promise;
        }
        const carrier =
          site.entityId !== ''
            ? world.registry.get(site.entityId)
            : site.carrierTag !== undefined
              ? world.registry.findByTag(site.carrierTag)
              : undefined;
        const parent = carrier?.rootNode ?? null;
        if (parent === null) {
          log.warn(`[webverse] include ${site.url}: the entity that names it has no node; composed at the scene root`);
        }
        await buildChild(child, parent, site.order);
        // A document brought in by include may declare prototypes of its
        // own; they expand under its hosts before it counts as composed.
        await childPrototypes(child);
        // The child's `on-load` actions fire on a bus of its own (§6.2):
        // the root's scripts never hear them, and the child runs none.
        const childBus = createActionBus({ warn: (m) => log.warn(m) });
        const onLoadActions: Array<{ action: string; entityId: string }> = [];
        collectEntityHooks(child.environment.entities, world.registry, new Map(), [], onLoadActions);
        for (const p of onLoadActions) childBus.fire(p.action, { entity: p.entityId }, 'on-load');
        childBus.dispose();
        return { sites: split(ordered(includeSitesOf(child.environment.entities, world.registry), site.order), child, depth + 1) };
      },
    };
    /** Keep the sites to compose now; park the rest behind their boxes. */
    const split = (candidates: IncludeSite[], parentDoc: VemlDocument, depth: number): IncludeSite[] => {
      const now: IncludeSite[] = [];
      for (const site of candidates) {
        const declared =
          (site.entityId !== '' ? boxes.get(site.entityId) : undefined) ??
          (site.carrierTag !== undefined ? boxes.get(`tag:${site.carrierTag}`) : undefined);
        if (declared === undefined) {
          now.push(site);
          continue;
        }
        state.includes.entries.push({ url: site.url, entityId: site.entityId, depth, status: 'deferred' });
        const entry: WorldSessionState['deferred'][number] = {
          entityId: site.entityId !== '' ? site.entityId : declared.tag,
          tag: declared.tag,
          kind: 'include',
          status: 'waiting',
        };
        world.deferred.push({
          entry,
          box: declared.box,
          start: () =>
            composeIncludes({ document: parentDoc, url, sites: [site] }, deps, budget).then((entries) => {
              if (cancelled()) return;
              const kept = state.includes.entries.filter((e) => !(e.entityId === site.entityId && e.status === 'deferred'));
              state.includes = { ...state.includes, entries: [...kept, ...entries.map((e) => ({ ...e, depth: depth + e.depth - 1 }))] };
              refreshState();
            }),
        });
      }
      return now;
    };
    const now = split(sites, document, 1);
    return now.length === 0 ? Promise.resolve([]) : composeIncludes({ document, url, sites: now }, deps, budget);
  };

  const startIncludeComposition = (
    document: VemlDocument,
    url: string,
    gen: number,
    world: ActiveWorld,
    buildChild: (child: VemlDocument, parent: TransformNode | null, order?: readonly number[]) => Promise<void>,
    childPrototypes: (child: VemlDocument) => Promise<PrototypeOutcome[]>,
    budget: FetchBudget,
    boxes: DeclaredBoxes,
  ): Promise<void> => {
    const sites = ordered(includeSitesOf(document.environment.entities, world.registry), []);
    state.includes = { settled: sites.length === 0, entries: [] };
    if (sites.length === 0) return Promise.resolve();
    return composeIncludesFor(document, url, sites, gen, world, buildChild, childPrototypes, budget, boxes).then((entries) => {
      if (disposed || gen !== generation) return;
      state.includes = { settled: true, entries: [...state.includes.entries, ...entries] };
      refreshState();
    });
  };

  type FetchedDefinition =
    | { ok: true; prototype: PrototypeDeclaration }
    | { ok: false; reason: 'fetch' | 'parse' | 'integrity'; message: string };

  /**
   * §6.4: the prototypes one document declares by `href` and some `instance`
   * of it uses are fetched after entry — once per URL, out of the same budget
   * as the includes, never one nobody instantiates — and every instance
   * expands under its host. Run for the root and for every included
   * document. A host's `on-load` (`heldOnLoad`) is released once its last
   * instance has expanded or been omitted. Resolves with one entry per name.
   */
  const composePrototypes = async (
    document: VemlDocument,
    gen: number,
    world: ActiveWorld,
    budget: FetchBudget,
    heldOnLoad: Array<{ action: string; entityId: string }>,
    buildUnder: (entities: VemlEntity[], parent: TransformNode | null) => Promise<void>,
  ): Promise<PrototypeOutcome[]> => {
    const sites = instanceSitesOf(document.environment.entities, world.registry);
    const releaseHost = (hostId: string): void => {
      const i = heldOnLoad.findIndex((h) => h.entityId === hostId);
      if (i !== -1) world.pendingOnLoadActions.push(...heldOnLoad.splice(i, 1));
    };
    if (sites.length === 0) {
      world.pendingOnLoadActions.push(...heldOnLoad.splice(0, heldOnLoad.length));
      return [];
    }
    const fetchImpl = worldFetch;
    const cancelled = (): boolean => disposed || gen !== generation;
    const declared = new Map((document.metadata.prototypes ?? []).map((p) => [p.name, p] as const));
    const eligible = new Set((document.metadata.subsidiaryRefs ?? []).slice(0, INCLUDE_ELIGIBLE_PER_DOCUMENT));

    // One fetch per name, lazily: only names with a use. Per host, how many
    // instances are still to come, which is what gates its on-load.
    const uses = new Map<string, Array<{ hostId: string; bindings: Record<string, string> }>>();
    const remaining = new Map<string, number>();
    for (const site of sites) {
      remaining.set(site.hostId, (remaining.get(site.hostId) ?? 0) + site.instances.length);
      for (const inst of site.instances) {
        const list = uses.get(inst.prototype) ?? [];
        list.push({ hostId: site.hostId, bindings: inst.bindings });
        uses.set(inst.prototype, list);
      }
    }
    const done = (hostId: string): void => {
      const n = (remaining.get(hostId) ?? 1) - 1;
      remaining.set(hostId, n);
      if (n <= 0) releaseHost(hostId);
    };

    const fetchDefinition = async (decl: { url: string; integrity?: string }): Promise<FetchedDefinition> => {
      // Not expanded from another address space (`outsideWorld`).
      if (outsideWorld(decl.url)) return { ok: false, reason: 'fetch', message: outsideMessage('prototype', decl.url) };
      let bytes: ArrayBuffer;
      try {
        const res = await fetchImpl(decl.url);
        const landed = responseUrlOf(decl.url, res.url);
        if (outsideWorld(landed)) return { ok: false, reason: 'fetch', message: outsideMessage('prototype', landed) };
        if (!res.ok) return { ok: false, reason: 'fetch', message: `HTTP ${res.status} ${res.statusText}` };
        bytes = await res.arrayBuffer();
      } catch (err) {
        return { ok: false, reason: 'fetch', message: err instanceof Error ? err.message : String(err) };
      }
      if (decl.integrity !== undefined) {
        const failure = await integrityFailure(decl.integrity, bytes);
        if (failure) return { ok: false, reason: 'integrity', message: `integrity ${failure} (§4.4)` };
      }
      const parsed = parsePrototypeDocument(new TextDecoder().decode(bytes));
      if (parsed.ok) stripManifestNamesFromTemplate(parsed.prototype, decl.url);
      if (!parsed.ok) {
        const why = [...parsed.errors, ...parsed.diagnostics.map((d) => d.id)].join('; ');
        return { ok: false, reason: 'parse', message: why || 'not a prototype document' };
      }
      for (const d of parsed.diagnostics) log.warn(`[webverse] prototype at ${decl.url}: ${d.id} ${d.detail ?? ''}`);
      return { ok: true, prototype: parsed.prototype };
    };

    const entries: PrototypeOutcome[] = [];
    const work = [...uses].map(async ([name, hosts]) => {
      const decl = declared.get(name);
      const omit = (reason: NonNullable<PrototypeOutcome['reason']>, message: string): void => {
        entries.push({ name, url: decl?.url ?? '', status: 'omitted', reason, message, instances: 0 });
        log.warn(`[webverse] prototype ${name} (${decl?.url ?? 'undeclared'}): ${message}`);
        for (const h of hosts) done(h.hostId);
      };
      if (decl === undefined) {
        omit('parse', 'undeclared');
        return;
      }
      if (!eligible.has(decl.url)) {
        omit('ineligible', `ineligible — only the first ${INCLUDE_ELIGIBLE_PER_DOCUMENT} subsidiary references of a document are fetched (§6.2)`);
        return;
      }
      let fetching = budget.get(decl.url) as Promise<FetchedDefinition> | undefined;
      if (fetching === undefined) {
        if (budget.size >= INCLUDE_TREE_FETCH_CAP) {
          omit('cap', `the world already fetched ${INCLUDE_TREE_FETCH_CAP} documents (§6.2)`);
          return;
        }
        fetching = fetchDefinition(decl);
        budget.set(decl.url, fetching);
      }
      const def = await fetching;
      if (cancelled()) {
        entries.push({ name, url: decl.url, status: 'omitted', reason: 'cancelled', instances: 0 });
        return;
      }
      if (!def.ok) {
        omit(def.reason, def.message);
        return;
      }
      let count = 0;
      for (const use of hosts) {
        if (cancelled()) return;
        const expanded = expandInstance(def.prototype, use.bindings);
        for (const d of expanded.diagnostics) log.warn(`[webverse] prototype ${name}: ${d.id} ${d.detail ?? ''}`);
        if (expanded.node !== undefined) {
          // Relative references inside the definition resolve against it (§6.4).
          const warnings: VemlParseWarning[] = [];
          const entity = mapPrototypeInstance(expanded.node, decl.url, warnings);
          // A `manifest:` name that arrived as a parameter value is the host's
          // to resolve, through the host's manifest (§6.4).
          if (entity !== undefined) {
            rewriteManifestReferences(
              { ...document, environment: { ...document.environment, entities: [entity] } },
              manifestOf.get(document),
              (m) => log.warn(m),
            );
          }
          for (const w of warnings) log.warn(`[webverse] prototype ${name}: ${w.name} ${w.path}`);
          if (entity !== undefined) {
            const host = use.hostId !== '' ? world.registry.get(use.hostId) : undefined;
            const parent = host?.rootNode ?? null;
            if (parent === null) {
              log.warn(`[webverse] prototype ${name}: the entity holding the instance has no node; composed at the scene root`);
            }
            await buildUnder([entity], parent);
            count += 1;
          }
        }
        done(use.hostId);
      }
      entries.push({ name, url: decl.url, status: 'composed', instances: count });
    });
    await Promise.all(work);
    return entries;
  };

  // §8.2: an input the document binds to its OWN action is no longer the
  // client's. The controller reads locomotion through this gate, so a world
  // that took `move` gets a visitor who stands still while its action fires;
  // the raw source still feeds the input dispatcher, which is where the action
  // gets its axes. Both true with no world.
  const locomotion = { move: true, look: true };
  const gatedInput: LocomotionInputSource = {
    moveAxes: () => (locomotion.move ? input.moveAxes() : { forward: 0, strafe: 0 }),
    consumeLookDelta: () => {
      const delta = input.consumeLookDelta(); // always consume: a rebound look must not accumulate
      return locomotion.look ? delta : { yawPx: 0, pitchPx: 0 };
    },
    ...(input.consumeJump ? { consumeJump: () => input.consumeJump!() } : {}),
    ...(input.jumpHeld ? { jumpHeld: () => input.jumpHeld!() } : {}),
    ...(input.descendHeld ? { descendHeld: () => input.descendHeld!() } : {}),
    ...(input.runHeld ? { runHeld: () => input.runHeld!() } : {}),
  };

  // An html entity's page speaks by postMessage, and it may speak before the
  // world it belongs to is live: the iframe starts loading the moment it is
  // built, while the scripts, the sync attach and the commit come after — a
  // page that posts on load posted into nothing, and the e2e caught it. ONE
  // session-level listener, attached once, finds the surface among the active
  // world's or the one being built, and either fires the entity's `on-message`
  // action or holds the message until that world commits.
  let buildingSurfaces: HtmlSurface[] | undefined;
  const heldHtmlMessages: Array<{ surface: HtmlSurface; data: unknown }> = [];
  const htmlWindow = options.htmlHost?.document.defaultView ?? undefined;
  // Each page's channel is bounded (htmlMessageLimit.ts). A message over the
  // count is dropped without reading its data. Reading the data of one that
  // is admitted is timed, since that is what a large message costs this
  // thread. A page over any limit is navigated away, which is what stops a
  // flood at its source.
  const htmlLimits = new WeakMap<HtmlSurface, MessageLimiter>();
  const htmlOversized = new WeakSet<HtmlSurface>();
  const heard = (surface: HtmlSurface, ev: MessageEvent): boolean => {
    let limit = htmlLimits.get(surface);
    if (!limit) htmlLimits.set(surface, (limit = messageLimiter()));
    const began = performance.now();
    if (limit.admit(began)) {
      const bytes = messageBytes(ev.data);
      if (limit.spend(bytes, performance.now() - began)) {
        // One message is held to the size a world's own to a page is. Over it, the message is dropped and the
        // page stays: it has spent its budget as any message does, so only a flood of them ends it.
        if (bytes <= HTML_MESSAGE_MAX_CHARS) return true;
        if (!htmlOversized.has(surface)) {
          htmlOversized.add(surface);
          log.warn(`[webverse] html ${surface.tag}: a message too large is dropped`);
        }
        return false;
      }
    }
    if (surface.iframe.src !== 'about:blank') {
      surface.iframe.src = 'about:blank';
      // The frame is taken out of the page and put back, which ends the page
      // in it at once. A navigation alone waits its turn behind the messages
      // already sent, and the page keeps sending until then.
      const { parentNode, nextSibling } = surface.iframe;
      if (parentNode) {
        surface.iframe.remove();
        parentNode.insertBefore(surface.iframe, nextSibling);
      }
      log.warn(`[webverse] html ${surface.tag}: disconnected for flooding its message channel`);
    }
    return false;
  };
  const onHtmlMessage = (ev: MessageEvent): void => {
    const live = activeWorld;
    if (live) {
      const surface = live.htmlSurfaces.find((s) => s.isFrom(ev.source));
      if (surface) {
        if (heard(surface, ev) && surface.onMessage) fireAction(live.actions, surface.onMessage, ev.data, 'on-message');
        return;
      }
    }
    const building = buildingSurfaces?.find((s) => s.isFrom(ev.source));
    if (building && heard(building, ev) && heldHtmlMessages.length < HELD_HTML_MESSAGES_CAP) {
      heldHtmlMessages.push({ surface: building, data: ev.data });
    }
  };
  htmlWindow?.addEventListener('message', onHtmlMessage);

  // Pages on the screen (§4.6). Their placing, and the watch that keeps the keyboard from a page that was not
  // given it, arrive in a chunk the first time a world has such a page; until then the page is hidden.
  let htmlScreens: Promise<import('./htmlScreen').HtmlScreens | undefined> | undefined;
  const screenChanged = (surface: HtmlSurface): void => {
    const host = options.htmlHost;
    // A page going back to the world needs the chunk only if it is here, to end the watch.
    if (!host || (!surface.screen && !htmlScreens)) return;
    htmlScreens ??= (options.htmlScreenLoader ?? (() => import('./htmlScreen')))()
      .then((m) => m.createHtmlScreens(host))
      .catch((err) => {
        log.warn(`[webverse] html: no pages on the screen: ${String(err)}`);
        return undefined;
      });
    void htmlScreens.then((screens) => screens?.adopt(surface));
  };
  const htmlBuilt = (surfaces: HtmlSurface[], surface: HtmlSurface): void => {
    surfaces.push(surface);
    if (surface.screen) screenChanged(surface);
  };

  // Dynamic audio fields (playing/pending/audioGestured) change WITHOUT a
  // lifecycle event (a gesture flips them) — refreshed on every state() read.
  const refreshAudioDynamic = (): void => {
    state.audioGestured = gate.hasGestured();
    for (const a of state.audio) {
      const info = audioBuilt.find((b) => b.tag === a.tag);
      a.playing = info?.sound?.isPlaying ?? false;
      a.pending = a.autoPlay && !a.playing;
    }
  };

  // contentInView is a LIVE frustum test that changes as the player
  // moves; recomputed on every state() read (state() runs after scene.render()
  // in the loop, so the camera's frustum planes are fresh). No content
  // (no entity meshes) ⇒ trivially in view (nothing to frame).
  const refreshSpawnDynamic = (): void => {
    if (!activeWorld) return;
    const bounds = activeWorld.spawn.contentBounds;
    state.spawn.contentInView = bounds ? activeWorld.camera.isInFrustum(bounds) : true;
  };

  // The entity SET can change WITHOUT a lifecycle event: a script
  // callback OR an inbound-network REMOTE-AVATAR MIRROR created/removed
  // after load. The
  // observability snapshot (`state.entities`/`registryCount`) must reflect it, so
  // rebuild it per-frame — but ONLY when the registry's structural version moved
  // (allocation-free in steady state, exactly like the walkable-cache pattern).
  let lastEntitiesVersion = -1;
  const rebuildEntitiesSnapshot = (): void => {
    if (!activeWorld) {
      state.registryCount = 0;
      state.entities = [];
      lastEntitiesVersion = -1;
      return;
    }
    state.registryCount = activeWorld.registry.count;
    state.entities = activeWorld.registry.all().map((e) => ({
      id: e.id,
      tag: e.tag,
      type: e.type,
      status: e.status,
      assetUrl: e.assetUrl,
      errorMessage: e.errorMessage,
    }));
    lastEntitiesVersion = activeWorld.registry.version;
  };
  const refreshEntitiesDynamic = (): void => {
    if (activeWorld && activeWorld.registry.version !== lastEntitiesVersion) {
      rebuildEntitiesSnapshot();
    }
  };

  const refreshState = (): void => {
    if (activeWorld) {
      state.loaded = true;
      rebuildEntitiesSnapshot();
      state.audio = audioBuilt.map((a) => ({
        tag: a.tag,
        autoPlay: a.autoPlay,
        playing: a.sound?.isPlaying ?? false,
        pending: a.autoPlay && !(a.sound?.isPlaying ?? false),
        spatial: a.spatial,
        position: a.position,
        ...(a.direction ? { direction: a.direction } : {}),
      }));
      state.capabilities = capabilityReport;
      const sp = activeWorld.spawn;
      state.spawn = {
        source: sp.source,
        feet: { x: sp.feet.x, y: sp.feet.y, z: sp.feet.z },
        yawRad: sp.yawRad,
        contentCenter: sp.contentCenter
          ? { x: sp.contentCenter.x, y: sp.contentCenter.y, z: sp.contentCenter.z }
          : null,
        contentRadius: sp.contentRadius,
        // Live value (refreshSpawnDynamic overwrites on each read); seed true.
        contentInView: true,
      };
      state.background = activeWorld.environment.info;
      state.scriptReport = scriptReport;
    } else {
      state.loaded = false;
      state.url = null;
      state.registryCount = 0;
      state.entities = [];
      state.audio = [];
      state.capabilities = emptyCapabilityReport();
      state.spawn = emptySpawnState();
      state.background = emptyBackgroundState();
      state.scriptReport = emptyScriptReport();
    }
  };

  const teardownWorld = (world: ActiveWorld): void => {
    // Deterministic order: the QuickJS sandbox FIRST (dispose
    // the context/runtime/timers/callback registry before anything it might
    // reference; a leaked runtime across worlds makes memory grow with every
    // navigation) → controller (its collider lives in the world
    // scene) → every registry entity (count → 0) → the world-owned
    // environment (PhotoDome/sky + textures + IBL + the default
    // lighting profile + fog reset, disposed BEFORE scene.dispose so a reused
    // scene returns to baseline across navigations) → the scene itself (camera +
    // anything non-entity).
    // The worldsync session goes first of all: bye, close, and
    // every mirror deleted before the registry that holds them is disposed.
    // Never throws.
    try {
      world.vehicles?.dispose();
      world.sounds?.dispose();
      world.worldsync?.dispose();
    } catch {
      /* teardown is best-effort — a session teardown throw must not abort world disposal */
    }
    // The bus goes with the world; the client's locomotion is its own again
    // until the next document says otherwise.
    world.actions.dispose();
    locomotion.move = true;
    locomotion.look = true;
    state.actionLog = [];
    state.includes = { settled: false, entries: [] };
    state.prototypes = { settled: false, entries: [] };
    state.consent = { origin: null, entries: [] };
    state.deferred = [];
    state.manifest = { url: null, status: 'unused', unresolved: [] };
    state.shadows = emptyShadowReport();
    state.water = { ...emptyWaterReport(), swimming: false };
    state.physics = emptyPhysicsReport();
    world.shadows.dispose();
    world.water.dispose();
    world.fogVolumes.dispose();
    world.worldFog.dispose();
    world.physics.dispose();
    world.sandbox?.dispose();
    options.scriptInput?.forgetKeys?.();
    world.worldCameras?.dispose();
    world.marksOff?.();
    world.planetWheelOff?.();
    world.viewLookOff?.();
    world.ambientOcclusion?.dispose();
    world.viewCameraOff?.();
    world.planet?.dispose();
    world.placements?.dispose();
    world.controller.dispose();
    world.registry.disposeAll();
    world.environment.dispose();
    if (!world.scene.isDisposed) world.scene.dispose();
  };

  // True while a doLoad is between `load-started` and its terminal event —
  // lets an explicit unload/dispose that CANCELS the load still emit
  // `unloaded` (otherwise the surface's overlay would spin forever for an
  // abandoned load).
  let loadInFlight = false;

  const unloadNow = (): void => {
    generation++;
    audioBuilt = [];
    capabilityReport = emptyCapabilityReport();
    scriptReport = emptyScriptReport();
    if (!activeWorld) {
      if (loadInFlight) {
        loadInFlight = false;
        emitLifecycle({ kind: 'unloaded' });
      }
      return;
    }
    const world = activeWorld;
    activeWorld = undefined;
    teardownWorld(world);
    refreshState();
    emitLifecycle({ kind: 'unloaded' });
  };

  // The load-then-swap teardown: tear down the OUTGOING world once
  // the target's fetch+parse has succeeded (called from doLoad only, AFTER
  // `load-started`). Unlike `unloadNow`, it (a) does NOT bump `generation` — the
  // in-flight load already owns its `gen`; (b) does NOT touch `loadInFlight`
  // (the load continues into the build); and (c) does NOT emit `unloaded` —
  // that event means "you are now in the no-world state" (explicit unload / Back
  // / a cancelled load), and the feedback surface HIDES a live loading overlay
  // on it (worldSession→feedbackSurface `unloaded`-while-loading). A swap goes
  // straight A→B (the incoming `world-entered` is the signal), so emitting it
  // here would flash the overlay away mid-load. A no-op when no world is active.
  const swapTeardown = (): void => {
    audioBuilt = [];
    capabilityReport = emptyCapabilityReport();
    scriptReport = emptyScriptReport();
    if (!activeWorld) return;
    const world = activeWorld;
    activeWorld = undefined;
    teardownWorld(world);
    refreshState();
  };

  // Load the code-split QuickJS chunk, create a fresh sandbox, and
  // fetch+run the world's `<script>` sources in DECLARATION ORDER. Fills
  // `report` (chunkLoaded / errors / testLog) and returns the sandbox (or
  // undefined if the chunk itself failed to load — the world still enters).
  // Errors NEVER throw out of here: a fetch failure / a script throw / a
  // deadline interrupt is captured in the report. The generation guard is
  // honored on every await — a superseded load breaks early and hands the
  // (partial) sandbox back for the caller's loser-path disposal.
  const loadSandboxAndRunScripts = async (
    document: VemlDocument,
    report: ScriptReport,
    gen: number,
    worldDeps: {
      scene: Scene;
      registry: ReturnType<typeof createEntityRegistry>;
      camera: TargetCamera;
      controller: FirstPersonController;
      worldUrl: string;
      /** The world-owned environment (the WORLD-level Environment.* target). */
      environment: AppliedEnvironment;
      /** The world's physics rig (bodies for Physical entities). */
      physics: PhysicsRig;
      /**
       * The id→on-click-handler map the click dispatcher reads,
       * HOISTED so a script-created `ButtonEntity` can register its on-click LIVE
       * at create time (a button can be built during the initial script run OR in
       * a later callback). `collectEntityHooks` populates the SAME map for VEML
       * buttons afterward (additive). Reused as the `activeWorld.entityOnClick`.
       */
      entityOnClick: Map<string, string>;
      /**
       * Receives the built script Entity/Camera host so `doLoad` can
       * store it on `activeWorld` (the CAMERA & RIG FOLLOWER state + per-frame
       * `updateFollowers`). Called with `undefined` if the host failed to build.
       */
      captureEntityApi?: (api: EntityApiHost | undefined) => void;
      /** The action bus's script seam (`world.actions.*`), bound to this world's bus. */
      actionsHost?: ActionsScriptHost;
      /** The §9 gate for a 4.0 world; absent for a 3.x world, whose script surface is ungated. */
      consentGate?: ConsentGate;
      /** The capability groups a 4.0 world lists (§9); absent for a 3.x world, which has no rule. */
      listedGroups?: ReadonlySet<string>;
      /** The world's shadow rig, so script-built meshes cast and receive. */
      shadows?: ShadowRig;
      /**
       * The world's own cameras, arriving while the script engine does (both fetches run together), the main view's
       * field of view, and messages to html pages.
       */
      worldCameras?: Promise<WorldCameras | undefined>;
      /** The world's marks (the marks profile), for a world that declares the profile. */
      worldMarks?: Promise<WorldMarks | undefined>;
      fieldOfView?: () => number;
      htmlPost?: (id: string, data: SerializableValue) => boolean;
      /** The pages a script makes (script-interface §7.1), arriving while the script engine does. */
      htmlPages?: Promise<import('./htmlPages').HtmlPages | undefined>;
      /** The node whose own axes are the world's, in a world with planets (worldFrame.ts). */
      worldFrame?: WorldFrame;
      /** Takes the world's sun and clock from the script engine, which keeps them, for the planets to read (worldSky.ts). */
      onWorldSky?: (sky: WorldSky) => void;
    },
  ): Promise<Sandbox | undefined> => {
    const loader: SandboxLoader =
      options.sandboxLoader ?? (() => import('../sandbox/sandboxChunk'));
    let mod;
    try {
      mod = await loader();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      report.errors.push({ source: '(sandbox-chunk)', message: `sandbox failed to load: ${message}` });
      log.error(`[webverse] script: sandbox chunk failed to load`, err);
      return undefined;
    }
    const worldCameras = await worldDeps.worldCameras;
    const worldMarks = await worldDeps.worldMarks;
    const htmlPages = await worldDeps.htmlPages;
    if (disposed || gen !== generation) return undefined;
    report.chunkLoaded = true;

    // Build the SCENE-TOUCHING Entity/World/Camera host (the ONLY
    // Babylon-touching layer of the scripting surface). `createScriptEntityApi`
    // is a STATIC import: it reuses only main-bundle factories, so it
    // folds ~1.8 KB into main rather than perturbing the chunk graph.
    // Instantiated ONLY here, on the script-only path. Bound to THIS
    // freshly-built world (scene/registry/camera/controller/url + the navigate
    // seam). A construction failure is non-fatal — the world still enters
    // (scripts just get null/no-op Entity/World/Camera).
    let entityApi: EntityApiHost | undefined;
    try {
      entityApi = createScriptEntityApi({
        scene: worldDeps.scene,
        registry: worldDeps.registry,
        camera: worldDeps.camera,
        controller: worldDeps.controller,
        worldUrl: worldDeps.worldUrl,
        navigate: options.navigate,
        gltfChunkLoader: options.gltfChunkLoader,
        fetchImpl: worldFetch,
        engineKind,
        onProgress: options.onProgress,
        // The WORLD-level Environment.SetSkyTexture/SetSolidColorSky target.
        environment: worldDeps.environment,
        // A script ButtonEntity registers its on-click into the SAME
        // map the click dispatcher reads (live at create time).
        onClickRegister: (id, handler) => worldDeps.entityOnClick.set(id, handler),
        onClickUnregister: (id) => worldDeps.entityOnClick.delete(id),
        pressable: (id) => worldDeps.entityOnClick.has(id),
        mayMove: (id) => syncGate(id),
        sound: scriptSound,
        // The Input polling source (GetMoveValue/GetLookValue/
        // GetKeyValue/IsVR); GetPointerRaycast reuses this host's camera+registry.
        scriptInput: options.scriptInput,
        shadows: worldDeps.shadows,
        physics: worldDeps.physics,
        ...(worldCameras ? { worldCameras } : {}),
        ...(worldMarks ? { worldMarks } : {}),
        ...(worldDeps.fieldOfView ? { fieldOfView: worldDeps.fieldOfView } : {}),
        ...(worldDeps.htmlPost ? { htmlPost: worldDeps.htmlPost } : {}),
        ...(htmlPages ? { htmlPages } : {}),
        ...(worldDeps.worldFrame ? { worldFrame: worldDeps.worldFrame } : {}),
      });
    } catch (err) {
      log.warn('[webverse] script: entity API host failed to load', err);
    }
    // Hand the host to doLoad (the CAMERA & RIG FOLLOWER state lives
    // on it; doLoad stores it on activeWorld for the per-frame updateFollowers).
    worldDeps.captureEntityApi?.(entityApi);

    const gate = worldDeps.consentGate;
    // The engine may never start: a page policy can refuse its WebAssembly, and then it aborts or never settles. The
    // world enters with its scripts off rather than waiting for good.
    const startMs = options.scriptEngineStartMs ?? SCRIPT_ENGINE_START_MS;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const starting = mod.createSandbox({
      // Where the visitor stands is theirs to give (§9 position-reporting).
      entityApi: gate ? gatedPosition(entityApi, gate, (m) => log.warn(m)) : entityApi,
      peopleHost, // ClientHints and Chat
      ...(worldDeps.onWorldSky ? { onWorldSky: worldDeps.onWorldSky } : {}),
      // File and a camera's Capture: a dialog follows a press made on this world, by the root world's scripts (the
      // only ones this client runs), outside a headset.
      files: {
        press: () => (lastPress && (lastPress.world as { sandbox?: Sandbox } | undefined)?.sandbox === sandbox ? lastPress : null),
        noPress: () => {
          const ours = (w: unknown): boolean => (w as { sandbox?: Sandbox } | null)?.sandbox === sandbox;
          if (lastFreeOn !== null && ours(lastFreeOn)) return 'its clicks so far were only the click that lets the visitor look around';
          if (lastPress) return 'the last press was on another world, or before this world’s scripts ran';
          return 'no click or tap has reached this world';
        },
        root: true,
        presenting: () => options.isPresenting?.() ?? false,
        warn: (m) => log.warn(m),
        // Said in the Messages panel too: a world in a frame has a console a visitor cannot open.
        refused: (call, why) => options.onMessage?.('shell', 'file-refused', { call, why }),
        unsaved: (why) => options.onMessage?.('shell', 'file-not-saved', { why }),
        ...(options.fileHost ? { host: options.fileHost } : {}),
      },
      actionsHost: worldDeps.actionsHost, // world.actions (§8)
      // The groups of commands a 4.0 world lists, against the groups this client has (§9).
      ...(worldDeps.listedGroups ? { capabilities: { listed: worldDeps.listedGroups, supported: new Set<string>(CAPABILITY_GROUPS) } } : {}),
      capabilityWarn: (m) => log.warn(m),
      warn: (m) => log.warn(m),
      // What the client supports, and four coarse facts about the system, read when the script asks.
      systemHost: {
        supports: supportsName,
        system: () => ({
          presentation: entityApi?.inputIsVR() === true ? 'headset' : 'flat',
          touch: options.touch?.() === true,
          // A fact the client cannot know is its least capable value (§9.3).
          quality: options.assetQuality?.() ?? 'low',
          soundReady: audioGestures.hasGestured(),
        }),
      },
      // The World-API `Logging.*` sink: route to the leveled runtime
      // logger AND record the raw message on the scriptReport
      // testLog (the no-pixel observation surface).
      logSink: (level, message) => {
        const line = `[webverse] script: ${message}`;
        if (level === 'error') log.error(line);
        else if (level === 'warning') log.warn(line);
        else if (level === 'debug') log.debug(line);
        else log.info(line);
        report.testLog.push(message);
        // A world's own words go to the Messages `world` channel at the
        // DEFAULT level only; warnings and errors stay in the console, where a
        // developer looks, not over a visitor's view. The gate is shared with
        // the messages module so one test pins it.
        if (worldMessageReachesPanel(level)) options.onMessage?.('world', 'world', { text: message });
      },
      // LocalStorage backend: persistent, kept per world folder (its
      // origin and its document's folder) and namespaced by the sandbox.
      // Absent, or for a world with no folder → LocalStorage.* is a
      // safe no-op. For a 4.0 world it sits behind the persistent-storage
      // gate (§9).
      localStorage: ((own) => (gate ? gatedStorage(own, gate, (m) => log.warn(m)) : own))(sourceStorage(options.localStorage, worldDeps.worldUrl)),
    });
    let sandbox: Sandbox;
    try {
      sandbox = await Promise.race([
        starting,
        new Promise<never>((_, reject) => {
          startTimer = setTimeout(() => reject(new Error(`it did not start within ${startMs} ms`)), startMs);
        }),
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      report.errors.push({ source: '(sandbox)', message: `script engine did not start, so this world's scripts are off: ${message}` });
      log.error('[webverse] script: the script engine did not start; entering the world with its scripts off', err);
      // One that starts after all is let go.
      void starting.then((late) => late.dispose(), () => undefined);
      return undefined;
    } finally {
      if (startTimer !== undefined) clearTimeout(startTimer);
    }
    if (disposed || gen !== generation) return sandbox;

    const fetchImpl = worldFetch;
    for (const ref of document.metadata.scripts) {
      if (disposed || gen !== generation) break;
      // §8.3 — a cross-origin script holds every capability the user
      // granted, so it MUST carry `integrity`; without it the shell never
      // even fetches (warn, script skipped). Applied uniformly to both
      // dialect paths: a same-origin world can only hit this with an
      // absolute cross-origin src, which browser CORS would block anyway.
      if (ref.resolved.startsWith('manifest:')) {
        // Left unresolved by the manifest (§6.3): the use was warned there.
        report.errors.push({ source: ref.resolved, message: 'unresolved manifest: name — skipped (§6.3)' });
        continue;
      }
      if (ref.integrity === undefined && isCrossOrigin(ref.resolved, worldDeps.worldUrl)) {
        report.errors.push({
          source: ref.resolved,
          message: 'cross-origin script without integrity — skipped (§8.3)',
        });
        log.warn(`[webverse] script: cross-origin without integrity, skipped ${ref.resolved}`);
        continue;
      }
      let text: string;
      try {
        // §8.3 — the LOAD (fetch + body read) is timeout-bounded; a
        // timed-out script counts as failed (and its fetch is ABORTED so no
        // socket outlives the bound), and the world keeps loading.
        const timeoutMs = options.scriptLoadTimeoutMs ?? SCRIPT_LOAD_TIMEOUT_MS;
        text = await loadWithTimeout(async (signal) => {
          const res = await fetchImpl(ref.resolved, { signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          // §4.4 — verify BEFORE anything executes: digest the raw bytes;
          // mismatch (or an empty integrity value) is load failure of the
          // script — recorded, never run, world stays alive.
          if (ref.integrity !== undefined) {
            const bytes = await res.arrayBuffer();
            const failure = await integrityFailure(ref.integrity, bytes);
            if (failure) throw new Error(`script integrity ${failure} (§4.4)`);
            return new TextDecoder().decode(bytes);
          }
          return res.text();
        }, timeoutMs);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        report.errors.push({ source: ref.resolved, message: `script fetch failed: ${message}` });
        log.error(`[webverse] script: fetch failed ${ref.resolved}`, err);
        continue;
      }
      if (disposed || gen !== generation) break;
      // A script's first run is part of the world's load: a light it makes counts as the world's own at load.
      const run = sandbox;
      const scriptErr = worldDeps.environment.atLoad
        ? worldDeps.environment.atLoad(() => run.runScript(text, ref.resolved))
        : run.runScript(text, ref.resolved);
      if (scriptErr) {
        report.errors.push(scriptErr);
        log.error(
          `[webverse] script: ${scriptErr.interrupted ? 'interrupted' : 'error'} in ${scriptErr.source}: ${scriptErr.message}`,
        );
      }
    }
    return sandbox;
  };

  /** The host's handed start document, until the load of its address takes it. */
  let handedNow: HandedDocument | undefined = options.handedDocument;
  const doLoad = async (
    url: string,
    // The self-boot INLINE path supplies the parse result directly
    // (the running page's serialized source → parseVemlHtml, no fetch),
    // REPLACING the fetch+parse step. Everything downstream (generation guard,
    // load-then-swap, build, spawn, controller, lifecycle) is identical.
    provideResult?: () => VemlParseResult | Promise<VemlParseResult>,
  ): Promise<VemlParseResult> => {
    // LOAD-THEN-SWAP (F.14): do NOT tear the current world down here — a
    // failed fetch/parse below must leave the player in it. The bump supersedes
    // any in-flight load (an external unload/dispose); the outgoing world is
    // disposed via swapTeardown() only AFTER a successful parse.
    state.progressLog = [];
    const gen = ++generation;
    loadInFlight = true;
    emitLifecycle({ kind: 'load-started', url });
    log.debug(`[webverse] load: ${provideResult ? 'parsing inline' : 'fetching'} ${url}`);

    // A world the page does not open reads as a failed load that names the
    // address and the reason. Asked of the address as given, so nothing is
    // fetched for a refused one, and again of where the document really came
    // from, since a redirect or a page's pointer can lead somewhere else. The
    // page's own inline world is not asked: it is the page.
    const refused = (address: string): VemlParseResult | null => {
      const message = rules.refusal(address);
      return message === null
        ? null
        : { ok: false, report: { url: address, declaredVersion: null, errors: [{ kind: 'refused', message, url: address }], warnings: [] } };
    };
    // The start document the host handed over, read once in place of a fetch of its own address.
    const handed = handedNow !== undefined && handedNow.url === url ? handedNow : undefined;
    if (handed) handedNow = undefined;
    const open = async (): Promise<VemlParseResult> => {
      // The document through the session's own fetch, as its models are (a StraightFour's in-memory world among them).
      const fetched = refused(url) ?? (await fetchAndParseWorld(url, handed ? handedFetch(handed, accessFor(url).fetch) : accessFor(url).fetch));
      return (fetched.ok ? refused(fetched.report.url) : null) ?? fetched;
    };
    const result = await (provideResult ? provideResult() : open());
    if (disposed || gen !== generation) return result; // loadInFlight already cleared by the canceller
    if (!result.ok) {
      // Report only, NO scene change — the current world
      // stays alive and the error card paints over it.
      loadInFlight = false;
      log.error(
        `[webverse] load failed: ${url}`,
        result.report.errors.map((e) => `${e.kind}: ${e.message}`).join('; '),
      );
      emitLifecycle({ kind: 'load-failed', url, errors: result.report.errors });
      return result;
    }
    // Parse succeeded → NOW swap: tear the outgoing world down, then build the
    // incoming one (single active world; no two Scenes ever coexist).
    swapTeardown();
    // A new world starts with no sounds (its first one fetches their code), nothing on the card and no plan.
    worldSoundsLoad = undefined;
    worldSoundsNow = undefined;
    soundsHome = undefined;
    worldTextures = { bytes: 0, counted: new Set<string>() };
    state.memory = null;
    options.textureBudget?.reset();
    // From here every request is this world's, judged by where its document is.
    access = accessFor(result.report.url);
    worldAt = result.report.url;
    peerAvatarsHeld.clear();
    const title = result.document.metadata.title ?? null;
    log.debug(
      `[webverse] load: parsed '${title ?? '(untitled)'}' (${result.report.declaredVersion}) — ` +
        `${result.document.environment.entities.length} entities, ` +
        `${result.report.errors.length} errors, ${result.report.warnings.length} warnings`,
    );
    if (result.report.warnings.length > 0) {
      log.debug('[webverse] load: parse warnings', result.report.warnings);
    }
    emitLifecycle({ kind: 'document-parsed', url, title });
    // The implicit model world (a bare model URL) is identified by the
    // diagnostic the synthesizer emits — the document itself is deliberately
    // ordinary, so there is nothing else to key on, and inventing a flag on the
    // document would make a synthesized world structurally different from an
    // authored one for no reason. Read here because both the post-build
    // failure check and the spawn/controller policy need it.
    const isImplicitModelWorld = (result.report?.warnings ?? []).some(
      (w) => w.name === 'veml:implicit-world:model-url',
    );

    // §6.2/§6.3: one fetch budget for everything this load fetches by URL —
    // the manifest first, since every other reference may name it.
    const budget: FetchBudget = new Map();
    const manifest = await prepareManifest(result.document, budget);
    if (disposed || gen !== generation) return result;

    // The depth buffer's way round is the world's for its whole visit, decided from its document before anything that
    // keeps its own depth (fog volumes, clouds, water, shadow maps) is made, and never switched while it runs.
    const reversedDepth = reversedDepthFor(result.document.environment.clientHints, engineKind);
    if (engine.useReverseDepthBuffer !== reversedDepth) engine.useReverseDepthBuffer = reversedDepth;
    // Drawn about the eye, wherever a camera of the world's goes: its positions stay the world's own.
    const scene = new Scene(engine, options.floatingOrigin === false ? {} : { ...WORLD_SCENE_OPTIONS });
    // The shell's default look (defaultLook.ts) is for a world that declares no look of its own: no light, no
    // environment map, no sky, no planet, no `hints:view`. It is decided from the document, so the world's tone
    // curve (`hints:view tone`, or the default look's at `auto`) is set before anything is built in the scene and
    // no material is compiled twice. A light that arrives later stands the default look down (below).
    setDefaultLook(scene, !declaresLook(result.document));
    let toneAsked: string | null | undefined = result.document.environment.clientHints?.['view.tone'];
    const toneSaid = (t: ResolvedTone): void => {
      if (t.unavailable) log.warn(`[webverse] veml:client-hints:tone-unavailable: this client draws no '${t.unavailable}' curve; its default curve is drawn instead`);
    };
    const firstTone = resolveTone(toneAsked, { defaultLook: hasDefaultLook(scene) });
    applyToneCurve(scene, firstTone.curve);
    toneSaid(firstTone);
    // What Babylon loads for this scene (pictures, sounds, a glb's linked files) is asked for under the same rules.
    setWorldAccess(scene, access);
    scene.collisionsEnabled = true;
    // The world's shadows: lights with cast-shadows attach here, every
    // primitive and glb mesh casts and receives, at the visitor's map size.
    // A world's own light offered for shadows stands the default look down before the rig decides, so the default
    // sun never holds the world's one sun-shadow slot against it (standDownDefaultLook, below).
    let lightOffered: (light: Light) => void = () => {};
    const shadows = createShadowRig(scene, {
      mapSize: options.shadowMapSize?.() ?? DEFAULT_SHADOW_MAP_SIZE,
      engineKind,
      offered: (light) => lightOffered(light),
    });
    shadows.setCasterCap(options.shadowCasters?.() ?? Infinity);
    { const d = options.shadowDetail?.(); if (d) shadows.setDetail(d); }
    // Under the default look a surface drawn unlit casts no shadow (its light is painted in), and the sun's bias
    // follows the map size.
    shadows.setDefaultLook(hasDefaultLook(scene));
    // A camera with no inputs of its own: the controller moves it, so Babylon's keyboard and mouse inputs never load.
    const camera = new TargetCamera('worldCamera', new Vector3(0, 1.77, 0), scene);
    // Near plane: Babylon defaults minZ to 1 m, which CLIPS INTO the world for
    // a first-person walker — the capsule can legitimately rest 0.3 m
    // (CAPSULE_RADIUS_M) from a wall, so a 1 m near plane erases anything an
    // arm's length away (standing at a window cuts its frame open).
    // Must stay well below the capsule radius; 5 cm keeps a
    // 6× margin while holding the near/far ratio sane for depth precision.
    camera.minZ = CAMERA_NEAR_PLANE_M;
    // No placeholder light: the world-owned lighting comes from the
    // environment — the deferred default lighting profile (color/neutral + zero
    // lights) or the world's own declared lights (authoritative).
    const registry = createEntityRegistry();

    // World-owned environment: sets scene.clearColor
    // (background color / neutral) + a neutral IBL, OR the code-split PhotoDome
    // / procedural sky; PLUS exponential lite-fog. Async (panorama /
    // sky chunk); honor the supersede guard on resolve.
    const environment = await applyEnvironment(result.document.environment.background, scene, {
      engineKind,
      defaultLook: hasDefaultLook(scene),
      panoramaChunkLoader: options.panoramaChunkLoader,
      skyChunkLoader: options.skyChunkLoader,
      liteFog: result.document.environment.liteFog,
      ...(result.document.environment.fog ? { fog: result.document.environment.fog } : {}),
    });
    markStage('world-sky');
    if (disposed || gen !== generation) {
      environment.dispose();
      scene.dispose();
      return result;
    }
    // A light the world brings after the look was decided (an include, a fetched prototype, a level, a script)
    // stands the default look down: its rig gives way to the plain rig every lightless world has (its sun's shadow
    // going with it), and the curve `auto` gave, the graded environment, the occlusion and the unlit hold go. The
    // world stays lit: a late lamp lights its corner, the plain rig the rest. The look never comes back.
    const standDownDefaultLook = (): void => {
      if (!hasDefaultLook(scene)) return;
      setDefaultLook(scene, false);
      environment.standDownLook?.();
      applyToneCurve(scene, resolveTone(toneAsked, { defaultLook: false }).curve);
      shadows.setDefaultLook(false);
      if (activeWorld?.scene === scene) activeWorld.ambientOcclusion?.set(false);
    };
    const worldsOwn = (light: Light): boolean => light.name !== DEFAULT_HEMISPHERIC_NAME && light.name !== DEFAULT_KEY_NAME;
    lightOffered = (light) => {
      if (worldsOwn(light)) standDownDefaultLook();
    };
    // A light that asks for no shadow is told of a moment after it is added (the engine announces lights so).
    scene.onNewLightAddedObservable.add((light) => {
      if (worldsOwn(light)) standDownDefaultLook();
    });

    const onProgress: WorldLoadProgressListener = (event) => {
      state.progressLog.push(event);
      options.onProgress?.(event);
    };

    // Collected during THIS build; committed to the session only if it wins.
    const built: AudioBuiltInfo[] = [];
    const capabilities = createCapabilityRegistry();

    // The VEML 4.0 `lighting` profile (specs/veml/profiles/
    // lighting.md): the world opted in to its glb assets' KHR_lights_punctual
    // lights. buildWorld keeps them and reports the delivered count; the
    // default-lighting decision below treats them like declared lights.
    const lightingProfile = result.document.metadata.profiles?.includes('lighting') === true;
    let assetLightCount = 0;

    // The surfaces this build creates; the session's message listener holds
    // anything their pages post before the world commits.
    const htmlSurfaces: HtmlSurface[] = [];
    const lodHandles: LodHandle[] = [];
    // The fog profile's volumes, each with the node of the entity that carries it (fog/fogVolumes.ts).
    const fogPlacements: FogVolumePlacement[] = [];
    // The marks profile's elements, each with the node of the entity that carries it, until their rules arrive.
    let worldMarks: WorldMarks | undefined;
    let marksGone = false;
    const marksWaiting: Array<() => void> = [];
    const placeMarks = (marks: readonly VemlMark[], node: TransformNode | null): void => {
      for (const mark of marks) {
        const declare = (): void => worldMarks!.declare(mark.kind, mark.attributes, node);
        if (worldMarks) declare();
        else marksWaiting.push(declare);
      }
    };
    // §4.8: what this load declares and defers. The same list becomes the
    // world's, so what a later build (an include, a level) defers lands there.
    const declaredBoxes: DeclaredBoxes = new Map();
    const deferredItems: DeferredItem[] = [];
    const releasables = new Map<string, ReleasableModel>();
    const releasable = (model: ReleasableModel): void => void releasables.set(model.entityId, model);
    const deferral: NonNullable<BuildWorldOptions['deferral']> = {
      asset: (item) =>
        deferredItems.push({
          entry: { entityId: item.entityId, tag: item.tag, kind: 'asset', status: 'waiting' },
          box: item.box,
          start: item.start,
          release: item.release,
          reload: item.reload,
        }),
      // Keyed by id and by tag: a glb's registry id does not exist until it
      // loads, so a boxed glb that carries an include is found by its tag.
      declared: (entityId, tag, box) => {
        declaredBoxes.set(entityId, { tag, box });
        declaredBoxes.set(`tag:${tag}`, { tag, box });
      },
    };
    // 3.x `water`/`waterblocker` entities map onto the water profile at build
    // (the profile's Migration section); they join the document's own.
    const legacyWater: VemlWater = { bodies: [], blockers: [] };
    // §4.4: a model with lighter files loads the one the visitor's level calls
    // for, and another in its place when the level changes. The check each
    // frame is one comparison while the level holds; it ends with the scene.
    const assetQuality = options.assetQuality;
    const leveled: import('./assetLevels').LeveledAsset[] = [];
    const assetLevels = assetQuality ? { level: assetQuality, track: (a: import('./assetLevels').LeveledAsset) => void leveled.push(a) } : undefined;
    if (assetQuality) {
      let settled = assetQuality();
      let settling = false;
      scene.onBeforeRenderObservable.add(() => {
        if (settling || assetQuality() === settled) return;
        if (leveled.length === 0) {
          settled = assetQuality();
          return;
        }
        settling = true;
        // Fetched only now: a world whose models have no lighter files, or whose visitor never changes the level, never asks for it.
        void (options.assetLevelsLoader ?? (() => import('./assetLevels')))()
          .then((m) => m.settleAssets(leveled, assetQuality, (message) => log.warn(message)))
          .then((at) => {
            settled = at;
          })
          .catch((err) => log.warn(`[webverse] quality level: ${String(err)}`))
          .finally(() => {
            settling = false;
          });
      });
    }
    buildingSurfaces = htmlSurfaces;
    heldHtmlMessages.length = 0;
    try {
      await buildWorld(result.document, scene, registry, {
        water: {
          body: (body) => legacyWater.bodies.push(body),
          blocker: (blocker) => legacyWater.blockers.push(blocker),
        },
        deferral,
        releasable,
        sounds: (made) => {
          // The mix arrives in a chunk: a sound let go before it does is never added.
          let left = false;
          const added = worldSounds().then((sounds) => (left ? () => undefined : sounds.addModelSound(made)));
          return () => {
            left = true;
            void added.then((leave) => leave());
          };
        },
        beforeTextures,
        ...(assetLevels ? { assetLevels } : {}),
        detailError: () => hints.get('view.detail-error'),
        onProgress,
        fetchImpl: worldFetch,
        gltfChunkLoader: options.gltfChunkLoader,
        engineKind,
        audioGate: gate,
        soundFactory: options.soundFactory,
        onAudioBuilt: (info) => built.push(info),
        capabilityRegistry: capabilities,
        honorEmbeddedLights: lightingProfile,
        shadows,
        onAssetLights: (count) => {
          assetLightCount += count;
        },
        // The html entities (§4.6): their iframes live in the embedder's DOM
        // and follow their quads from updateHtmlSurfaces.
        htmlHost: options.htmlHost,
        onHtmlBuilt: (surface) => htmlBuilt(htmlSurfaces, surface),
        // §4.10: each lod builds the level for where the visitor will stand,
        // in resolveSpawn's order — the authored entry point wins over the
        // `spawn=` override. A tag="spawn" arrival is not known until the
        // entities exist; the first frame's updateLod measures from it.
        viewerPosition: result.document.environment.spawn?.position ?? options.spawnOverride,
        onLodBuilt: (lod) => lodHandles.push(lod),
        onFogVolumes: (volumes, node) => {
          for (const volume of volumes) fogPlacements.push({ volume, node });
        },
        onMarks: placeMarks,
      });
      markStage('world-built');
    } catch (err) {
      // Unexpected build failure (per-asset failures are handled INSIDE
      // buildWorld) — release the partial world, fail loudly. A
      // superseded/disposed loser stays SILENT (the generation-guard
      // contract above; without this check a stale error card could paint
      // over the winning load), but always rethrows.
      registry.disposeAll();
      environment.dispose();
      scene.dispose();
      if (!disposed && gen === generation) {
        loadInFlight = false;
        const message = err instanceof Error ? err.message : String(err);
        log.error(`[webverse] load failed: ${url}`, err);
        emitLifecycle({ kind: 'load-failed', url, errors: [{ kind: 'fatal', message }] });
      }
      throw err;
    }

    if (disposed || gen !== generation) {
      // An unload/newer load superseded this one mid-build — discard.
      registry.disposeAll();
      environment.dispose();
      scene.dispose();
      return result;
    }

    // In a synthesized model world the model IS the world. The usual rule
    // ("a failed asset registers errored; the world still loads") is
    // right for an authored world, where the rest of the world is still
    // there; here the rest of the world is nothing, and applying the rule
    // would give a black screen that reports `loaded: true`. So a model world
    // whose one model failed is a FAILED LOAD: the partial world is
    // released, `load-failed` carries the asset's own fetch failure (the
    // error card names the URL and the reason), and the caller gets NOT ok.
    // Authored worlds keep the usual rule.
    if (isImplicitModelWorld) {
      const entries = registry.all();
      const errored = entries.find((e) => e.status === 'errored');
      if (errored && !entries.some((e) => e.status === 'loaded')) {
        const message = errored.errorMessage ?? 'the model could not be loaded';
        const failure: WorldLoadFailure = {
          kind: 'fetch',
          // `fetchAssetBytes` throws `HTTP <status> <text>` when the server
          // answered; anything else (refused scheme, offline, CORS) rejected
          // before a response existed — the same split loadWorld uses.
          phase: /^HTTP \d/.test(message) ? 'http' : 'network',
          url: errored.assetUrl ?? url,
          message,
        };
        registry.disposeAll();
        environment.dispose();
        scene.dispose();
        loadInFlight = false;
        log.error(`[webverse] load failed: ${url} — the model could not be loaded: ${message}`);
        emitLifecycle({ kind: 'load-failed', url, errors: [failure] });
        return { ok: false, report: { ...result.report, errors: [...result.report.errors, failure] } };
      }
    }

    // Bind the lite-procedural-sky's sun NOW that the registry is
    // populated: the sun `light` entity it names only exists once every
    // entity has been built. No-op for color /
    // panorama / neutral; an unresolved sun-entity-tag falls back to the
    // default sun direction with a warning (never throws).
    environment.bindSunAfterEntities?.(registry, scene);
    // Decide the default lighting profile now that declared `light`
    // entities can be counted: ANY background + zero lights → inject hemispheric
    // + directional key (on top of the branch's own environment lighting: the
    // color/neutral neutral IBL, a panorama's skybox IBL, or a procedural sky's
    // sun + neutral IBL — so a zero-light StandardMaterial world is never black);
    // ≥1 light → the world's lights are authoritative (no injection). Lights
    // DELIVERED by assets under the lighting profile count the same.
    environment.applyDefaultLightingAfterEntities?.(registry, scene, assetLightCount);

    // Resolve the entry pose (spawn chain + auto-frame) now that the
    // registry is populated and mesh world matrices exist, then construct the
    // controller AT that pose (a fresh controller starts un-latched, so
    // hold-until-first-grounded applies while a floor streams).
    // (`isImplicitModelWorld` is read once, just after the parse, above.)
    // §5: with nothing loaded yet, the declared boxes are what there is to frame.
    let declaredExtents: { min: Vector3; max: Vector3 } | null = null;
    for (const { box } of declaredBoxes.values()) {
      declaredExtents =
        declaredExtents === null
          ? { min: box.min.clone(), max: box.max.clone() }
          : { min: Vector3.Minimize(declaredExtents.min, box.min), max: Vector3.Maximize(declaredExtents.max, box.max) };
    }
    const spawn = resolveSpawn({
      spawn: result.document.environment.spawn,
      registry,
      spawnOverride: options.spawnOverride,
      scene,
      cameraFovRad: camera.fov,
      alwaysFrame: isImplicitModelWorld,
      declaredExtents,
    });

    // The water profile: one surface per body, the volume test the controller
    // asks every tick, the tint under a surface. The material arrives from
    // its chunk after entry; a dry world never loads it.
    const declaredWater = result.document.environment.water;
    const water = createWater(
      scene,
      {
        bodies: [...(declaredWater?.bodies ?? []), ...legacyWater.bodies],
        blockers: [...(declaredWater?.blockers ?? []), ...legacyWater.blockers],
      },
      { loader: options.waterChunkLoader, walkables: () => registry.walkableMeshes(), engineKind },
    );
    // The fog profile's volumes: their chunk after entry, only for a world that places one.
    for (const volume of result.document.environment.fogVolumes ?? []) fogPlacements.push({ volume, node: null });
    const fogVolumes = startFogVolumes(scene, camera, engineKind, fogPlacements, () => options.fogVolumeCap?.() ?? 8, options.fogVolumeChunkLoader);
    // The world's fog with its height and patches: its chunk after entry, only for a fog that has them.
    const worldFog = startWorldFog(scene, camera, result.document.environment.fog, options.fogHeightChunkLoader);
    // The physics rig: nothing until a script asks for a body; then the
    // code-split engine, static ground from the walkable set, the visitor's capsule.
    const physics = createPhysicsRig(scene, {
      loader: options.physicsChunkLoader,
      walkables: () => registry.walkableMeshes(),
      gravityMps2: result.document.environment.locomotion?.gravity,
    });
    // The `planet` profile (specs/veml/profiles/planet.md): the world's
    // planets, the root world when it is one and the planet worlds it
    // includes, drawn by the code-split planet system, which also says where
    // the visitor arrives on a planet world. A world without planets never
    // loads it.
    let planets: import('./planet/planetSystem').PlanetSystem | undefined;
    // The sun and the clock this world's script may set (script interface §2.2): kept by the script engine, which
    // hands them over when it starts. A world without scripts has neither.
    let worldSky: WorldSky | undefined;
    let planetsStarting: Promise<typeof planets> | undefined;
    // A site's document is built as an include is, once the world is entered (set below).
    let buildSite: ((href: string, integrity: string | undefined, parent: TransformNode) => Promise<{ dispose(): void } | undefined>) | undefined;
    const startPlanets = (root?: NonNullable<typeof planetDoc>): Promise<typeof planets> =>
      (planetsStarting ??= (async () => {
        try {
          const planetModule = await (options.planetLoader ?? (() => import('./planet/planetSystem')))();
          const gltf = options.gltfChunkLoader ?? (() => import('../engine/gltfChunk'));
          const planetFetch = worldFetch;
          const hashAt = result.report.url.indexOf('#');
          // The pictures the planet's tiles link, fetched once for all of them.
          let pictures: LinkedPictures | undefined;
          const fetchPicture = async (u: string): Promise<Uint8Array> => {
            const response = await planetFetch(u);
            if (!response.ok) throw new Error(`${u}: ${response.status}`);
            return new Uint8Array(await response.arrayBuffer());
          };
          return await planetModule.createPlanetSystem({
            scene,
            camera,
            // Each planet pulls at its own document's gravity; a root world that is not a planet pulls in its space at its own.
            ...(root
              ? { root: { planet: root, url: result.report.url, ...gravityOf(result.document) } }
              : spaceGravityOf(result.document)),
            fragment: hashAt < 0 ? '' : result.report.url.slice(hashAt + 1),
            worldUrl: result.report.url,
            // The root world's own entities, which the planets' floating origin carries.
            worldNodes: () => registry.all().flatMap((e) => (e.rootNode ? [e.rootNode] : [])),
            // The documents the world's includes hold, which its planets' sites share the 64 with.
            treeDocuments: () => budget.size,
            loadSite: (href, integrity, parent) => buildSite?.(href, integrity, parent) ?? Promise.resolve(undefined),
            fetchImpl: (u, init) => planetFetch(u, init),
            // A tile or chunk is named by its URL: what it links is fetched from beside it.
            loadGlb: async (bytes, name) => {
              const chunk = await gltf();
              pictures ??= chunk.createLinkedPictures?.(fetchPicture);
              return chunk.loadGlbContainer(bytes, scene, name, engineKind, { baseUrl: name, horizon: true, ...(pictures ? { pictures } : {}) });
            },
            warn: (name, path) => log.warn(`[webverse] ${name}: ${path}`),
            ...(options.onPlanetPlace ? { onPlace: options.onPlanetPlace } : {}),
            ...(options.planetQuality ? { quality: options.planetQuality() } : {}),
            // The planes the world gives in hints:view replace the ones the planet chooses; one left at auto stays the planet's.
            clip: () => {
              const nearAsked = hints.get('view.near') !== 'auto';
              const farAsked = hints.get('view.far') !== 'auto';
              if (!nearAsked && !farAsked) return {};
              const v = viewCameraOf((n) => hints.get(n), { near: camera.minZ, far: camera.maxZ, fovRad: camera.fov }, reversedDepth);
              return { ...(nearAsked ? { near: v.near } : {}), ...(farAsked ? { far: v.far } : {}) };
            },
            // The world's client hints: the zoom read live (a script may change it), the air as the world declares it.
            zoom: () => hints.get('planet.zoom') === 'on',
            // A planet's look attributes left at `auto` are read from the world's hints:view, and its fog from fog:fog.
            hint: (name) => {
              const own = lookHint((n) => hints.get(n), name);
              const fog = result.document.environment.fog;
              if (fog && (own === undefined || own === null || own === 'auto')) return fogHintFromProfile(name, fog) ?? own ?? null;
              return own ?? null;
            },
            // The world's own sun and clock, where its script has set them: its planets are lit and timed by them.
            worldSun: () => worldSky?.sun() ?? null,
            worldClock: () => worldSky?.clock() ?? null,
            // Each block edit's outcome, told to the world's scripts.
            act: (name, data) => fireAction(actions, name, data, 'shell'),
            // The sun's shadows come from the world's hints; the visitor's shadow-map size still decides whether any are drawn.
            shadows: { mapSize: shadows.report().mapSize, load: () => import('./shadowChunk'), ...(engineKind ? { engineKind } : {}) },
            atmosphere: {
              load: options.atmosphereChunkLoader ?? (() => import('./planet/atmosphereChunk')),
              loadClouds: options.cloudChunkLoader ?? (() => import('./planet/cloudChunk')),
              loadEffects: options.sunEffectsChunkLoader ?? (() => import('./planet/sunEffectsChunk')),
              loadEye: options.eyeChunkLoader ?? (() => import('./planet/eyeChunk')),
              loadTemporal: () => import('./planet/temporalChunk'),
              ...(engineKind ? { engineKind } : {}),
              air: result.document.environment.clientHints?.['planet.air'] ?? 'auto',
            },
          });
        } catch (err) {
          log.warn('[webverse] planet: the planets did not start:', err);
          return undefined;
        }
      })());
    const planetDoc = result.document.environment.planet;
    if (planetDoc) {
      planets = await startPlanets(planetDoc);
      markStage('world-planets-started');
      if (disposed || gen !== generation) {
        planets?.dispose();
        physics.dispose();
        water.dispose();
        environment.dispose();
        scene.dispose();
        return result;
      }
    }

    const navigation = result.document.environment.navigation;
    const controller = createFirstPersonController(
      scene,
      camera,
      gatedInput, // the raw source behind the §8.2 locomotion gate
      planets ? planets.arrival.feet : spawn.feet,
      // Registry-owned meshes, and on a planet its terrain's ground.
      (x, z) => (planets ? [...registry.walkableMeshes(), ...planets.walkableMeshes(x, z)] : registry.walkableMeshes()),
      {
        initialYawRad: planets ? planets.arrival.yaw : spawn.yawRad,
        ...(planets ? { initialPitchRad: planets.arrival.pitch } : {}),
        // VEML §5.2 locomotion hints — the controller clamps (MAY-clamp
        // latitude); absent hints leave its defaults untouched.
        gravityMps2: result.document.environment.locomotion?.gravity,
        jumpHeightM: result.document.environment.locomotion?.jumpHeight,
        // A synthesized model world has no floor — the only walkable
        // geometry is the model. The grounding latch ("after first contact,
        // an empty column is a real ledge") would turn the first step off the
        // model into a fall forever. This world holds whenever nothing is
        // below instead; authored worlds keep the latch.
        holdWhenNoGround: isImplicitModelWorld ? 'always' : 'until-first-contact',
        // VEML §5.1 navigation: absent <navigation> keeps
        // DEFAULT_WALK_SPEED_MPS untouched; a declared
        // element multiplies the spec's 1.4 m/s baseline by `speed` (clamped).
        walkSpeedMps: resolveWalkSpeedMps(navigation?.speed, navigation !== undefined),
        autoJumpOnHold: embedderSettings?.locomotion?.autoJumpOnHold,
        ...(options.lookSpeed ? { lookSpeed: options.lookSpeed } : {}),
        // The water profile: feet under a surface swim.
        // A planet's seas and lakes come from its chunks and terrain, after any declared bodies.
        waterQuery: (feet) => water.query(feet) ?? planets?.waterAt(feet) ?? null,
        // Among planets, flight speeds up with height, so the next planet is in reach.
        flySpeedMps: () => planets?.flySpeed(),
        // Among planets, the one that holds the visitor pulls at its own gravity.
        gravityNowMps2: () => planets?.gravity(),
        unbounded: () => !!planets,
      },
    );
    // VEML §5.1: `modes` is preference-ordered, so the visitor arrives in the first.
    if (navigation?.modes[0] === 'fly') controller.setFlyMode(true);

    // Among planets, the system drives the controller for its floating origin and,
    // when the world's `planet.zoom` hint is on and the world has neither taken the pointer nor bound `zoom`, its zoom on
    // the mouse wheel.
    planets?.attachController(controller);
    const wheelTarget = engine.getRenderingCanvas();
    const onWheel = (e: WheelEvent) => {
      if (!planets || !hints.planetWheelZoom(activeWorld?.bindings.has('zoom') === true)) return;
      e.preventDefault();
      planets.wheel(e.deltaY);
    };
    wheelTarget?.addEventListener('wheel', onWheel, { passive: false });
    const planetWheelOff = () => wheelTarget?.removeEventListener('wheel', onWheel);
    /** A planet world an include brought, carried by `parent`: handed to the planets, started on the first. */
    const addPlanet = async (child: VemlDocument, parent: TransformNode | null, order?: readonly number[]): Promise<void> => {
      const p = await startPlanets();
      if (!p || disposed || gen !== generation) return;
      if (!planets) {
        planets = activeWorld!.planet = p;
        p.attachController(controller);
      }
      await p.addPlanet(child.environment.planet!, docUrls.get(child) ?? '', parent, gravityOf(child).gravity, order, child.environment.clientHints);
    };

    // This world's client hints, before anything that reads them
    // (the script sandbox, the people session).
    hints.load(result.document.environment.clientHints, result.report.url);

    // The main view as the world asks for it (hints:view near, far, fov and shadow reach), now and whenever a script
    // changes one. Every value at `auto` leaves the camera as it was built.
    const viewDefaults = { near: CAMERA_NEAR_PLANE_M, far: camera.maxZ, fovRad: camera.fov };
    let viewWarned = '';
    const applyView = (): void => {
      const view = viewCameraOf((n) => hints.get(n), viewDefaults, reversedDepth);
      if (view.warning && view.warning !== viewWarned) log.warn(`[webverse] ${view.warning}`);
      viewWarned = view.warning ?? '';
      applyViewCamera(camera, view);
      const detail = options.shadowDetail?.();
      if (detail) shadows.setDetail({ ...detail, distance: shadowReachOf((n) => hints.get(n), detail.distance) });
    };
    applyView();
    const viewCameraUnsubscribe = hints.subscribe((name) => {
      if (name === 'view.near' || name === 'view.far' || name === 'view.fov' || name === 'view.shadow-reach') applyView();
    });
    const viewCameraOff = (): void => {
      viewCameraUnsubscribe();
      // The engine outlives the world: the next one starts with the depth buffer the way round it always was.
      if (engine.useReverseDepthBuffer) engine.useReverseDepthBuffer = false;
    };

    // A script's places are the world's. In a world with planets the scene's are not: its entities hang under a node
    // the planet system turns and shifts about the visitor, and that node's own axes are the world's.
    const worldFrame: WorldFrame = () => planets?.worldFrame() ?? null;
    // The world's own cameras (script-interface §6.2): only a world with scripts can make one, so only such a world
    // fetches their rules, alongside its script engine; nothing is drawn for them until a script makes one.
    const camerasModule = result.document.metadata.scripts.length > 0 ? import('./cameras/worldCameras') : undefined;
    let worldCameras: WorldCameras | undefined;
    const makeWorldCameras = (m: typeof import('./cameras/worldCameras')): WorldCameras =>
      m.createWorldCamerasFor({
        registry,
        scene,
        camera,
        StandardMaterial,
        // Only the root world's scripts run in this client (an included document's never do, §6.2).
        root: true,
        presenting: () => options.isPresenting?.() ?? false,
        lowQuality: () => options.assetQuality?.() === 'low',
        // The depth buffer the world started with: reversed (and floating point) only where its document set a plane.
        depthRatioLimit: () => depthRatioLimit(reversedDepth),
        warn: (message) => log.warn(message),
        worldFrame,
      });
    // The marks profile (lines, points and labels): only a world that declares it fetches its rules, and its drawing
    // code follows with the first mark. A script's marks wait for the rules beside the script engine.
    placeMarks(result.document.environment.marks ?? [], null);
    const marksReady = result.document.metadata.profiles?.includes('marks')
      ? (options.marksLoader ?? (() => import('./marks/marks')))()
          .then((m) => {
            if (marksGone) return undefined;
            worldMarks = m.createWorldMarksFor({
              registry,
              scene,
              camera,
              ...(engineKind ? { engineKind } : {}),
              worldUrl: result.report.url,
              fetchImpl: worldFetch,
              integrityFailure,
              warn: (message) => log.warn(message),
              worldFrame,
            });
            for (const declare of marksWaiting.splice(0)) declare();
            return worldMarks;
          })
          .catch((err: unknown) => {
            log.warn('[webverse] marks: the rules for lines, points and labels failed to load; none are drawn', err);
            return undefined;
          })
      : undefined;
    const marksOff = (): void => {
      marksGone = true;
      worldMarks?.dispose();
    };
    const fieldOfView = (): number => {
      const presenting = options.isPresenting?.() ?? false;
      const eye = presenting ? (scene.activeCamera?.rigCameras[0] ?? scene.activeCamera) : null;
      return fieldOfViewDegrees(camera, eye);
    };
    // One bound for all of this world's pages, made fresh per world load: more panels do not buy it more messages a
    // second. The window is fixed, not sliding, so a burst across a second's edge can reach twice the rate.
    const htmlOutgoing = outgoingLimiter();
    const htmlPost = (id: string, data: SerializableValue): boolean =>
      postToHtmlPage(registry.get(id), htmlSurfaces, data, (m) => log.warn(m), htmlOutgoing);
    // The pages this world's scripts make (script-interface §7.1): only a world with scripts and a page to draw
    // on can make one, so only such a world fetches them, alongside its script engine.
    const pagesHost = options.htmlHost;
    const htmlPages =
      pagesHost && result.document.metadata.scripts.length > 0
        ? (options.htmlPagesLoader ?? (() => import('./htmlPages')))()
            .then((m) =>
              m.createHtmlPages({
                scene,
                registry,
                host: pagesHost,
                surfaces: htmlSurfaces,
                worldUrl: result.report.url,
                refuses: (address) => worldAccessOf(scene).refuses(address),
                screenChanged,
                warn: (m2) => log.warn(m2),
                createSurface: createHtmlSurface,
                badScheme,
                applyVemlTransform,
                Vector3,
                // A press the client took over a page is a press on this world, as one on the view is (notePress).
                pressTaken: () => {
                  if (activeWorld) lastPress = { id: (lastPress?.id ?? 0) + 1, at: Date.now(), world: activeWorld };
                },
              }),
            )
            .catch((err: unknown) => {
              log.warn('[webverse] html: HTMLEntity.Create answers null', err);
              return undefined;
            })
        : undefined;

    // Scripting: if the world declares `<script>` entries, load the
    // CODE-SPLIT QuickJS sandbox and execute the scripts in DECLARATION ORDER.
    // A scriptless world never loads the chunk. A
    // script fetch/throw/deadline-interrupt is CAPTURED in the report
    // — the world still enters. Async (chunk load + per-script fetch): honor the
    // generation guard on every await and dispose the partial world on the loser.
    const builtScriptReport = emptyScriptReport();
    builtScriptReport.scriptCount = result.document.metadata.scripts.length;
    // HOIST the on-click map before the sandbox load so a script
    // ButtonEntity.Create can register its handler LIVE (reused for activeWorld +
    // collectEntityHooks below — the SAME object the click dispatcher reads).
    const entityOnClick = new Map<string, string>();
    let sandbox: Sandbox | undefined;
    let builtEntityApi: EntityApiHost | undefined;

    // The world's action bus (§8.1) and its effective input bindings (§8.2).
    // Every world has both: input bindings and html messages fire with no
    // script. The script seam below forwards into the sandbox once there is
    // one; `__actionsInit` runs during the script run, deliveries come later.
    const actions = createActionBus({ warn: (m) => log.warn(m) });
    const bindings = resolveInputBindings(result.document.metadata.inputBindings ?? [], (m) => log.warn(m));
    let actionsSandbox: Sandbox | undefined;
    let deliverCbId = 0;
    const scriptHandlerOffs = new Map<string, () => void>();
    const actionsHost: ActionsScriptHost = {
      init: (cbId) => {
        deliverCbId = cbId;
      },
      on: (name) => {
        if (scriptHandlerOffs.has(name)) return true;
        try {
          scriptHandlerOffs.set(
            name,
            actions.on(name, (data) => {
              if (actionsSandbox && deliverCbId > 0) {
                actionsSandbox.deferResume(deliverCbId, [name, (data ?? null) as SerializableValue], false);
              }
            }),
          );
        } catch {
          return false; // an invalid name
        }
        return true;
      },
      off: (name) => {
        scriptHandlerOffs.get(name)?.();
        scriptHandlerOffs.delete(name);
      },
      fire: (name, data) => fireAction(actions, name, data, 'script'),
    };

    // §9: a 4.0 world's declared capabilities become a plan — what is
    // remembered, what the visitor is asked, what is denied without a
    // question — before any script runs; the gates read it live, so an
    // answer takes effect on the script's next call. A 3.x world keeps its
    // ungated script surface. An included document's declarations are
    // nobody's to grant: its scripts never run.
    let consentState: WorldSessionState['consent'] = { origin: null, entries: [] };
    let consentGate: ConsentGate | undefined;
    // The groups of commands the root document lists (§9); an included document's listing is its own.
    const worldGroups: ReadonlySet<string> | undefined =
      result.report.declaredVersion === '4.0' ? listedGroups(result.document.metadata.capabilities) : undefined;
    if (result.report.declaredVersion === '4.0') {
      let origin = 'null';
      try {
        origin = new URL(result.report.url).origin;
      } catch {
        /* an unparseable address has no origin to attribute to */
      }
      // What the visitor answers is remembered for the world's folder, not for its whole origin: a host serves
      // many authors' worlds from one origin. A world made from a file is answered for the visit only. A world
      // with no folder (its address may be read two ways) is asked nothing and allowed nothing.
      const folder = worldFolder(result.report.url);
      const ledger = madeFromFile(result.report.url) ? createConsentLedger(undefined) : consentLedger;
      const entries = planConsent(result.document.metadata.capabilities, folder ?? '', ledger);
      for (const e of entries) {
        if (folder === null && e.decision === 'pending') e.decision = 'denied';
        if (e.decision === 'unknown') {
          log.warn(`[webverse] capability '${e.capability}' is not in the §9 vocabulary; denied`);
        } else if (e.decision === 'unsupported') {
          log.warn(`[webverse] capability '${e.capability}': this client has no feature that uses it; nothing to grant`);
        }
      }
      consentState = { origin, entries };
      consentGate = {
        granted: (capability) => entries.some((e) => e.capability === capability && e.decision === 'granted'),
      };
      const pending = entries.filter((e) => e.decision === 'pending').map((e) => e.capability);
      if (pending.length > 0 && options.consent) {
        const request: ConsentRequest = { origin, worldUrl: result.report.url, title, capabilities: pending };
        void options.consent
          .request(request)
          .then((answers) => {
            if (disposed || gen !== generation) return;
            for (const e of entries) {
              if (e.decision !== 'pending' || !GATED_CAPABILITIES.has(e.capability)) continue;
              e.decision = answers[e.capability] === 'granted' ? 'granted' : 'denied';
              if (folder !== null) ledger.remember(folder, e.capability, e.decision);
            }
          })
          .catch((err) => log.warn('[webverse] consent: the host failed to answer; denied', err));
      }
    }

    if (result.document.metadata.scripts.length > 0) {
      markStage('world-scripts-start');
      // The cameras' rules, fetched since the hints were read, are awaited beside the script engine, not before it.
      const camerasReady = camerasModule
        ?.then((m) => (worldCameras = makeWorldCameras(m)))
        .catch((err: unknown) => {
          log.warn("[webverse] cameras: the rules for a world's own cameras failed to load; Camera.Create answers null", err);
          return undefined;
        });
      sandbox = await loadSandboxAndRunScripts(result.document, builtScriptReport, gen, {
        scene,
        registry,
        camera,
        controller,
        worldUrl: result.report.url,
        environment, // the WORLD-level Environment.* target
        entityOnClick, // the hoisted on-click map
        captureEntityApi: (api) => { builtEntityApi = api; }, // followers host
        actionsHost, // world.actions
        consentGate, // §9: what the visitor allowed, read live
        ...(worldGroups ? { listedGroups: worldGroups } : {}),
        shadows,
        physics,
        ...(camerasReady ? { worldCameras: camerasReady } : {}),
        ...(marksReady ? { worldMarks: marksReady } : {}),
        fieldOfView,
        htmlPost,
        ...(htmlPages ? { htmlPages } : {}),
        worldFrame,
        onWorldSky: (sky) => (worldSky = sky),
      });
      actionsSandbox = sandbox;
      if (disposed || gen !== generation) {
        sandbox?.dispose();
        worldCameras?.dispose();
        marksOff();
        viewCameraOff();
        controller.dispose();
        registry.disposeAll();
        environment.dispose();
        scene.dispose();
        return result;
      }
    }

    // A declared worldsync session: attach, and draw the others.
    //
    // The remote-avatar mirror factory is the entity API host, which the
    // script path builds only for a scripted world. A published Blender world
    // has no scripts, so a session here builds it too — it is a static import
    // that reuses main-bundle factories, and without it there is
    // nowhere to draw anyone. Every failure is a warning: a session that
    // cannot start must never cost the world (§10.9, service absent).
    // A new world refuses nothing until its own session (if it has one) says otherwise.
    syncGate = () => true;
    // The session's code is fetched now, only because this world syncs; the
    // world does not wait for it, and attaches the session when it arrives.
    let worldsyncReady: Promise<WorldsyncSession | undefined> | undefined;
    const chosenSync = chooseSession(
      selectSynchronization(result.document.metadata.synchronizationServices, IMPLEMENTED_SYNC_TYPES),
    );
    if (chosenSync) {
      if (!builtEntityApi) {
        try {
          builtEntityApi = createScriptEntityApi({
            scene,
            registry,
            camera,
            controller,
            worldUrl: result.report.url,
            navigate: options.navigate,
            gltfChunkLoader: options.gltfChunkLoader,
            fetchImpl: worldFetch,
            engineKind,
            onProgress: options.onProgress,
            environment,
            onClickRegister: (id, handler) => entityOnClick.set(id, handler),
            onClickUnregister: (id) => entityOnClick.delete(id),
            pressable: (id) => entityOnClick.has(id),
            mayMove: (id) => syncGate(id),
            sound: scriptSound,
            scriptInput: options.scriptInput,
            shadows,
            physics,
            worldFrame,
          });
        } catch (err) {
          log.warn('[webverse] worldsync: entity API host failed to build — presence only', err);
        }
      }
      const bridge = builtEntityApi ? createNetEntityBridge(builtEntityApi) : undefined;
      worldsyncReady = (options.syncChunkLoader ?? (() => import('../net/syncChunk')))().then((sync) => {
        if (disposed || gen !== generation) return undefined;
        const avatarUrl = shellAvatar;
        // Who helps this visitor reach the others: the deployment's
        // setting, else what the document declares, else the public STUN list.
        const iceServers = sync.resolveIceServers({
          setting: options.iceServers?.(),
          document: chosenSync.iceServers,
          warn: (m) => log.warn(m),
        });
        const route = options.onMessage ? routeSessionMessage(options.onMessage) : undefined;
        let unreachableSaid = false;
        // The entities that opt in to this session are moved by one visitor at a time, and seen by all.
        const sharedEntities = sync.sharedEntitiesOf(
          result.document.environment.entities,
          chosenSync.id,
          (e) => {
            const entry = e.id !== undefined ? registry.get(e.id) : e.tag !== undefined ? registry.findByTag(e.tag) : undefined;
            return entry?.rootNode && !entry.isDisposed() ? { id: entry.id, node: entry.rootNode } : undefined;
          },
          (m) => log.warn(m),
        );
        return sync.createWorldsyncSession({
          declaration: chosenSync,
          share: { entities: sharedEntities, physics },
          // Who this visitor is to the others: a label, never an identity.
          tag:
            options.visitorName ??
            visitorName(hostStore('visitor')),
          ...(bridge ? { bridge } : {}),
          ...(avatarUrl !== undefined ? { avatarUrl } : {}),
          ...(ownAvatar !== undefined ? { ownAvatarUrl: ownAvatar } : {}),
          // A brought avatar is worn only when it fits under the size this shell sets.
          avatarFits: sync.avatarFitsUnder(sync.AVATAR_MAX_BYTES, worldFetch),
          avatarAllowed: peerAvatarAllowed,
          ...(options.roomTicket !== undefined ? { credential: options.roomTicket } : {}),
          // Joins/leaves/chat are the people channel; the reconnect
          // story (reconnecting/back/refused/ended) is the shell's own notice.
          // Routed per kind by tested code, not a literal here.
          // And a world script's Chat.OnMessage hears each chat line.
          say: (kind: string, fields: Record<string, string>): void => {
            if (kind === 'chat') for (const fn of [...chatListeners]) fn(fields['name'] ?? '', fields['text'] ?? '');
            route?.(kind, fields);
          },
          hints, // how people are drawn
          // The address may be a rendezvous: then the first visitor's
          // tab holds the room and the next connect to it directly. An
          // authority's welcome passes straight through, as before.
          openSocket: (url) =>
            (options.openRendezvous ?? sync.openRendezvousAware)(url, {
              session: chosenSync.session,
              // A room this tab holds is handed on as the page goes.
              ...(typeof window !== 'undefined' ? { pageLifecycle: window } : {}),
              iceServers,
              ...(options.roomTicket !== undefined ? { credential: options.roomTicket } : {}),
              // Once per world: the reconnect ladder opens a socket per
              // attempt, and the visitor needs telling once, not per attempt.
              onUnreachable: () => {
                if (unreachableSaid) return;
                unreachableSaid = true;
                route?.('unreachable', {});
              },
              log,
            }),
          // Feet + yaw are the whole of a first-person pose; in VR, the
          // head's x/z and yaw over the feet (networkPose).
          pose: () => {
            const feet = controller.feetPosition();
            return sync.networkPose({ x: feet.x, y: feet.y, z: feet.z }, controller.yaw, options.headPose?.() ?? null);
          },
          log,
        });
      }).catch((err: unknown) => {
        log.warn(`[webverse] worldsync: session for ${chosenSync.address} failed to start`, err);
        return undefined;
      });
    }

    // Wire input events + on-load/on-click AFTER the scripts ran: the handlers
    // they name are defined by the scripts. Collect the `on-load-event` /
    // button `on-click-event` handlers from the parsed doc, resolving each to
    // its registry id (explicit VEML id, else first-tag match). On-load fires
    // ONCE on the NEXT tick.
    const inputEvents = result.document.metadata.inputEvents;
    // The on-click map was HOISTED above (script buttons already
    // registered live); collectEntityHooks now ADDS the VEML buttons (additive).
    const pendingOnLoad: string[] = [];
    // Collected for every world: the 3.x `Handler("id")` strings only matter
    // with a sandbox (tickScripts checks), but a 4.0 `on-load` ACTION fires on
    // the bus whether or not the world has scripts.
    const pendingOnLoadActions: Array<{ action: string; entityId: string }> = [];
    collectEntityHooks(
      result.document.environment.entities,
      registry,
      entityOnClick,
      pendingOnLoad,
      pendingOnLoadActions,
    );
    // §6.4: a host's on-load fires only after its instances finish expanding;
    // the ones waiting on a fetched definition are held back until then.
    const awaitingHosts = new Set(instanceSitesOf(result.document.environment.entities, registry).map((s) => s.hostId));
    const heldOnLoad = pendingOnLoadActions.filter((p) => awaitingHosts.has(p.entityId));
    for (const h of heldOnLoad) pendingOnLoadActions.splice(pendingOnLoadActions.indexOf(h), 1);

    // §8.2: the client drives an input only while its binding is the built-in.
    locomotion.move = isBuiltInAction(bindings.get('move') ?? '');
    locomotion.look = isBuiltInAction(bindings.get('look') ?? '');

    // The look of the view a world asks for (hints:view): exposure, bloom, the
    // sun's flare, a colour grade. Its code-split module is fetched once the
    // world, or a script of its, sets one; a world that asks for none never
    // loads it. While the world has planets, their views draw the look.
    let viewLook: { tick(deltaMs: number): void; dispose(): void } | undefined;
    let viewLookAsked = false;
    let viewLookGone = false;
    const raiseViewLook = (): void => {
      if (viewLookAsked || viewLookGone || !VIEW_LOOK_HINTS.some((k) => hints.get(`view.${k}`) !== 'auto')) return;
      viewLookAsked = true;
      void (options.viewLookLoader ?? (() => import('./view/viewLook')))().then(
        (m) => {
          if (viewLookGone) return;
          viewLook = m.createViewLook({
            scene,
            camera,
            ...(engineKind ? { engineKind } : {}),
            hint: (name) => hints.get(name),
            worldUrl: result.report.url,
            ...(options.planetQuality ? { quality: options.planetQuality } : {}),
            standDown: () => planets !== undefined,
            // A look's files (a colour grade's table) are the world's to ask for, under its rules.
            fetchImpl: (u: string) => worldFetch(u),
            warn: (name, detail) => log.warn(`[webverse] ${name}: ${detail}`),
          });
        },
        (err) => log.warn('[webverse] view look unavailable:', err),
      );
    };
    const viewLookUnsubscribe = hints.subscribe((name) => {
      if (name === 'view.tone') {
        toneAsked = hints.get('view.tone');
        const tone = resolveTone(toneAsked, { defaultLook: hasDefaultLook(scene) });
        applyToneCurve(scene, tone.curve);
        toneSaid(tone);
        return;
      }
      if (name.startsWith('view.')) raiseViewLook();
    });
    const viewLookFrame = scene.onBeforeRenderObservable.add(() => viewLook?.tick(engine.getDeltaTime()));
    raiseViewLook();
    const viewLookOff = (): void => {
      viewLookGone = true;
      viewLookUnsubscribe();
      scene.onBeforeRenderObservable.remove(viewLookFrame);
      viewLook?.dispose();
    };

    markStage('world-active');
    activeWorld = {
      scene,
      camera,
      controller,
      registry,
      spawn,
      environment,
      sandbox,
      inputEvents,
      controlFlags: result.document.metadata.controlFlags,
      navigation,
      entityOnClick,
      pendingOnLoad,
      actions,
      bindings,
      pendingOnLoadActions,
      htmlSurfaces,
      entityApi: builtEntityApi, // the CAMERA & RIG FOLLOWER host
      // the declared session, attached when its code has arrived (below)
      lods: lodHandles,
      deferred: deferredItems,
      releasables,
      shadows,
      water,
      fogVolumes,
      worldFog,
      physics,
      ...(planets ? { planet: planets } : {}),
      planetWheelOff,
      viewLookOff,
      viewCameraOff,
      ...(worldCameras ? { worldCameras } : {}),
      marksOff,
    };
    // The world's sounds, made while it was built or later, are its own from here.
    soundsHome = activeWorld;
    if (worldSoundsNow) activeWorld.sounds = worldSoundsNow;
    // The vehicles profile: a world that declares it and carries a car fetches its code now, and its cars are
    // driven once it arrives. A world without one never fetches it.
    const carEntities: VemlEntity[] = [];
    if (result.document.metadata.profiles?.includes('vehicles')) {
      const walkCars = (list: readonly VemlEntity[]): void => {
        for (const e of list) {
          if (e.vehicleCar) carEntities.push(e);
          walkCars(e.children);
        }
      };
      walkCars(result.document.environment.entities);
    }
    if (carEntities.length > 0) {
      const world = activeWorld;
      void (options.vehicleChunkLoader ?? (() => import('./vehicles/vehicleChunk')))().then(
        (chunk) => {
          if (activeWorld !== world || disposed || gen !== generation) return;
          world.vehicles = chunk.startWorldVehicles({
            cars: carEntities.map((e) => ({
              attributes: e.vehicleCar!.attributes,
              find: () => {
                const entry = e.id !== undefined ? registry.get(e.id) : e.tag !== undefined ? registry.findByTag(e.tag) : undefined;
                return entry?.rootNode && !entry.isDisposed() ? { id: entry.id, tag: entry.tag, node: entry.rootNode } : undefined;
              },
            })),
            scene,
            controller,
            input: options.input,
            walkables: () => registry.walkableMeshes(),
            nodeOf: (id) => registry.get(id)?.rootNode,
            mayMove: (id) => syncGate(id),
            claim: (id) => world.worldsync?.claim(id) ?? Promise.resolve(true),
            hold: (id, on) => world.worldsync?.hold(id, on),
            warn: (m) => log.warn(m),
            ...(typeof document !== 'undefined' ? { doc: document } : {}),
          });
        },
        (err: unknown) => log.warn('[webverse] vehicles: their code did not load; the cars stay parked', err),
      );
    }
    if (worldsyncReady) {
      const world = activeWorld;
      syncStarting = worldsyncReady.then((session) => {
        if (!session) return;
        // A world left while the code was on its way never joins.
        if (activeWorld !== world || disposed || gen !== generation) session.dispose();
        else {
          world.worldsync = session;
          syncGate = (id) => session.mayMove(id);
        }
      });
    }
    // The world is live: anything its pages posted while it was being built
    // fires now, after the scripts registered their handlers.
    buildingSurfaces = undefined;
    for (const held of heldHtmlMessages.splice(0, heldHtmlMessages.length)) {
      if (held.surface.onMessage) fireAction(actions, held.surface.onMessage, held.data, 'on-message');
    }
    loadInFlight = false;
    audioBuilt = built;
    capabilityReport = capabilities.report();
    scriptReport = builtScriptReport;
    state.url = result.report.url;
    state.consent = consentState;
    state.manifest = manifest.report;
    state.shadows = shadows.report();
    refreshState();
    log.debug(`[webverse] load: entered ${url}`);
    if (capabilityReport.gaps.length > 0) {
      log.debug('[webverse] load: capability report', capabilityReport);
    }
    emitLifecycle({ kind: 'world-entered', url, title });
    // The default look's sun shadow and ambient occlusion wait until the world is walkable.
    if (hasDefaultLook(scene)) {
      const world = activeWorld;
      world.ambientOcclusion = startDefaultLook({
        scene,
        camera,
        ...(engineKind ? { engineKind } : {}),
        walkable: () => registry.walkableMeshes(),
        shadows,
        eye: { x: spawn.feet.x, y: spawn.feet.y + EYE_HEIGHT_M, z: spawn.feet.z },
        shadowsChanged: () => {
          if (activeWorld === world) state.shadows = shadows.report();
        },
        occlusion: options.ambientOcclusion?.() ?? false,
        ...(options.ambientOcclusionLoader ? { occlusionLoader: options.ambientOcclusionLoader } : {}),
        warn: (detail) => log.warn(`[webverse] ambient occlusion unavailable: ${detail}`),
      }).ambientOcclusion;
    }
    // A listed group's code is fetched now that the world is walkable, so its first use does not wait for it.
    if (worldGroups?.has('physics')) physics.prepare();
    if (worldGroups?.has('sound')) void worldSounds();

    // §6.2/§6.4: included documents and fetched prototypes come after entry,
    // never before it, out of one fetch budget. Each builds with the root's
    // own options, aimed at the entity that named it.
    const buildUnder = (
      entities: readonly VemlEntity[],
      parent: TransformNode | null,
      lighting: boolean,
      doc: VemlDocument = result.document,
      // Whose entities these are: another document's (an include, or what an include composes) or the root world's
      // own (its prototypes' instances, its placements, its lod levels). Told, not guessed from where they hang.
      included: boolean = doc !== result.document,
    ): Promise<void> => {
      const arrived: LodHandle[] = [];
      return buildWorld(doc, scene, registry, {
        ...(included ? { included: true } : {}),
        ...(assetLevels ? { assetLevels } : {}),
        detailError: () => hints.get('view.detail-error'),
        onProgress,
        fetchImpl: worldFetch,
        gltfChunkLoader: options.gltfChunkLoader,
        engineKind,
        audioGate: gate,
        soundFactory: options.soundFactory,
        onAudioBuilt: (info) => built.push(info),
        capabilityRegistry: capabilities,
        honorEmbeddedLights: lighting,
        shadows,
        htmlHost: options.htmlHost,
        onHtmlBuilt: (surface) => htmlBuilt(htmlSurfaces, surface),
        rootEntities: entities,
        rootParent: parent,
        deferral,
        releasable,
        sounds: (made) => {
          // The mix arrives in a chunk: a sound let go before it does is never added.
          let left = false;
          const added = worldSounds().then((sounds) => (left ? () => undefined : sounds.addModelSound(made)));
          return () => {
            left = true;
            void added.then((leave) => leave());
          };
        },
        beforeTextures,
        // A lod arriving after entry picks its level from where the camera is now.
        viewerPosition: camera.globalPosition.clone(),
        onLodBuilt: (lod) => {
          lodHandles.push(lod);
          arrived.push(lod);
        },
      }).then(() => {
        capabilityReport = capabilities.report();
        state.capabilities = capabilityReport;
        // A lod that came with this build finishes its entry level now that it
        // stands — unless it declared bounds, in which case it waits to be seen
        // exactly as a root lod does (§4.8 holds at every level of composition).
        for (const lod of arrived) startOrDeferLod(lod);
      });
    };
    const entered = activeWorld;
    // A child never gains capabilities from its parent (§5.12): its own
    // profile declaration decides, not the root's — for its entities and for
    // what its own prototypes bring, since expansion happens inside the
    // instantiating document (§6.4).
    const lightingOf = (doc: VemlDocument): boolean => doc.metadata.profiles?.includes('lighting') === true;
    /** An include's build, which hands an included planet world to the planets once its entities stand. */
    const planetsToo =
      (build: (child: VemlDocument, parent: TransformNode | null) => Promise<void>) =>
      (child: VemlDocument, parent: TransformNode | null, order?: readonly number[]): Promise<void> =>
        build(child, parent).then(() => (child.environment.planet ? addPlanet(child, parent, order) : undefined));
    // A site is an include placed on a planet (the planet profile's Sites): its document built under the node the
    // planet gives, with the documents it includes, holding no planet anywhere in that tree, and let go of with every
    // entity under that node. Its includes share the world's fetches, so loading a site again fetches nothing again.
    buildSite = async (href, integrity, parent) => {
      const read = await fetchIncluded(href, integrity, worldFetch);
      if (!read.ok || disposed || gen !== generation || parent.isDisposed()) return undefined;
      if (read.document.environment.planet) {
        log.warn(`[webverse] veml:planet:planet-in-site: ${href}`);
        return undefined;
      }
      warnInertIncludeSurfaces(read.document, href);
      await buildUnder(read.document.environment.entities, parent, lightingOf(read.document), read.document);
      const own = includeSitesOf(read.document.environment.entities, registry);
      if (own.length > 0 && !disposed && gen === generation && !parent.isDisposed()) {
        await composeIncludesFor(
          read.document,
          href,
          own,
          gen,
          entered,
          (child, under) => {
            if (child.environment.planet) {
              log.warn(`[webverse] veml:planet:planet-in-site: ${docUrls.get(child) ?? href}`);
              return Promise.resolve();
            }
            return buildUnder(child.environment.entities, under, lightingOf(child), child);
          },
          childPrototypes,
          budget,
          declaredBoxes,
        );
      }
      return {
        // Every entity under the node first, then each let go: an entity let go of takes its node out of the tree, and
        // with it the way to the ones under it.
        dispose: () => registry.all().filter((e) => e.rootNode?.isDescendantOf(parent)).forEach((e) => e.dispose()),
      };
    };

    // The world's placements (client-hints profile, hints:placements): what
    // people put in it after it was published, read from the store the
    // document names and drawn beside the document's own entities; edited by
    // whoever the store lets. Loaded only for a world that names a store, so
    // the fast path of every other world carries none of it.
    if (hints.get('placements.src')) {
      void (async () => {
        try {
          const { createPlacementsView } = await (options.placementsViewLoader ?? (() => import('./placements/placementsView')))();
          if (disposed || gen !== generation) return;
          entered.placements = createPlacementsView({
            scene,
            camera,
            cast: (origin, dir, reach, pick) => castNearest(scene, origin, dir, reach, pick),
            canvas: scene.getEngine().getRenderingCanvas(),
            documentUrl: result.report.url,
            hint: (name) => hints.get(name),
            fetchImpl: worldFetch,
            build: (entities) => buildUnder(entities, null, lightingOf(result.document)),
            entity: (id) => registry.get(id),
            act: (name, data) => fireAction(actions, name, data, 'shell'),
            warn: (name, path) => log.warn(`[webverse] ${name}: ${path}`),
            // The styles the palette names, and the visitor's choice among them, for the menu.
            offerStyles: options.onPlacementStyles,
            // Who signs in to edit is who the visitor is: the shell may name them by it.
            ...(options.onSignedIn ? { onSignedIn: options.onSignedIn } : {}),
            ...(options.placementsSeams ?? {}),
          });
        } catch (err) {
          log.warn('[webverse] placements: the store could not be read:', err);
        }
      })();
    }
    const prototypeWork: Array<Promise<PrototypeOutcome[]>> = [];
    const childPrototypes = (child: VemlDocument): Promise<PrototypeOutcome[]> => {
      const work = composePrototypes(child, gen, entered, budget, [], (entities, parent) =>
        buildUnder(entities, parent, lightingOf(child), result.document, true),
      );
      prototypeWork.push(work);
      return work;
    };

    // §4.10: a level not yet built is built the first time it is needed —
    // its entities under its node, then its own instances (an inline one is
    // already among the entities; an href one is fetched now, out of the same
    // budget), its includes (§6.2, deferral and all), and its entities'
    // on-load actions queued for the next tick. The level's own document
    // decides its prototypes and its profile.
    const buildLodLevel = async (lod: LodHandle, i: number, entitiesBuilt = false): Promise<void> => {
      const level = lod.levels[i]!;
      const doc = lod.document;
      const lighting = doc.metadata.profiles?.includes('lighting') === true;
      if (!entitiesBuilt) await buildUnder(level.entities, level.node, lighting, doc);
      if (disposed || gen !== generation) return;
      const levelSites = includeSitesOf(level.entities, registry);
      if (levelSites.length > 0) {
        const entries = await composeIncludesFor(
          doc,
          result.report.url,
          levelSites,
          gen,
          entered,
          planetsToo((child, parent) => buildUnder(child.environment.entities, parent, lightingOf(child), child)),
          childPrototypes,
          budget,
          declaredBoxes,
        );
        if (disposed || gen !== generation) return;
        state.includes = { ...state.includes, entries: [...state.includes.entries, ...entries] };
      }
      collectEntityHooks(level.entities, registry, entered.entityOnClick, [], entered.pendingOnLoadActions);
      const host: VemlEntity = {
        type: 'container',
        id: level.hostId,
        children: level.entities,
        placementSockets: [],
        ...(level.pendingInstances !== undefined ? { pendingInstances: level.pendingInstances } : {}),
      };
      const scoped: VemlDocument = { ...doc, environment: { ...doc.environment, entities: [host] } };
      const entries = await composePrototypes(scoped, gen, entered, budget, [], (entities, parent) =>
        buildUnder(entities, parent, lighting, doc),
      );
      if (entries.length > 0 && !disposed && gen === generation) {
        state.prototypes = { ...state.prototypes, entries: [...state.prototypes.entries, ...entries] };
      }
    };
    entered.buildLodLevel = buildLodLevel;
    // A lod whose entities were built with its document still needs its
    // instances and on-load; one that declared bounds (§4.8) waits for the
    // visitor to see its box before building even that level. The same rule
    // whether the lod came with the root or arrived through an include or a
    // prototype.
    const startOrDeferLod = (lod: LodHandle): void => {
      const box = lod.deferredBox;
      if (box === undefined) {
        trackLodBuild(buildLodLevel(lod, lod.active, true));
        return;
      }
      deferredItems.push({
        entry: { entityId: lod.entityId, tag: registry.get(lod.entityId)?.tag ?? lod.entityId, kind: 'lod', status: 'waiting' },
        box,
        start: () => {
          lod.deferredBox = undefined;
          const level = lod.levels[lod.active]!;
          if (level.built) return Promise.resolve();
          level.built = true;
          const work = buildLodLevel(lod, lod.active);
          trackLodBuild(work);
          return work;
        },
      });
    };
    for (const lod of [...lodHandles]) startOrDeferLod(lod);
    state.prototypes = { settled: false, entries: [] };
    const includesDone = startIncludeComposition(
      result.document,
      result.report.url,
      gen,
      entered,
      planetsToo((child, parent) => buildUnder(child.environment.entities, parent, lightingOf(child), result.document, true)),
      childPrototypes,
      budget,
      declaredBoxes,
    );
    // An `on` link looks for its planet through the includes the world defers too (the planet profile's Arrival):
    // while it looks, each loads whether seen or not, and the link that found no planet once all are in says so.
    // Until a planet arrives there is no planet system, so the link is read from the URL itself.
    const hash = result.report.url.indexOf('#');
    const linkOn = hash >= 0 && new URLSearchParams(result.report.url.slice(hash + 1)).has('on');
    const seeking = (): boolean => (planets ? planets.seeking() : linkOn);
    const deferredIncludes = (status: 'waiting' | 'loading') =>
      deferredItems.filter((d) => d.entry.kind === 'include' && d.entry.status === status);
    void includesDone.then(async () => {
      while (seeking() && !disposed && gen === generation) {
        const waiting = deferredIncludes('waiting');
        for (const item of waiting) startDeferred(item);
        const loading = deferredIncludes('loading');
        if (loading.length === 0) break;
        await Promise.all(loading.map((d) => d.promise));
      }
      planets?.settled();
    });
    prototypeWork.push(
      composePrototypes(result.document, gen, entered, budget, heldOnLoad, (entities, parent) =>
        buildUnder(entities, parent, lightingProfile),
      ),
    );
    // Every document's prototypes are known only once the includes have
    // settled, so the report settles after both.
    void includesDone
      .then(() => Promise.all(prototypeWork))
      .then((lists) => {
        if (disposed || gen !== generation) return;
        state.prototypes = { settled: true, entries: lists.flat() };
        refreshState();
      });
    return result;
  };

  return {
    active(): ActiveView {
      return activeWorld ?? noWorld;
    },
    loadWorld(url: string): Promise<VemlParseResult> {
      const run = opQueue.then(() => doLoad(url));
      opQueue = run.catch(() => undefined); // keep the queue alive on failure
      return run;
    },
    loadInlineWorld(htmlText: string, worldDocUrl: string): Promise<VemlParseResult> {
      // Same op-queue + build half as loadWorld, but the fetch step
      // is the inert parse of the passed HTML string (the self-boot
      // page's own serialized source). Single active world preserved.
      const run = opQueue.then(() =>
        doLoad(worldDocUrl, () => parseInlineWorldDocument(htmlText, worldDocUrl)),
      );
      opQueue = run.catch(() => undefined);
      return run;
    },
    unloadWorld(): void {
      unloadNow();
    },
    tickScripts(deltaMs: number, drawsFrame = true): void {
      // The render-loop hook (main.ts). Drives host time for the
      // active world's sandbox; no-op when no world / no scripts. Never throws
      // (a sandbox tick failure must not break the render loop).
      const world = activeWorld;
      if (!world) return;
      // The first tick is the last of the world's load: a light its on-load handlers make counts as there at load.
      if (!world.ticked) {
        world.ticked = true;
        if (world.environment.atLoad) {
          world.environment.atLoad(() => tickWorld(world, deltaMs, drawsFrame));
          return;
        }
      }
      tickWorld(world, deltaMs, drawsFrame);
    },
    updateFollowers(): void {
      // The render-loop hook (main.ts/selfBootCore.ts). Drives the
      // active world's camera/rig follow loop; no-op when no world / no script
      // host. Never throws (a follow failure must not break the render loop).
      const world = activeWorld;
      if (!world?.entityApi) return;
      world.entityApi.updateFollowers(options.isPresenting?.() ?? false);
    },
    updateWater(deltaMs: number): void {
      const world = activeWorld;
      if (!world) return;
      try {
        world.water.tick(deltaMs / 1000, world.camera.position);
      } catch {
        /* a water tick failure must not break the render loop */
      }
    },
    updatePhysics(deltaMs: number): void {
      const world = activeWorld;
      if (!world) return;
      world.vehicles?.tick(deltaMs / 1000);
      // Each sound to where its node now is, at the visitor's mute and volume.
      if (world.sounds) {
        world.sounds.setMaster(soundMaster());
        world.sounds.tick();
      }
      try {
        world.physics.tick(deltaMs / 1000, world.controller.feetPosition());
      } catch {
        /* a physics tick failure must not break the render loop */
      }
    },
    updateCharacters(deltaMs: number): void {
      // The render-loop hook (main.ts/selfBootCore.ts). Drives the
      // active world's KINEMATIC character motion (the Jump arc + SURFACE-mode
      // gravity); no-op when no world / no script host. Never throws (a motion
      // failure must not break the render loop).
      const world = activeWorld;
      if (!world?.entityApi) return;
      world.entityApi.updateCharacters(deltaMs);
    },
    updateSync(deltaMs: number): void {
      // The render-loop hook (main.ts/selfBootCore.ts). Drives the active
      // world's sync session: our pose out at its cadence, the mirrors walked
      // toward their targets, the reconnect ladder timed. No-op when no world
      // or no session. Never throws (a session failure must not break the
      // render loop).
      const world = activeWorld;
      if (!world?.worldsync) return;
      try {
        world.worldsync.tick(deltaMs);
      } catch (err) {
        log.warn('[webverse] worldsync: tick threw:', err);
      }
    },
    updatePlanet(deltaMs: number): void {
      const world = activeWorld;
      if (!world?.planet) return;
      try {
        world.planet.tick(deltaMs);
      } catch (err) {
        log.warn('[webverse] planet: tick threw:', err);
      }
    },
    updateLod(): void {
      const world = activeWorld;
      if (!world || world.lods.length === 0) return;
      try {
        const now = clock();
        // A script's body (moving or not) holds the meshes it was given: that entity keeps its model.
        const keep = (id: string): boolean => world.physics.hasBody(id);
        world.camera.computeWorldMatrix();
        const eye = world.camera.globalPosition;
        for (const lod of world.lods) {
          if (lod.node.isDisposed()) continue;
          const distance = Vector3.Distance(freshAbsolutePosition(lod.node), eye);
          const next = selectLodLevel(
            lod.levels.map((l) => l.range),
            distance,
            lod.active,
          );
          if (next !== lod.active) {
            lod.active = next;
            lod.levels.forEach((l, i) => l.node.setEnabled(i === next));
            // A lod still waiting behind its declared box builds nothing yet (§4.8).
            if (lod.deferredBox === undefined) {
              const level = lod.levels[next]!;
              if (!level.built && world.buildLodLevel) {
                level.built = true;
                trackLodBuild(world.buildLodLevel(lod, next));
              } else if (levelReleased.has(level)) {
                // In use again: what it let go comes back.
                levelReleased.delete(level);
                for (const model of modelsUnder(world, level)) trackLodBuild(model.reload());
              }
            }
          }
          // A built level out of use for long enough lets its models go; its entities stay.
          lod.levels.forEach((level, i) => {
            if (i === lod.active || !level.built) {
              levelIdleSince.delete(level);
              return;
            }
            const since = levelIdleSince.get(level);
            if (since === undefined) {
              levelIdleSince.set(level, now);
              return;
            }
            if (levelReleased.has(level) || now - since < RELEASE_AFTER_MS) return;
            levelReleased.add(level);
            for (const model of modelsUnder(world, level)) model.release(keep);
          });
        }
      } catch (err) {
        log.warn('[webverse] lod: update threw:', err);
      }
    },
    async lodIdle(): Promise<void> {
      while (lodBuilds.size > 0) await Promise.all([...lodBuilds]);
    },
    forgetConsent(origin?: string): void {
      const target = origin ?? state.consent.origin;
      if (target) consentLedger.forget(target);
    },
    updateDeferred(): void {
      const world = activeWorld;
      if (!world || world.deferred.length === 0) return;
      try {
        world.camera.computeWorldMatrix();
        const eye = world.camera.globalPosition;
        const waiting = world.deferred.filter((d) => d.entry.status === 'waiting' || d.entry.status === 'released');
        if (waiting.length > 0) {
          const planes = frustumPlanesOf(world.camera);
          for (const item of waiting) {
            if (!shouldLoad(item.box, eye, planes)) continue;
            if (item.entry.status === 'released') reloadDeferred(item);
            else startDeferred(item);
          }
        }
        // §4.8 the other way: a model the visitor has stayed far from is let go.
        // By distance alone, so turning round lets nothing go.
        const now = clock();
        let feet: Vector3 | undefined;
        for (const item of world.deferred) {
          if (item.entry.status !== 'loaded' || !item.release) continue;
          feet ??= world.controller.feetPosition();
          if (!farEnoughToRelease(item.box, eye, feet)) {
            item.farSince = undefined;
            continue;
          }
          item.farSince ??= now;
          if (now - item.farSince < RELEASE_AFTER_MS) continue;
          item.farSince = undefined;
          if (item.release((id) => world.physics.hasBody(id))) item.entry.status = 'released';
        }
      } catch (err) {
        log.warn('[webverse] deferral: update threw:', err);
      }
    },
    async syncIdle(): Promise<void> {
      await syncStarting;
    },
    async deferredIdle(): Promise<void> {
      while (deferredLoads.size > 0) await Promise.all([...deferredLoads]);
    },
    portals(): readonly PortalEntry[] {
      return activeWorld?.registry.portals() ?? [];
    },
    walkableMeshes(): readonly AbstractMesh[] {
      return activeWorld?.registry.walkableMeshes() ?? [];
    },
    fogVolumeCounts(): { placed: number; drawn: number } {
      return activeWorld?.fogVolumes.layer()?.counts() ?? { placed: 0, drawn: 0 };
    },
    state(): WorldSessionState {
      refreshAudioDynamic();
      refreshSpawnDynamic();
      // Reflect async registry changes (network mirrors created/
      // removed after load) in the entities snapshot; version-guarded, so a
      // steady world with no set change pays only an integer compare.
      refreshEntitiesDynamic();
      // Attachment, membership and mirrors change on the wire,
      // not on a lifecycle event.
      state.sync = activeWorld?.worldsync?.state() ?? null;
      state.water = activeWorld
        ? { ...activeWorld.water.report(), swimming: activeWorld.controller.isSwimming() }
        : { ...emptyWaterReport(), swimming: false };
      state.physics = activeWorld ? activeWorld.physics.report() : emptyPhysicsReport();
      // Lod levels switch with the camera, not on a lifecycle event.
      // Casters arrive with includes, prototypes, lods and scripts, after entry.
      if (activeWorld) state.shadows = activeWorld.shadows.report();
      state.lods = (activeWorld?.lods ?? []).map((lod) => ({
        entityId: lod.entityId,
        active: lod.active,
        built: lod.levels.flatMap((l, i) => (l.built ? [i] : [])),
      }));
      // What waits behind declared bounds changes as the camera moves.
      state.deferred = (activeWorld?.deferred ?? []).map((d) => ({ ...d.entry }));
      // The procedural sky's material-readiness + live sun
      // direction change WITHOUT a lifecycle event (ready flips once the
      // ShaderMaterial compiles; the sun tracks the light per frame).
      activeWorld?.environment.refreshInfo?.();
      return state;
    },
    audioGate(): AudioGestureGate {
      return gate;
    },
    worldInputEvents(): readonly VemlInputEvent[] {
      return activeWorld?.inputEvents ?? [];
    },
    worldControlFlags(): VemlControlFlags | undefined {
      return activeWorld?.controlFlags;
    },
    worldToken(): unknown {
      // The active-world object identity — changes on every successful load /
      // unload (undefined in the no-world state). The dispatcher rebuilds its
      // handler map on change + bails mid-drain if a handler navigated.
      return activeWorld ?? NO_WORLD_TOKEN;
    },
    dispatchScriptEvent(expr: string): void {
      const world = activeWorld;
      if (!world?.sandbox) return;
      const err = world.sandbox.dispatch(expr, '(inputevent)');
      if (err) {
        log.error(
          `[webverse] script: ${err.interrupted ? 'interrupted' : 'error'} in inputevent: ${err.message}`,
        );
      }
    },
    pickScriptEntityAt(x: number, y: number, locked: boolean): string | null {
      const world = activeWorld;
      if (!world) return null;
      return pickEntity(buildScriptAimRay(world.camera, engine, x, y, locked), pickableEntities(world))?.id ?? null;
    },
    pickEntityAlongRay(ray: Ray): string | null {
      const world = activeWorld;
      if (!world) return null;
      return pickEntity(ray, pickableEntities(world))?.id ?? null;
    },
    pressDoesSomething(id: string): boolean {
      const world = activeWorld;
      if (!world) return false;
      if (world.entityOnClick.get(id) != null) return true;
      if (world.vehicles?.carOf(id) != null) return true;
      const bound = world.bindings.get('interact');
      return bound !== undefined && !isBuiltInAction(bound);
    },
    dropSync(): boolean {
      return activeWorld?.worldsync?.dropTransport() ?? false;
    },
    present(name: string | undefined, avatar: string | undefined): boolean {
      return activeWorld?.worldsync?.present(name, avatar) ?? false;
    },
    chat(text: string): boolean {
      return activeWorld?.worldsync?.chat(text) ?? false;
    },
    messagesMembers(): Array<{ name: string; self: boolean }> {
      return (activeWorld?.worldsync?.state().members ?? []).map((m) => ({ name: m.name, self: m.self }));
    },

    isInputBound(input: BindableInput): boolean {
      return activeWorld?.bindings.has(input) === true;
    },

    notePress(free: boolean): void {
      if (!free && activeWorld) lastPress = { id: (lastPress?.id ?? 0) + 1, at: Date.now(), world: activeWorld };
      else if (free && activeWorld) lastFreeOn = activeWorld;
    },

    coreInput(input: BindableInput, data: unknown, meta?: { pointerFree?: boolean }): void {
      const world = activeWorld;
      if (!world) return;
      // A press gets into a car, or out of the one being driven; the world's own binding still hears it. The click
      // that takes the pointer is the visitor starting to look around, not a press on the car under it.
      if (input === 'interact' && world.vehicles && meta?.pointerFree !== true) {
        const entity = (data as { entity?: unknown } | null)?.entity;
        world.vehicles.press(typeof entity === 'string' ? (world.vehicles.carOf(entity) ?? null) : null);
      }
      const action = world.bindings.get(input);
      if (action === undefined) return; // an unbound `use`: nothing on the bus (§8.2)
      if (isBuiltInAction(action)) {
        // The client consumed it — the controller walked, the portal or button
        // fired. The discrete one is logged so a test can see the binding held;
        // move/look run every frame and would only flood the log.
        if (input === 'interact') {
          state.actionLog.push({ name: action, source: 'input-binding', handled: true });
          if (state.actionLog.length > ACTION_LOG_CAP) state.actionLog.shift();
        }
        return;
      }
      fireAction(world.actions, action, data, 'input-binding');
    },
    locomotionGate(): { move: boolean; look: boolean } {
      return { move: locomotion.move, look: locomotion.look };
    },
    updateHtmlSurfaces(pointerLocked: boolean): void {
      const world = activeWorld;
      if (!world || world.htmlSurfaces.length === 0) return;
      const canvas = engine.getRenderingCanvas();
      const rect = canvas?.getBoundingClientRect?.();
      const width = canvas?.clientWidth || engine.getRenderWidth();
      const height = canvas?.clientHeight || engine.getRenderHeight();
      // While the pointer is held to look around, the keyboard is the world's: a page that had it gives it up.
      const focused = pointerLocked ? options.htmlHost?.document.activeElement : null;
      for (const surface of world.htmlSurfaces) {
        try {
          surface.project(world.camera, width, height, rect?.left ?? 0, rect?.top ?? 0);
          surface.setInteractive(!pointerLocked);
          if (focused && focused === surface.iframe) surface.iframe.blur();
        } catch {
          /* a projection failure must not break the frame */
        }
      }
    },
    qualityChanged(): void {
      const world = activeWorld;
      if (!world) return;
      world.ambientOcclusion?.set((options.ambientOcclusion?.() ?? false) && hasDefaultLook(world.scene));
      world.shadows.setCasterCap(options.shadowCasters?.() ?? Infinity);
      const detail = options.shadowDetail?.();
      // The world's shadow reach stands in for the tier's distance; the tier still says whether there are shadows.
      if (detail) world.shadows.setDetail({ ...detail, distance: shadowReachOf((n) => hints.get(n), detail.distance) });
      void world.shadows.setMapSize(options.shadowMapSize?.() ?? DEFAULT_SHADOW_MAP_SIZE).then(() => {
        if (activeWorld === world) state.shadows = world.shadows.report();
      });
      state.shadows = world.shadows.report();
    },
    dispatchEntityClick(id: string): void {
      const world = activeWorld;
      if (!world?.sandbox) return;
      const handler = world.entityOnClick.get(id);
      if (handler == null) return;
      // The on-click is a full call-STRING when it already contains a call
      // (`enterWorld()`, `MoveCharacterOneStep(1, 0);` — both the VEML markup
      // AND the script `ButtonEntity.Create(parent, onClick, …)` form, as
      // existing worlds author it) → run it VERBATIM. A BARE function NAME
      // (no `(`) keeps the convenience of receiving the clicked entity id
      // (`Handler("id")`). This is a strict superset — the append form is
      // unchanged for bare names.
      const expr = handler.includes('(') ? handler : `${handler}(${JSON.stringify(id)})`;
      const err = world.sandbox.dispatch(expr, '(on-click-event)');
      if (err) {
        log.error(
          `[webverse] script: ${err.interrupted ? 'interrupted' : 'error'} in on-click-event: ${err.message}`,
        );
      }
    },
    attemptFlyToggle(override?: { forceFlyToggle?: boolean }): boolean {
      const view = activeWorld ?? noWorld;
      if (!this.flyAllowed(override)) return false;
      view.controller.setFlyMode(!view.controller.isFlyMode());
      return true;
    },
    flyAllowed(override?: { forceFlyToggle?: boolean }): boolean {
      const modes = activeWorld?.navigation?.modes;
      const forceFlyToggle =
        override?.forceFlyToggle ?? embedderSettings?.locomotion?.forceFlyToggle ?? false;
      // Unrestricted when the world declares no <navigation> at all, or
      // declares one with no `modes` attribute: an undeclared restriction
      // never takes flying away from the visitor.
      return modes === undefined || modes.length === 0 || modes.includes('fly') || forceFlyToggle;
    },
    isFlying(): boolean {
      return (activeWorld ?? noWorld).controller.isFlyMode();
    },
    hints: () => hints,
    applySettings(partial: PartialShellSettings): void {
      embedderSettings = {
        bindings: { ...embedderSettings?.bindings, ...partial.bindings },
        locomotion: { ...embedderSettings?.locomotion, ...partial.locomotion },
      };
    },
    dispose(): void {
      disposed = true;
      unloadNow();
      gate.dispose();
      htmlWindow?.removeEventListener('message', onHtmlMessage);
      buildingSurfaces = undefined;
      heldHtmlMessages.length = 0;
      void htmlScreens?.then((screens) => screens?.dispose());
    },
  };
}
